import { additionalLeagues } from './sports-catalog.js';

const leagues = new Set(additionalLeagues.map(({ id }) => id));
export const isBroadcastLeague = league => leagues.has(league);
export const isBroadcastEventId = id => typeof id === 'string' && /^\d{1,20}$/.test(id);

export function broadcastSource(entry) {
  if (typeof entry?.url !== 'string' || entry.url.length > 4096) return null;
  try {
    const url = new URL(entry.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
        !url.pathname.toLowerCase().endsWith('.m3u8')) return null;
    const label = typeof entry.label === 'string' ? entry.label.trim().slice(0, 60) : '';
    return { kind: 'broadcast', url: url.href, label };
  } catch { return null; }
}

export async function fetchBroadcasts(league, eventId, signal) {
  if (!isBroadcastLeague(league) || (eventId != null && !isBroadcastEventId(eventId))) {
    throw new Error('Unknown sports broadcast.');
  }
  const params = new URLSearchParams({ league });
  if (eventId != null) params.set('event', eventId);
  const response = await fetch(`/api/sports-broadcasts?${params}`, { signal, credentials: 'omit' });
  if (!response.ok) throw new Error('The broadcast listing is unavailable. Try again.');
  const data = await response.json();
  if (eventId == null) return Array.isArray(data?.events) ? data.events.filter(isBroadcastEventId) : [];
  return Array.isArray(data?.sources) ? data.sources.map(broadcastSource).filter(Boolean) : [];
}
