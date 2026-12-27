/** Browser-safe provider APIs. No access to a cross-origin video's DOM. */
import { isPlausiblePlaybackSample } from './playback-progress.js';

export const BROWSER_PLAYBACK = Object.freeze({
  arsenal: { origins: ['https://vidlink.pro'], resumeParam: 'startAt', protocol: 'vidlink' },
  vsembed: { origins: ['https://vsembed.ru'], resumeParam: 'startAt', protocol: 'vidapi' },
  platinum: { origins: ['https://cinesrc.st'], resumeParam: 't', protocol: 'cinesrc' }
});

function objectData(value) {
  if (typeof value === 'string') {
    if (value.length > 65536) return null;
    try { value = JSON.parse(value); } catch (_) { return null; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

export function isTrustedProviderEvent(event, { providerKey, frameWindow, context }) {
  return Boolean(context && frameWindow && event.source === frameWindow
    && BROWSER_PLAYBACK[providerKey]?.origins.includes(event.origin));
}

function sameContent(data, context) {
  const id = data.tmdb;
  if (id == null || String(id) !== String(context.id) || data.mediaType !== context.type) return false;
  if (context.type === 'tv') {
    if (Number(data.season) !== Number(context.season)) return false;
    if (Number(data.episode) !== Number(context.episode)) return false;
  }
  return true;
}

const eventNames = Object.assign(Object.create(null), { play: 'playing', playing: 'playing', pause: 'pause',
  timeupdate: 'timeupdate', seeking: 'seeking', seeked: 'seeked', ended: 'ended' });
const vidapiEventNames = Object.assign(Object.create(null), {
  playing: 'playing', paused: 'pause', completed: 'ended', seeked: 'seeked'
});

/** Return a normalized event, or null for unknown, stale or untrusted messages.
 * State is per iframe generation and supplies missing time/duration for CineSrc
 * pause/ended events. Snapshots without an episode identity are never imported.
 */
export function parseProviderEvent(event, options, previous = {}) {
  if (!isTrustedProviderEvent(event, options)) return null;
  const envelope = objectData(event.data);
  if (!envelope) return null;
  const { providerKey, context } = options;
  const protocol = BROWSER_PLAYBACK[providerKey].protocol;
  let data, name;
  if (protocol === 'cinesrc') {
    if (envelope.type === 'cinesrc:sourceused') {
      return typeof envelope.sourceId === 'string' && /^[a-z0-9-]{1,32}$/.test(envelope.sourceId)
        ? { kind: 'server', id: envelope.sourceId } : null;
    }
    if (envelope.type === 'cinesrc:ready') return { kind: 'ready' };
    if (envelope.type === 'cinesrc:nextepisode') {
      const season = Number(envelope.season), episode = Number(envelope.episode);
      if (context.type !== 'tv' || !Number.isInteger(season) || season < 1
        || !Number.isInteger(episode) || episode < 1 || season > 1000 || episode > 10000) return null;
      return { kind: 'episode', season, episode, internalNavigation: envelope.internalNavigation === true };
    }
    if (envelope.type === 'cinesrc:loadedmetadata') {
      const durationSeconds = envelope.duration;
      return typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds >= 180
        ? { kind: 'metadata', durationSeconds, mediaLoaded: true } : null;
    }
    if (envelope.type === 'cinesrc:response') {
      const value = envelope.result;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
      if (envelope.command === 'getDuration' && value >= 180) return { kind: 'metadata', durationSeconds: value };
      if (envelope.command !== 'getCurrentTime') return null;
      data = { currentTime: value, duration: previous.durationSeconds };
      name = 'checkpoint';
    } else {
      if (typeof envelope.type !== 'string' || !envelope.type.startsWith('cinesrc:')) return null;
      name = envelope.type.slice(8);
      if (!eventNames[name]) return null;
      data = envelope;
    }
  } else if (protocol === 'vidlink') {
    if (envelope.type !== 'PLAYER_EVENT') return null;
    data = objectData(envelope.data);
    if (!data || !sameContent({ ...data, tmdb: data.mtmdbId ?? data.tmdbId }, context) ||
        typeof data.event !== 'string' || !eventNames[data.event] ||
        typeof data.currentTime !== 'number' || typeof data.duration !== 'number') return null;
    name = data.event;
  } else {
    if (envelope.type !== 'PLAYER_EVENT') return null;
    const relay = objectData(envelope.data);
    const info = objectData(relay?.player_info);
    // Plasma relays VidAPI through its own iframe and includes title/episode identity.
    if (!info || !sameContent(info, context) || typeof relay.player_status !== 'string') return null;
    name = vidapiEventNames[relay.player_status];
    if (!name || typeof relay.player_progress !== 'number' || typeof relay.player_duration !== 'number') return null;
    data = { currentTime: relay.player_progress, duration: relay.player_duration,
      creditsStartSeconds: relay.creditsStartSeconds };
  }
  const canUsePrevious = ['play', 'playing', 'pause', 'ended'].includes(name);
  const time = data.currentTime ?? (canUsePrevious ? previous.seconds : undefined);
  const duration = data.duration ?? (canUsePrevious || name === 'checkpoint' ? previous.durationSeconds : undefined);
  // Reject coercions such as null, booleans, arbitrary strings, NaN and Infinity.
  if (typeof time !== 'number' || typeof duration !== 'number') return null;
  const sample = { seconds: time, durationSeconds: duration };
  if (Number.isFinite(data.creditsStartSeconds)) sample.creditsStartSeconds = data.creditsStartSeconds;
  if (!isPlausiblePlaybackSample(sample)) return null;
  const eventName = eventNames[name] || name;
  return { kind: 'progress', eventName, sample };
}

export function withBrowserResume(urlString, providerKey, seconds) {
  const api = BROWSER_PLAYBACK[providerKey];
  if (!api || !Number.isFinite(seconds) || seconds <= 0) return urlString;
  const url = new URL(urlString);
  if (!api.origins.includes(url.origin)) return urlString;
  url.searchParams.set(api.resumeParam, String(seconds));
  if (api.protocol === 'cinesrc') url.searchParams.set('continueprompt', 'false');
  return url.toString();
}

export function cinesrcCommand(command, args = []) {
  return { type: 'cinesrc:command', command, args };
}


export function parsePlatinumControlEvent(event, frameWindow) {
  if (!frameWindow || event.source !== frameWindow || !BROWSER_PLAYBACK.platinum.origins.includes(event.origin)) return null;
  const data = objectData(event.data);
  if (!data) return null;
  const time = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 86400;
  const volume = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
  if (data.type === 'cinesrc:response') {
    const { command, result } = data;
    if (command === 'getPaused' && typeof result === 'boolean') return { paused: result };
    if (command === 'getMuted' && typeof result === 'boolean') return { muted: result };
    if (command === 'getVolume' && volume(result)) return { volume: result };
    if (command === 'getDuration' && time(result) && result > 0) return { duration: result };
    if (command === 'getCurrentTime' && time(result)) return { position: result };
    return null;
  }
  if (data.type === 'cinesrc:ready') return { ready: true };
  if (data.type === 'cinesrc:volumechange') {
    if (volume(data.volume) && typeof data.muted === 'boolean') return { volume: data.volume, muted: data.muted };
    return null;
  }
  if (data.type === 'cinesrc:loadedmetadata' && time(data.duration) && data.duration > 0) {
    return { duration: data.duration, mediaLoaded: true };
  }
  if (!['cinesrc:play', 'cinesrc:playing', 'cinesrc:pause', 'cinesrc:ended', 'cinesrc:timeupdate', 'cinesrc:seeked'].includes(data.type)) return null;
  const signal = {};
  if (time(data.currentTime)) signal.position = data.currentTime;
  if (time(data.duration) && data.duration > 0) signal.duration = data.duration;
  if (data.type === 'cinesrc:play' || data.type === 'cinesrc:playing') signal.paused = false;
  if (data.type === 'cinesrc:pause' || data.type === 'cinesrc:ended') signal.paused = true;
  if (data.type === 'cinesrc:seeked') signal.seeked = true;
  return Object.keys(signal).length ? signal : null;
}

export function plasmaCommand(command, args = []) {
  if (command === 'play' || command === 'pause') return { player: true, action: command };
  if (command === 'seek' && Number.isFinite(args[0]) && args[0] >= 0) {
    return { player: true, action: `seek${Math.round(args[0])}` };
  }
  return null;
}

// CineSrc server preferences are distinct from the account's OpenCloud provider.
// Keep a manual choice local to this episode, including retries and resume.
export const PLATINUM_SERVERS = Object.freeze(['nebula', 'thunder', 'comet', 'aurora']);

export function preferredPlatinumServer(context) {
  if (PLATINUM_SERVERS.includes(context.platinumServer)) return context.platinumServer;
  if (context.type !== 'tv' || String(context.id) !== '71446') return null;
  // Nebula has an English default for the early multi-audio episodes, but
  // its single-track editions cannot be switched via the browser API.
  if (Number(context.season) === 1 && [3, 7, 11, 12, 13].includes(Number(context.episode))) return 'thunder';
  return 'nebula';
}
