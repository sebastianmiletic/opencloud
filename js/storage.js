/** Storage Module — Supabase-backed with in-memory state */
import {
  fetchCollection, syncCollection, addToCollection as syncAddCollection, removeFromCollection as syncRemoveCollection,
  fetchWatchHistory, syncWatchHistory, addWatchHistory as syncAddHistory, removeWatchHistory as syncRemoveHistory,
  fetchWatchProgress, saveWatchProgress as syncSaveProgress,
  fetchUserSettings, saveUserSettings as syncSaveSettings,
  fetchFolders, saveFolders as syncSaveFolders,
  fetchWatchSessions, recordWatchSession as syncRecordSession,
  fetchProfile, updateProfile, fetchDataTombstones, syncDataTombstones, clearDataTombstone, backupMyUserData
} from './sync.js';
import { getCurrentAuthUser } from './auth.js';
import {
  setUserCollection, setUserHistory, setWatchProgress, setUserFolders
} from './state.js';
import { inferProgressMediaType, matchingProgressRecords, mergeDataItems, mergeProgressMaps, mergeTombstones, newerThanTombstone } from './data-merge.js';

/* Lazy imports to avoid circular deps */
let _api = null;
async function getAPI() {
  if (!_api) {
    const [{ fetchWithAuth }, { BASE_URL }] = await Promise.all([
      import('./api.js'),
      import('./config.js')
    ]);
    _api = { fetchWithAuth, BASE_URL };
  }
  return _api;
}

// In-memory state cache (hydrated from Supabase on login)
let _cache = {
  collection: [],
  history: [],
  progress: {},
  folders: [],
  settings: null,
  profile: null,
  tombstones: []
};

const LOCAL_PREFIX = 'oc_local_';
const ACCOUNT_PREFIX = 'oc_user_';
const _progressSyncChains = new Map();
const _pendingProgress = new Map();
let _activeLocalPrefix = null;
let _pendingLegacyMigrationKey = null;

function readLocalJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch (e) {
    return fallback;
  }
}

function loadLocalCache(userId) {
  _activeLocalPrefix = userId ? `${ACCOUNT_PREFIX}${userId}_` : null;
  _pendingLegacyMigrationKey = null;
  if (!_activeLocalPrefix) {
    _cache = { collection: [], history: [], progress: {}, folders: [], settings: null, profile: null, tombstones: [] };
    return;
  }

  _cache.collection = readLocalJson(_activeLocalPrefix + 'collection', []);
  _cache.history = readLocalJson(_activeLocalPrefix + 'history', []);
  _cache.progress = readLocalJson(_activeLocalPrefix + 'progress', {});
  _cache.folders = readLocalJson(_activeLocalPrefix + 'folders', []);
  _cache.settings = readLocalJson(_activeLocalPrefix + 'settings', null);
  _cache.profile = readLocalJson(_activeLocalPrefix + 'profile', null);
  _cache.tombstones = readLocalJson(_activeLocalPrefix + 'tombstones', []);

  // One-time import of the old unscoped cache, but only for the account that created it.
  const migrationKey = _activeLocalPrefix + 'legacy_imported_v1';
  const legacyIdentity = readLocalJson(LOCAL_PREFIX + 'identity', null);
  if (!localStorage.getItem(migrationKey) && legacyIdentity?.id === userId) {
    _cache.collection = mergeDataItems(
      _cache.collection,
      readLocalJson(LOCAL_PREFIX + 'collection', []),
      { timestampField: 'added_at', dataType: 'collection', tombstones: _cache.tombstones }
    );
    _cache.history = mergeDataItems(
      _cache.history,
      readLocalJson(LOCAL_PREFIX + 'history', []),
      { timestampField: 'watched_at', dataType: 'history', tombstones: _cache.tombstones }
    );
    _cache.progress = { ...readLocalJson(LOCAL_PREFIX + 'progress', {}), ..._cache.progress };
    _cache.folders = [...new Set([...readLocalJson(LOCAL_PREFIX + 'folders', []), ..._cache.folders])];
    _cache.settings = _cache.settings || readLocalJson(LOCAL_PREFIX + 'settings', null);
    _pendingLegacyMigrationKey = migrationKey;
  }
}

function persistLocalProgress() {
  if (!_activeLocalPrefix) return;
  try {
    localStorage.setItem(_activeLocalPrefix + 'progress', JSON.stringify(_cache.progress));
  } catch (e) {
    console.warn('[Storage] local progress persistence failed:', e);
  }
}

function persistLocalCache() {
  if (!_activeLocalPrefix) return;
  try {
    localStorage.setItem(_activeLocalPrefix + 'collection', JSON.stringify(_cache.collection));
    localStorage.setItem(_activeLocalPrefix + 'history', JSON.stringify(_cache.history));
    localStorage.setItem(_activeLocalPrefix + 'progress', JSON.stringify(_cache.progress));
    localStorage.setItem(_activeLocalPrefix + 'folders', JSON.stringify(_cache.folders));
    localStorage.setItem(_activeLocalPrefix + 'tombstones', JSON.stringify(_cache.tombstones));
    if (_cache.settings) localStorage.setItem(_activeLocalPrefix + 'settings', JSON.stringify(_cache.settings));
    if (_cache.profile) localStorage.setItem(_activeLocalPrefix + 'profile', JSON.stringify(_cache.profile));
    if (_pendingLegacyMigrationKey) {
      localStorage.setItem(_pendingLegacyMigrationKey, new Date().toISOString());
      _pendingLegacyMigrationKey = null;
    }
  } catch (e) {
    console.warn('[Storage] local cache persistence failed:', e);
  }
}

function getUserId() {
  return getCurrentAuthUser()?.id || null;
}

function mergeFolderNames(...groups) {
  return [...new Set(groups.flat().map(name => String(name || '').trim()).filter(Boolean))];
}

async function syncProgressInOrder(userId, item, replace = false) {
  const key = `${userId}:${item.id}`;
  const pending = { userId, item, replace };
  _pendingProgress.set(key, pending);
  const previous = _progressSyncChains.get(key) || Promise.resolve();
  const current = previous
    .catch(() => {})
    .then(async () => {
      if (getUserId() !== userId || _pendingProgress.get(key) !== pending) return false;
      const saved = await syncSaveProgress(userId, item, { replace });
      if (saved && _pendingProgress.get(key) === pending) _pendingProgress.delete(key);
      return saved;
    });
  _progressSyncChains.set(key, current);
  try {
    return await current;
  } finally {
    if (_progressSyncChains.get(key) === current) _progressSyncChains.delete(key);
  }
}

export function retryPendingWatchProgress() {
  const userId = getUserId();
  for (const [key, pending] of _pendingProgress) {
    if (pending.userId === userId && !_progressSyncChains.has(key)) {
      void syncProgressInOrder(userId, pending.item, pending.replace);
    }
  }
}

let lastProgressRefresh = 0;
export async function refreshWatchProgress() {
  const userId = getUserId();
  if (!userId || _activeLocalPrefix !== `${ACCOUNT_PREFIX}${userId}_` ||
      Date.now() - lastProgressRefresh < 45000) return;
  lastProgressRefresh = Date.now();
  const remote = await fetchWatchProgress(userId);
  if (getUserId() !== userId) return;
  const combined = mergeProgressMaps(_cache.progress, remote);
  if (Object.entries(combined).every(([id, item]) => matchingProgressRecords(item, _cache.progress[id]))) return;
  _cache.progress = combined;
  setWatchProgress(combined);
  persistLocalProgress();
  window.dispatchEvent(new Event('opencloud:progress-refreshed'));
}

/* ─── Init ─── */
export async function initStorage() {
  const userId = getUserId();
  // Personal caches are account-scoped so signing between accounts cannot mix data.
  loadLocalCache(userId);
  if (!userId) {
    setUserCollection(_cache.collection);
    setUserHistory(_cache.history);
    setWatchProgress(_cache.progress);
    setUserFolders(_cache.folders);
    return;
  }

  const results = await Promise.allSettled([
    fetchCollection(userId),
    fetchWatchHistory(userId),
    fetchWatchProgress(userId),
    fetchUserSettings(userId),
    fetchFolders(userId),
    fetchDataTombstones(userId),
    backupMyUserData(),
    fetchProfile(userId)
  ]);
  if (getUserId() !== userId) return;

  const [collectionRes, historyRes, progressRes, settingsRes, foldersRes, tombstonesRes, , profileRes] = results;
  if (profileRes?.status === 'fulfilled' && profileRes.value) _cache.profile = profileRes.value;

  const collection = collectionRes.status === 'fulfilled' ? collectionRes.value : [];
  const history    = historyRes.status    === 'fulfilled' ? historyRes.value    : [];
  const progress   = progressRes.status   === 'fulfilled' ? progressRes.value   : {};
  const settings   = settingsRes.status   === 'fulfilled' ? settingsRes.value   : null;
  const remoteFolders = foldersRes.status === 'fulfilled' ? foldersRes.value : [];
  const remoteTombstones = tombstonesRes.status === 'fulfilled' ? tombstonesRes.value : [];

  _cache.tombstones = mergeTombstones(_cache.tombstones, remoteTombstones);
  _cache.collection = mergeDataItems(_cache.collection, collection, {
    timestampField: 'added_at', dataType: 'collection', tombstones: _cache.tombstones
  }).filter(item => item.title && item.title !== 'Unknown');
  _cache.history = mergeDataItems(_cache.history, history, {
    timestampField: 'watched_at', dataType: 'history', tombstones: _cache.tombstones
  }).filter(item => !!item.id);

  // A folder can be recovered from its member rows even if an older client
  // failed to create user_settings. Never replace one device's folder list.
  _cache.folders = mergeFolderNames(
    _cache.folders,
    settings?.folders || [],
    remoteFolders,
    _cache.collection.map(item => item.folder)
  );

  // Repair either side from the union. These operations never clear a table first.
  await Promise.allSettled([
    syncDataTombstones(userId, _cache.tombstones),
    syncCollection(userId, _cache.collection),
    syncWatchHistory(userId, _cache.history),
    syncSaveFolders(userId, _cache.folders)
  ]);

  // A later explicit re-add supersedes and clears an older deletion marker.
  const staleTombstones = _cache.tombstones.filter(tombstone => {
    const items = tombstone.data_type === 'collection' ? _cache.collection : _cache.history;
    const field = tombstone.data_type === 'collection' ? 'added_at' : 'watched_at';
    const item = items.find(candidate => Number(candidate.id) === Number(tombstone.tmdb_id)
      && candidate.media_type === tombstone.media_type);
    return item && newerThanTombstone(item, field, tombstone);
  });
  await Promise.allSettled(staleTombstones.map(tombstone => clearDataTombstone(
    userId, tombstone.data_type, tombstone.tmdb_id, tombstone.media_type
  )));
  if (staleTombstones.length) {
    const staleKeys = new Set(staleTombstones.map(t => `${t.data_type}:${t.tmdb_id}:${t.media_type}`));
    _cache.tombstones = _cache.tombstones.filter(t => !staleKeys.has(`${t.data_type}:${t.tmdb_id}:${t.media_type}`));
  }

  if (getUserId() !== userId) return;
  _cache.progress = mergeProgressMaps(_cache.progress, progress);
  lastProgressRefresh = Date.now();
  const changedProgress = Object.entries(_cache.progress).filter(([id, item]) => !matchingProgressRecords(item, progress[id]));
  for (const [id, item] of changedProgress) {
    const mediaType = inferProgressMediaType({ ...item, id }, _cache.history, _cache.collection);
    item.mediaType = mediaType;
  }
  if (settings) {
    _cache.settings = { ...(_cache.settings || {}), ...settings, folders: _cache.folders };
  }

  persistLocalCache();

  setUserCollection(_cache.collection);
  setUserHistory(_cache.history);
  setWatchProgress(_cache.progress);
  setUserFolders(_cache.folders);

  // Local progress is already available. Reconcile long libraries in small
  // batches without holding up startup or overwriting newer local playback.
  void (async () => {
    for (let offset = 0; offset < changedProgress.length && getUserId() === userId; offset += 6) {
      await Promise.allSettled(changedProgress.slice(offset, offset + 6).map(([id]) =>
        _cache.progress[id] && syncWatchProgressCheckpoint(id, _cache.progress[id])));
    }
  })();
}

/* ─── Collections ─── */
export function getUserCollection() {
  return _cache.collection;
}

export async function saveUserCollection(items) {
  _cache.collection = items;
  setUserCollection(items);
  persistLocalCache();
  const userId = getUserId();
  if (userId) return syncCollection(userId, items);
  return true;
}

export async function addToUserCollection(item) {
  const userId = getUserId();
  if (!userId) return false;
  const normalized = {
    id: item.id,
    media_type: item.media_type,
    title: item.title || item.name || 'Unknown',
    year: item.year || (item.release_date || item.first_air_date || '').slice(0, 4) || null,
    poster_path: item.poster_path || null,
    vote_average: item.vote_average != null ? item.vote_average : null,
    added_at: item.added_at || new Date().toISOString(),
    folder: item.folder || null,
    folder_updated_at: item.folder_updated_at || item.added_at || new Date().toISOString()
  };
  _cache.tombstones = _cache.tombstones.filter(t => !(t.data_type === 'collection'
    && Number(t.tmdb_id) === Number(normalized.id) && t.media_type === normalized.media_type));
  // Optimistic update — memory + state first, guaranteed instant
  const exists = _cache.collection.findIndex(i => i.id === normalized.id && i.media_type === normalized.media_type);
  if (exists >= 0) _cache.collection[exists] = normalized;
  else _cache.collection.unshift(normalized);
  setUserCollection([..._cache.collection]);
  persistLocalCache();

  // Supabase fire-and-forget with silent error handling
  try {
    await syncAddCollection(userId, normalized);
  } catch (err) {
    console.error('[Storage] addToUserCollection Supabase failed:', err);
  }
  return true;
}

export async function removeFromUserCollection(tmdbId, mediaType) {
  const userId = getUserId();
  if (!userId) return false;
  const deletedAt = new Date().toISOString();
  _cache.tombstones = mergeTombstones(_cache.tombstones, [{
    data_type: 'collection', tmdb_id: tmdbId, media_type: mediaType, deleted_at: deletedAt
  }]);
  // Optimistic — remove from local immediately
  _cache.collection = _cache.collection.filter(i => !(i.id === tmdbId && i.media_type === mediaType));
  setUserCollection([..._cache.collection]);
  persistLocalCache();

  // Supabase in background
  try {
    await syncRemoveCollection(userId, tmdbId, mediaType);
  } catch (err) {
    console.error('[Storage] removeFromUserCollection Supabase failed:', err);
  }
  return true;
}

/* ─── History ─── */
export function getUserHistory() {
  return _cache.history;
}

export async function saveUserHistory(items) {
  const userId = getUserId();
  if (!Array.isArray(items)) return false;
  _cache.history = items;
  setUserHistory(items);
  persistLocalCache();
  if (!userId) return false;
  return syncWatchHistory(userId, items);
}

export async function addToUserHistory(item) {
  const userId = getUserId();
  if (!userId) return false;
  const entry = {
    id: item.id,
    media_type: item.media_type,
    title: item.title || item.name || 'Unknown',
    season: item.season || null,
    episode: item.episode || null,
    duration_watched: item.duration_watched || 0,
    poster_path: item.poster_path || null,
    vote_average: item.vote_average != null ? item.vote_average : null,
    year: item.year || (item.release_date || item.first_air_date || '').slice(0, 4) || null,
    watched_at: new Date().toISOString()
  };
  _cache.tombstones = _cache.tombstones.filter(t => !(t.data_type === 'history'
    && Number(t.tmdb_id) === Number(entry.id) && t.media_type === entry.media_type));
  // Deduplicate without truncating the user's history.
  _cache.history = _cache.history.filter(h => !(h.id === entry.id && h.media_type === entry.media_type));
  _cache.history.unshift(entry);
  setUserHistory([..._cache.history]);
  persistLocalCache();

  // Supabase in background with silent failure
  try {
    await syncAddHistory(userId, entry);
  } catch (err) {
    console.error('[Storage] addToUserHistory Supabase failed:', err);
  }
  return true;
}

export async function removeFromUserHistory(tmdbId, mediaType) {
  const userId = getUserId();
  if (!userId) return false;
  const deletedAt = new Date().toISOString();
  _cache.tombstones = mergeTombstones(_cache.tombstones, [{
    data_type: 'history', tmdb_id: tmdbId, media_type: mediaType, deleted_at: deletedAt
  }]);
  _cache.history = _cache.history.filter(h => !(h.id === tmdbId && h.media_type === mediaType));
  setUserHistory([..._cache.history]);

  const progress = _cache.progress[tmdbId];
  const movie = progress?.episodes?.movie;
  if (mediaType === 'movie' && progress?.season) {
    const episodes = { ...progress.episodes };
    delete episodes.movie;
    _cache.progress[tmdbId] = { ...progress, episodes, updated_at: deletedAt };
  } else if (mediaType === 'tv' && movie) {
    _cache.progress[tmdbId] = { ...movie, mediaType: 'movie', updated_at: deletedAt,
      episodes: { movie } };
  } else {
    delete _cache.progress[tmdbId];
  }
  setWatchProgress({ ..._cache.progress });
  persistLocalCache();

  try {
    await syncRemoveHistory(userId, tmdbId, mediaType);
    const remaining = _cache.progress[tmdbId];
    if (remaining) await syncWatchProgressCheckpoint(tmdbId, remaining, true);
    else await syncProgressInOrder(userId, { id: tmdbId, media_type: mediaType, progress_seconds: 0, updated_at: deletedAt }, true);
  } catch (err) {
    console.error('[Storage] removeFromUserHistory Supabase failed:', err);
  }
  return true;
}

/* ─── Background Metadata Hydration ─── */
async function _hydrateItems(items, type) {
  const { fetchWithAuth, BASE_URL } = await getAPI();
  const batchSize = 5;
  let changed = false;
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    await Promise.all(batch.map(async (item) => {
      try {
        const url = `${BASE_URL}/${item.media_type}/${item.id}?language=en-US`;
        const data = await fetchWithAuth(url);
        if (data) {
          const newPoster = data.poster_path || item.poster_path || null;
          const newRating = data.vote_average != null ? data.vote_average : item.vote_average;
          const newYear = item.year || (data.release_date || data.first_air_date || '').slice(0, 4) || null;
          const newTitle = item.title || data.title || data.name || 'Unknown';
          if (newPoster !== item.poster_path || newRating !== item.vote_average || newYear !== item.year) {
            item.poster_path = newPoster;
            item.vote_average = newRating;
            item.year = newYear;
            item.title = newTitle;
            changed = true;
          }
        }
      } catch (e) { /* skip failed fetches */ }
    }));
  }
  return changed;
}

export async function hydrateHistoryMetadata() {
  const thin = _cache.history.filter(h =>
    !h.poster_path ||
    h.vote_average == null ||
    h.vote_average === 0
  );
  if (!thin.length) return;
  const changed = await _hydrateItems(thin, 'history');
  if (changed) {
    setUserHistory([..._cache.history]);
    persistLocalCache();
  }
}

export async function hydrateCollectionMetadata() {
  const thin = _cache.collection.filter(c =>
    !c.poster_path ||
    c.vote_average == null ||
    c.vote_average === 0
  );
  if (!thin.length) return;
  const changed = await _hydrateItems(thin, 'collection');
  if (changed) {
    setUserCollection([..._cache.collection]);
    persistLocalCache();
  }
}

/* ─── Progress ─── */
export function getWatchProgress() {
  return _cache.progress;
}

export async function saveWatchProgress(data) {
  _cache.progress = { ..._cache.progress, ...data };
  setWatchProgress(_cache.progress);
  persistLocalProgress();
  return true;
}

export async function syncWatchProgressCheckpoint(tmdbId, checkpoint, replace = false) {
  const userId = getUserId();
  if (!userId) return true;
  return syncProgressInOrder(userId, {
    id: tmdbId,
    media_type: checkpoint.mediaType,
    season: checkpoint.season,
    episode: checkpoint.episode,
    progress_seconds: Math.round(checkpoint.playbackSeconds || 0),
    duration_seconds: Math.round(checkpoint.durationSeconds || 0),
    episodes: checkpoint.episodes || {},
    exactMovie: checkpoint.mediaType === 'movie' ? checkpoint.episodes?.movie || {
      playbackSeconds: checkpoint.playbackSeconds,
      durationSeconds: checkpoint.durationSeconds,
      updated_at: checkpoint.updated_at
    } : undefined,
    updated_at: checkpoint.updated_at
  }, replace);
}

/* ─── Folders ─── */
export function getUserFolders() {
  return _cache.folders;
}

export async function saveUserFolders(folders) {
  _cache.folders = mergeFolderNames(_cache.folders, folders);
  setUserFolders(_cache.folders);
  persistLocalCache();
  const userId = getUserId();
  if (!userId) return true;
  await syncSaveFolders(userId, _cache.folders);
  return true;
}

/* ─── Settings ─── */
export function getSettings() {
  return _cache.settings || { device: 'laptop', provider: 'vidsrccc', autoPlay: true, beta_ui: false, folders: [] };
}

export async function saveSettings(settings) {
  _cache.settings = { ..._cache.settings, ...settings };
  persistLocalCache();
  const userId = getUserId();
  if (userId) {
    await syncSaveSettings(userId, _cache.settings);
  }
  return true;
}

/* ─── Profile ─── */
export function getLocalProfile() {
  return _cache.profile || {};
}

export async function saveLocalProfile(profile) {
  const userId = getUserId();
  if (!userId || !await updateProfile(userId, profile)) return false;
  if (getUserId() !== userId) return false;
  _cache.profile = { ..._cache.profile, ...profile };
  persistLocalCache();
  return true;
}

/* ─── Watch Sessions ─── */
export async function recordWatchSession(session) {
  const userId = getUserId();
  if (!userId) return false;
  await syncRecordSession(userId, session);
  return true;
}

export async function getWatchSessions(days = 365) {
  const userId = getUserId();
  if (!userId) return [];
  return await fetchWatchSessions(userId, days);
}

/* ─── OMDB Cache (non-user data, can stay local) ─── */
export function getOMDBCache() {
  try {
    return JSON.parse(localStorage.getItem('openccloud_omdb_cache')) || {};
  } catch (e) {
    return {};
  }
}

export function setOMDBCache(key, value) {
  const cache = getOMDBCache();
  cache[key] = { value, ts: Date.now() };
  localStorage.setItem('openccloud_omdb_cache', JSON.stringify(cache));
}

/* ─── Old local account helpers (deprecated, keep for compatibility) ─── */
export function getAccounts() { return []; }
export function saveAccounts(data) {}
export function getCurrentUser() { return getCurrentAuthUser()?.email?.split('@')[0] || 'User'; }
export function setCurrentUser(user) {}

/* ─── Privacy reset (one-time cleanup of old localStorage) ─── */
const PRIVACY_RESET_KEY = 'openccloud_privacy_reset_v3';
export function runOneTimePrivacyReset() {
  if (localStorage.getItem(PRIVACY_RESET_KEY)) return;
  const keysToRemove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith('openccloud_user_')) keysToRemove.push(key);
  }
  keysToRemove.forEach(key => localStorage.removeItem(key));
  localStorage.removeItem('openccloud_accounts');
  localStorage.removeItem('openccloud_current_user');
  localStorage.setItem(PRIVACY_RESET_KEY, new Date().toISOString());
}
