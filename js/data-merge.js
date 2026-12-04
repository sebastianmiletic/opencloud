import { comparablePlaybackDurations, episodeProgressKey, getSavedPlaybackDuration, getSavedPlaybackSeconds, isEpisodeComplete, isMovieComplete, mergeWatchedRanges, selectEpisodeCheckpoint } from './playback-progress.js';

const PLACEHOLDER_TITLES = new Set(['', 'unknown', 'untitled']);

export function dataItemKey(item) {
  if (!item || item.id == null || !item.media_type) return null;
  return `${Number(item.id)}::${item.media_type}`;
}

function timestamp(value) {
  const parsed = Date.parse(value || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function useful(value, field) {
  if (value == null || value === '') return false;
  if (field === 'title') return !PLACEHOLDER_TITLES.has(String(value).trim().toLowerCase());
  if (field === 'vote_average' || field === 'duration_watched') return Number(value) > 0;
  return true;
}

function richerItem(older, newer, timestampField) {
  const merged = { ...older, ...newer };
  for (const field of ['title', 'year', 'poster_path', 'vote_average']) {
    if (!useful(merged[field], field)) {
      const fallback = useful(newer[field], field) ? newer[field] : older[field];
      if (fallback != null) merged[field] = fallback;
    }
  }

  // Folder membership has its own clock. A move must not lose to an unrelated
  // metadata update, and legacy equal timestamps prefer the local/existing item.
  if (timestamp(older.folder_updated_at || older.added_at) > timestamp(newer.folder_updated_at || newer.added_at)) {
    merged.folder = older.folder ?? null;
    merged.folder_updated_at = older.folder_updated_at || older.added_at || null;
  } else {
    merged.folder = newer.folder ?? null;
    merged.folder_updated_at = newer.folder_updated_at || newer.added_at || null;
  }
  merged.duration_watched = Math.max(
    Number(older.duration_watched) || 0,
    Number(newer.duration_watched) || 0
  );
  if (timestamp(older[timestampField]) > timestamp(newer[timestampField])) {
    merged[timestampField] = older[timestampField];
  }
  return merged;
}

export function mergeDataItems(localItems, remoteItems, {
  timestampField,
  dataType,
  tombstones = []
}) {
  const merged = new Map();
  for (const item of [...(localItems || []), ...(remoteItems || [])]) {
    const key = dataItemKey(item);
    if (!key) continue;
    const normalized = { ...item, id: Number(item.id) };
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, normalized);
      continue;
    }
    const existingTime = timestamp(existing[timestampField]);
    const candidateTime = timestamp(normalized[timestampField]);
    const newer = candidateTime > existingTime ? normalized : existing;
    const older = newer === normalized ? existing : normalized;
    merged.set(key, richerItem(older, newer, timestampField));
  }

  const deleted = new Map();
  for (const tombstone of tombstones || []) {
    if (tombstone?.data_type !== dataType) continue;
    const key = dataItemKey({ id: tombstone.tmdb_id ?? tombstone.id, media_type: tombstone.media_type });
    if (!key) continue;
    const previous = deleted.get(key);
    if (!previous || timestamp(tombstone.deleted_at) > timestamp(previous.deleted_at)) {
      deleted.set(key, tombstone);
    }
  }

  return [...merged.entries()]
    .filter(([key, item]) => {
      const tombstone = deleted.get(key);
      return !tombstone || timestamp(item[timestampField]) > timestamp(tombstone.deleted_at);
    })
    .map(([, item]) => item)
    .sort((a, b) => timestamp(b[timestampField]) - timestamp(a[timestampField]));
}

export function mergeTombstones(...groups) {
  const merged = new Map();
  for (const tombstone of groups.flat()) {
    const key = tombstone && `${tombstone.data_type}::${dataItemKey({
      id: tombstone.tmdb_id ?? tombstone.id,
      media_type: tombstone.media_type
    })}`;
    if (!key || key.endsWith('::null')) continue;
    const previous = merged.get(key);
    if (!previous || timestamp(tombstone.deleted_at) > timestamp(previous.deleted_at)) {
      merged.set(key, {
        data_type: tombstone.data_type,
        tmdb_id: Number(tombstone.tmdb_id ?? tombstone.id),
        media_type: tombstone.media_type,
        deleted_at: tombstone.deleted_at
      });
    }
  }
  return [...merged.values()];
}

export function newerThanTombstone(item, timestampField, tombstone) {
  return timestamp(item?.[timestampField]) > timestamp(tombstone?.deleted_at);
}

function orderedJson(value) {
  return JSON.stringify(value, (key, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(name => [name, entry[name]])) : entry);
}

export function matchingProgressRecords(a, b) {
  return Boolean(a && b && a.mediaType === b.mediaType &&
    (a.season || null) === (b.season || null) && (a.episode || null) === (b.episode || null) &&
    (a.playbackSeconds || 0) === (b.playbackSeconds || 0) && (a.durationSeconds || 0) === (b.durationSeconds || 0) &&
    orderedJson(a.episodes || {}) === orderedJson(b.episodes || {}));
}

export function mergeProgressMaps(localProgress, remoteProgress) {
  const merged = {};
  const ids = new Set([...Object.keys(localProgress || {}), ...Object.keys(remoteProgress || {})]);
  for (const id of ids) {
    const local = localProgress?.[id] || {};
    const remote = remoteProgress?.[id] || {};
    const localTime = timestamp(local.updated_at);
    const remoteTime = timestamp(remote.updated_at);
    const newer = localTime > remoteTime ? local : remote;
    const older = newer === local ? remote : local;
    const episodes = {};
    for (const entry of [older, newer]) {
      const movie = entry.mediaType === 'movie' ? { playbackSeconds: entry.playbackSeconds ?? entry.progress_seconds,
        durationSeconds: entry.durationSeconds, updated_at: entry.updated_at } : null;
      let entries = movie && !entry.episodes?.movie ? { ...entry.episodes, movie } : entry.episodes;
      if (entry.season && entry.episode) {
        const key = episodeProgressKey(entry.season, entry.episode);
        const playbackSeconds = getSavedPlaybackSeconds(entry, 'tv', entry.season, entry.episode);
        if (!entries?.[key] && (playbackSeconds > 0 || entry.completed === true)) {
          entries = { ...entries, [key]: { playbackSeconds,
            durationSeconds: getSavedPlaybackDuration(entry, 'tv', entry.season, entry.episode),
            completed: entry.completed, updated_at: entry.updated_at } };
        }
      }
      for (const [key, candidate] of Object.entries(entries || {})) {
        const existing = episodes[key];
        const latest = !existing || timestamp(candidate.updated_at) >= timestamp(existing.updated_at)
          ? { ...existing, ...candidate } : { ...candidate, ...existing };
        if (existing && (key === 'movie' || /^s\d+e\d+$/.test(key))) {
          if (!comparablePlaybackDurations(existing.durationSeconds, candidate.durationSeconds)) {
            const current = timestamp(candidate.updated_at) >= timestamp(existing.updated_at) ? candidate : existing;
            latest.watchedRanges = current.watchedRanges;
            latest.creditsStartSeconds = current.creditsStartSeconds;
          } else if (candidate.watchedRanges || existing.watchedRanges) {
            latest.watchedRanges = mergeWatchedRanges(existing.watchedRanges || [], candidate.watchedRanges || []);
          }
          const isComplete = key === 'movie' ? isMovieComplete : isEpisodeComplete;
          if (isComplete(existing) || isComplete(candidate)) latest.completed = true;
          if (timestamp(existing.chosenAt) > timestamp(candidate.chosenAt)) latest.chosenAt = existing.chosenAt;
          else if (candidate.chosenAt) latest.chosenAt = candidate.chosenAt;
        }
        episodes[key] = latest;
      }
    }
    // Today's schema uses one row for each TMDB ID. Carry movie progress in
    // the JSON on collision and keep the series cursor in the main columns.
    let resume = newer;
    if (older.season && older.episode) {
      const oldEpisode = episodes[episodeProgressKey(older.season, older.episode)] || older;
      const earlier = Number(older.season) < Number(newer.season) ||
        (Number(older.season) === Number(newer.season) && Number(older.episode) < Number(newer.episode));
      if ((!newer.season && newer.mediaType === 'movie') ||
          (earlier && !isEpisodeComplete(oldEpisode) && (oldEpisode.playbackSeconds ?? oldEpisode.progress_seconds) > 0)) {
        resume = older;
      }
    }
    if (resume.season && resume.episode) {
      const selected = selectEpisodeCheckpoint({ ...resume, episodes });
      if (selected.season !== resume.season || selected.episode !== resume.episode) {
        resume = { ...resume, ...selected, playbackSeconds: selected.playbackSeconds ?? selected.progress_seconds ?? 0,
          durationSeconds: selected.durationSeconds ?? 0 };
      }
    }
    const cursor = resume.season && resume.episode ? episodes[episodeProgressKey(resume.season, resume.episode)] : episodes.movie;
    const playbackSeconds = Number(cursor?.playbackSeconds ?? resume.playbackSeconds ?? resume.progress_seconds
      ?? older.playbackSeconds ?? older.progress_seconds) || 0;
    const durationSeconds = cursor?.durationSeconds ?? resume.durationSeconds;
    merged[id] = {
      ...older,
      ...newer,
      mediaType: resume.mediaType || newer.mediaType || older.mediaType,
      season: resume.season,
      episode: resume.episode,
      episodes,
      durationSeconds,
      playbackSeconds,
      progress_seconds: Math.round(playbackSeconds),
      elapsedMinutes: resume.season ? playbackSeconds / 60 : undefined,
      episodeRuntime: resume.season && durationSeconds > 0 ? durationSeconds / 60 : undefined
    };
  }
  return merged;
}

export function inferProgressMediaType(item, ...dataGroups) {
  if (item?.mediaType || item?.media_type) return item.mediaType || item.media_type;
  const id = String(item?.id ?? '');
  for (const group of dataGroups) {
    const match = (group || []).find(candidate => String(candidate.id) === id);
    if (match?.media_type) return match.media_type;
  }
  if (item?.season != null || item?.episode != null) return 'tv';
  return 'movie';
}
