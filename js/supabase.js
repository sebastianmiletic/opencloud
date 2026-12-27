/** Account-scoped viewing sessions. Pending writes survive a closed player or tab. */
import { fetchWatchSessions as fetchSessionsFromSync, recordWatchSession as syncRecordSession } from './sync.js';
import { getCurrentAuthUser } from './auth.js';
export { aggregateStats } from './watch-stats.js';

const pendingSaves = new Map();
const storageKey = userId => `oc_user_${userId}_pending_watch_sessions`;
const identity = session => `${session.media_type}:${session.tmdb_id}:${session.season || 0}:${session.episode || 0}:${Date.parse(session.started_at)}`;

function pending(userId) {
  try { return JSON.parse(localStorage.getItem(storageKey(userId)) || '{}') || {}; }
  catch { return {}; }
}

function store(userId, data) {
  try { localStorage.setItem(storageKey(userId), JSON.stringify(data)); }
  catch { /* Cloud sync remains available when local storage is full. */ }
}

function save(userId, session) {
  const key = identity(session);
  const saveKey = `${userId}:${key}`;
  if (pendingSaves.has(saveKey)) return pendingSaves.get(saveKey);
  const request = syncRecordSession(userId, { ...session, client_session: key }).then(saved => {
    if (!saved) return false;
    const remaining = pending(userId);
    delete remaining[key];
    store(userId, remaining);
    return true;
  }).finally(() => pendingSaves.delete(saveKey));
  pendingSaves.set(saveKey, request);
  return request;
}

export async function recordWatchSession(session) {
  const user = getCurrentAuthUser();
  if (!user?.id) return false;
  store(user.id, { ...pending(user.id), [identity(session)]: session });
  return save(user.id, session);
}

export async function retryWatchSessions() {
  const id = getCurrentAuthUser()?.id;
  if (!id) return;
  for (const session of Object.values(pending(id))) {
    if (getCurrentAuthUser()?.id !== id || !await save(id, session)) break;
  }
}

export async function getWatchSessions(days = 365, options = {}) {
  const user = getCurrentAuthUser();
  if (!user?.id) return [];
  const records = await fetchSessionsFromSync(user.id, days, options);
  const fromCloud = new Map(records.map(session => [identity(session), session]));
  const waiting = pending(user.id);
  const since = new Date();
  if (days !== null) since.setDate(since.getDate() - days);
  const local = [];
  for (const [key, session] of Object.entries(waiting)) {
    if (fromCloud.has(key)) {
      delete waiting[key];
    } else {
      if (days === null || Date.parse(session.started_at) >= since.getTime()) local.push(session);
      if (getCurrentAuthUser()?.id === user.id) void save(user.id, session);
    }
  }
  store(user.id, waiting);
  return [...fromCloud.values(), ...local];
}
