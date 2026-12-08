import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { episodeProgressKey, getSavedPlaybackSeconds, hasWatchedMovieMinimum, isEpisodeComplete,
  isMovieComplete, isMovieFiledAsWatched, isRecentMovieCheckpoint, selectEpisodeCheckpoint } from '../js/playback-progress.js';
import { matchingProgressRecords, mergeProgressMaps } from '../js/data-merge.js';
import { resolveUpNextEpisode } from '../js/series.js';

const PAIR_MS = 5 * 60_000;
const clean = value => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ');
const row = (...fields) => fields.map(clean).join('\t') + '\n';
const idNumber = value => /^\d{1,9}$/.test(String(value)) && Number(value) > 0;
const coordinate = value => /^\d{1,4}$/.test(String(value)) && Number(value) > 0;
const token = value => /^[\w.-]{8,4096}$/.test(value || '');
const art = (value, size) => /^\/[\w.-]+\.jpg$/.test(value || '') ? 'https://image.tmdb.org/t/p/' + size + value : '';

function progressFromRow(entry) {
  const episodes = entry.episode_progress || {};
  const key = entry.media_type === 'tv' ? episodeProgressKey(entry.season, entry.episode) : 'movie';
  const fallback = { playbackSeconds: entry.progress_seconds, durationSeconds: entry.duration_seconds,
    updated_at: entry.updated_at };
  return {
    mediaType: entry.media_type, season: entry.season, episode: entry.episode,
    ...(episodes[key] || fallback), updated_at: entry.updated_at,
    episodes: episodes[key] ? episodes : { ...episodes, [key]: fallback }
  };
}

function checked(operation) {
  if (operation.error) throw new Error('Account sync unavailable');
  return operation.data;
}
const titleFilter = (query, id, type) => query.eq('tmdb_id', id).eq('media_type', type);

async function writeProgress(client, user, form) {
  const id = Number(form.get('id')), type = form.get('type');
  const season = Number(form.get('season')), episode = Number(form.get('episode'));
  const start = Number(form.get('start')), seconds = Number(form.get('seconds'));
  if (!idNumber(id) || !['movie', 'tv'].includes(type) ||
      (type === 'tv' && (!coordinate(season) || !coordinate(episode))) ||
      !Number.isInteger(start) || !Number.isInteger(seconds) || start < 0 || seconds <= start ||
      seconds > 86400 || seconds - start < 3) return;
  const stamp = new Date().toISOString();
  const oldKey = type === 'tv' ? episodeProgressKey(season, episode) : 'movie';
  const ended = form.get('ended') === '1';
  const checkpoint = { playbackSeconds: seconds, durationSeconds: ended ? seconds : 0,
    watchedRanges: [[start, seconds]], eventName: ended ? 'ended' : 'playing', updated_at: stamp };
  for (let attempt = 0; attempt < 4; attempt++) {
    const query = () => client.from('watch_progress');
    const scope = q => q.eq('user_id', user).eq('tmdb_id', id);
    const previous = checked(await scope(query().select('*')).maybeSingle());
    const remote = previous ? progressFromRow(previous) : null;
    const prior = remote?.episodes?.[oldKey];
    if (!ended && prior?.durationSeconds >= seconds) checkpoint.durationSeconds = prior.durationSeconds;
    if (ended && seconds >= 60 && (seconds - start) / seconds >= 2/3) checkpoint.completed = true;
    const incoming = { ...checkpoint, mediaType: type, season: type === 'tv' ? season : null,
      episode: type === 'tv' ? episode : null, episodes: { [oldKey]: checkpoint } };
    const merged = mergeProgressMaps({ [id]: incoming }, remote ? { [id]: remote } : {})[id];
    if (matchingProgressRecords(merged, remote)) return;
    const fields = { media_type: merged.mediaType, season: merged.season || null, episode: merged.episode || null,
      progress_seconds: Math.round(merged.playbackSeconds || 0), duration_seconds: Math.round(merged.durationSeconds || 0),
      updated_at: new Date(Math.max(Date.now(), (Date.parse(previous?.updated_at) || 0) + 1)).toISOString(),
      episode_progress: merged.episodes };
    if (!previous) {
      const result = await query().insert({ ...fields, user_id: user, tmdb_id: id });
      if (result.error?.code === '23505') continue;
      checked(result); return;
    }
    const update = scope(query().update(fields));
    if (checked(await (previous.updated_at ? update.eq('updated_at', previous.updated_at)
      : update.is('updated_at', null)).select('tmdb_id').maybeSingle())) return;
  }
  throw new Error('Progress update conflicted');
}

async function updateCollection(client, user, form, request) {
  const rawId = form.get('id'), type = form.get('type');
  if (!idNumber(rawId) || !['movie', 'tv'].includes(type)) return;
  const id = Number(rawId);
  const tombstones = () => client.from('user_data_tombstones');
  const collection = () => client.from('collections');
  if (form.get('remove') === '1') {
    checked(await tombstones().upsert({ user_id: user, tmdb_id: id, media_type: type, data_type: 'collection' },
      { onConflict: 'user_id,data_type,tmdb_id,media_type' }));
    checked(await titleFilter(collection().delete().eq('user_id', user), id, type));
    return;
  }
  const saved = checked(await titleFilter(collection().select('tmdb_id').eq('user_id', user), id, type).maybeSingle());
  if (saved) return;
  const title = await request('/api/tmdb/' + type + '/' + id);
  checked(await collection().upsert({ user_id: user, tmdb_id: id, media_type: type,
    title: title.title || title.name, year: (title.release_date || title.first_air_date || '').slice(0, 4),
    poster_path: title.poster_path, vote_average: title.vote_average || 0
  }, { onConflict: 'user_id,tmdb_id,media_type', ignoreDuplicates: true }));
  checked(await titleFilter(tombstones().delete().eq('user_id', user).eq('data_type', 'collection'), id, type));
}

async function library(client, user, request, offset) {
  const [collection, progress] = await Promise.all([
    client.from('collections').select('*').eq('user_id', user).order('added_at', { ascending: false }).range(offset, offset + 11),
    offset ? Promise.resolve({ data: [] }) : client.from('watch_progress').select('*').eq('user_id', user)
      .order('updated_at', { ascending: false }).limit(40)
  ]).then(results => results.map(checked));
  const saved = collection.map(item => row('saved', item.tmdb_id, item.title, item.year, art(item.poster_path, 'w185'),
    '', item.media_type, Number(item.vote_average || 0).toFixed(1))).join('');
  if (offset) return saved;
  const movies = new Map(collection.filter(item => item.media_type === 'movie').map(item => [item.tmdb_id, item]));
  const candidates = progress.flatMap(entry => {
    if (!idNumber(entry.tmdb_id)) return [];
    const record = progressFromRow(entry), movie = record.episodes.movie, items = [];
    if (movie && !record.episodes.hidden?.movie && hasWatchedMovieMinimum(movie) && isRecentMovieCheckpoint(movie) &&
        !isMovieComplete(movie) && !isMovieFiledAsWatched(movies.get(entry.tmdb_id), movie)) items.push({ entry, type: 'movie', record });
    if (record.season && record.episode && !record.episodes.hidden?.tv) items.push({ entry, type: 'tv', record });
    return items;
  }).slice(0, 10);
  const resume = await Promise.all(candidates.map(async ({ entry, type, record }) => {
    try {
      const item = await request('/api/tmdb/' + type + '/' + entry.tmdb_id);
      const chapter = type === 'tv' ? selectEpisodeCheckpoint(record) : null;
      const next = chapter ? resolveUpNextEpisode(item, record) : {};
      if (chapter && ((!next.advanced && isEpisodeComplete(chapter)) ||
        isEpisodeComplete(record.episodes[episodeProgressKey(next.season, next.episode)]))) return '';
      if (type === 'movie' && isMovieComplete(record.episodes.movie, item.runtime * 60)) return '';
      const seconds = Math.round(getSavedPlaybackSeconds(record, type, next.season, next.episode));
      if (type === 'tv' && !seconds && !next.advanced && !chapter?.chosenAt &&
          !record.episodes.resumeStart && !record.episodes.nextResume) return '';
      const detail = next.season ? 'S' + next.season + ' E' + next.episode : '';
      const time = seconds ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0') : '';
      return row('resume', entry.tmdb_id, item.title || item.name, [detail,time].filter(Boolean).join('  '),
        art(item.poster_path, 'w185'), art(item.backdrop_path, 'w780'),
        [type, next.season || 0, next.episode || 0, seconds].join('/'));
    } catch { return ''; }
  }));
  return resume.join('') + saved;
}

export function createHandheldAccount({ env, request, fetchImpl = fetch, now = Date.now, makeClient = createClient }) {
  const pairs = new Map();
  const make = () => makeClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetchImpl(input, { ...init, signal: AbortSignal.timeout(7000) }) }
  });
  async function signIn(refresh) {
    const client = make();
    const result = await client.auth.refreshSession({ refresh_token: refresh });
    if (result.error) {
      if ([400, 401, 403].includes(result.error.status)) return null;
      throw new Error('Account service unavailable');
    }
    const { session, user } = result.data;
    if (!session || !user) return null;
    const access = checked(await client.rpc('get_my_access'));
    return access?.state === 'active' ? { client, session, user } : null;
  }
  return async function account(form) {
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return row('error', 'Account service unavailable.');
    for (const [code, item] of pairs) if (item.expires <= now()) pairs.delete(code);
    const action = form.get('action');
    if (action === 'start') {
      if (pairs.size >= 256) return row('error', 'Sign-in is busy. Try again shortly.');
      const code = randomBytes(4).toString('hex').toUpperCase();
      const key = randomBytes(32).toString('hex');
      pairs.set(code, { key, expires: now() + PAIR_MS });
      return row('pair', code, key);
    }
    const code = String(form.get('code') || '').toUpperCase();
    if (action === 'check') {
      const pair = pairs.get(code);
      if (!pair || pair.key !== form.get('key')) return row('expired');
      if (!pair.refresh) return row('pending');
      pairs.delete(code);
      return row('linked', pair.name, pair.refresh);
    }
    if (action === 'link') {
      const pair = pairs.get(code), refresh = form.get('refresh');
      if (!pair || pair.refresh || pair.linking || !token(refresh)) return row('error', 'Code is invalid or expired.');
      pair.linking = true;
      try {
        const result = await signIn(refresh);
        if (!result) return row('error', 'This OpenCloud account could not be linked.');
        if (pair.expires <= now()) return row('error', 'Code expired. Generate a new one on the handheld.');
        pair.refresh = result.session.refresh_token;
        pair.name = (result.user.user_metadata?.username || result.user.email || 'OpenCloud account').slice(0, 90);
        return row('ok');
      } finally { pair.linking = false; }
    }
    if (!['library', 'progress', 'save', 'logout'].includes(action) || !token(form.get('refresh'))) return row('expired');
    const auth = await signIn(form.get('refresh'));
    if (!auth) return row('expired');
    const { client, session, user } = auth;
    const header = row('account', (user.user_metadata?.username || user.email || 'OpenCloud account').slice(0,90),
      session.refresh_token);
    try {
      if (action === 'logout') {
        checked(await client.auth.signOut({ scope: 'local' }));
        return row('ok');
      }
      if (action === 'progress') { await writeProgress(client, user.id, form); return header; }
      if (action === 'save') await updateCollection(client, user.id, form, request);
      const offset = Math.min(10000, Math.max(0, Number.parseInt(form.get('offset'), 10) || 0));
      return header + await library(client, user.id, request, offset);
    } catch {
      return header + row('error', 'Could not sync. Try again.');
    }
  };
}
