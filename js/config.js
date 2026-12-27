import { fireTV, nativeFireTV } from './fire-tv.js';
import { muos } from './muos-mode.js';
import { subtitlePreference } from './subtitle-preferences.js';

/** API Configuration & Settings */
// Read from env.js (injected by server from .env file), fallback to empty
const ENV = (typeof window !== 'undefined' && window.ENV) ? window.ENV : {};

export const API_KEY = ENV.TMDB_BEARER_TOKEN || '';
export const BASE_URL = ENV.TMDB_API_BASE || 'https://api.themoviedb.org/3';
export const IMG_BASE = 'https://image.tmdb.org/t/p/';
export const OMDB_KEY = ENV.OMDB_API_KEY || '';
export const OMDB_URL = ENV.OMDB_API_BASE || 'https://www.omdbapi.com/';

export const HERO_SLIDE_DURATION = 13500;

export const STAR_WARS_SAGA_ORDER = [
  'The Phantom Menace', 'Attack of the Clones', 'Revenge of the Sith',
  'Solo: A Star Wars Story', 'Rogue One: A Star Wars Story',
  'A New Hope', 'The Empire Strikes Back', 'Return of the Jedi',
  'The Force Awakens', 'The Last Jedi', 'The Rise of Skywalker'
];

export const PROVIDERS = {
  vidsrccc: {
    name: 'Nova',
    userVisible: false,
    tier: 1,
    movie: true,
    tv: true,
    quality: '1080p',
    subtitles: true,
    speed: 'Fast',
    description: 'Reliable all-rounder with fast load times and consistent uptime.',
    movieUrl: 'https://vidsrc.cc/v3/embed/movie/{id}?autoPlay=false',
    tvUrl: 'https://vidsrc.cc/v3/embed/tv/{id}/{season}/{episode}?autoPlay=false'
  },
  omega: {
    name: 'Omega',
    userVisible: false,
    tags: ['New', 'Working'],
    tier: 1,
    movie: true,
    tv: true,
    quality: '1080p',
    subtitles: true,
    speed: 'Fast',
    description: 'EmbedMaster player with movie, episode, and subtitle support.',
    movieUrl: 'https://embedmaster.link/movie/{id}',
    tvUrl: 'https://embedmaster.link/tv/{id}/{season}/{episode}'
  },
  vsembed: {
    name: 'Plasma',
    rank: 'Default',
    tier: 1,
    movie: true,
    tv: true,
    description: 'Movie and series playback from VSEmbed.',
    requiresUnsandboxedFrame: true,
    connectionOrigins: ['https://stellarconductornexus.com', 'https://cloudorchestranova.com', 'https://data.vidsrcme.ru'],
    movieUrl: 'https://vsembed.ru/embed/movie/{id}',
    tvUrl: 'https://vsembed.ru/embed/tv/{id}/{season}/{episode}'
  },
  vidsrcme: {
    name: 'Pulse',
    userVisible: false,
    rank: '2nd',
    tier: 1,
    movie: true,
    tv: true,
    quality: '1080p',
    subtitles: true,
    speed: 'Medium',
    description: 'Stable source with multi-language subtitle support.',
    movieUrl: 'https://vidsrc.me/embed/movie?tmdb={id}&autoplay=1',
    tvUrl: 'https://vidsrc.me/embed/tv?tmdb={id}&season={season}&episode={episode}&autoplay=1'
  },
  vidsrcto: {
    name: 'Phantom',
    userVisible: false,
    movie: true,
    tv: true,
    quality: '1080p',
    subtitles: false,
    speed: 'Fast',
    description: 'Minimalist embed with clean playback and no clutter.',
    movieUrl: 'https://vidsrc.to/embed/movie/{id}',
    tvUrl: 'https://vidsrc.to/embed/tv/{id}/{season}/{episode}'
  },
  moviesapi: {
    name: 'Dossier',
    userVisible: false,
    movie: true,
    tv: true,
    quality: '720p',
    subtitles: false,
    speed: 'Medium',
    description: 'Large back-catalog with older titles and cult classics.',
    movieUrl: 'https://moviesapi.to/movie/{id}',
    tvUrl: 'https://moviesapi.to/tv/{id}-{season}-{episode}'
  },
  vixsrc: {
    name: 'Magma',
    userVisible: false,
    movie: true,
    tv: true,
    quality: '1080p',
    subtitles: true,
    speed: 'Fast',
    description: 'Fast VixSrc player with English language playback.',
    movieUrl: 'https://vixsrc.to/movie/{id}?autoPlay=true&lang=en',
    tvUrl: 'https://vixsrc.to/tv/{id}/{season}/{episode}?autoPlay=true&lang=en'
  },
  arsenal: {
    name: 'Arsenal',
    tier: 1,
    movie: true,
    tv: true,
    subtitles: true,
    description: 'Movie and series playback from VidLink.',
    requiresUnsandboxedFrame: true,
    movieUrl: 'https://vidlink.pro/movie/{id}',
    tvUrl: 'https://vidlink.pro/tv/{id}/{season}/{episode}'
  },
  febbox: {
    name: 'FebBox', tier: 3, movie: true, tv: true, subtitles: true,
    description: 'Play your own FebBox videos using a read-only WebDAV account or a mounted folder.',
    quality: 'Original file'
  },
  platinum: {
    name: 'Platinum',
    tier: 1,
    movie: true,
    tv: true,
    quality: '1080p',
    subtitles: true,
    speed: 'Fast',
    description: 'CineSrc player with minimal interruptions and TMDB-based playback.',
    connectionOrigins: ['https://fembox.aether.bar', 'https://a.cineflix.st', 'https://a2.cineflix.st'],
    movieUrl: 'https://cinesrc.st/embed/movie/{id}',
    tvUrl: 'https://cinesrc.st/embed/tv/{id}?s={season}&e={episode}'
  },
  vidfast: {
    name: 'VidFast',
    userVisible: false,
    movie: true,
    tv: true,
    quality: '1080p',
    subtitles: true,
    speed: 'Fast',
    description: 'Responsive VidFast source with automatic playback.',
    movieUrl: 'https://vidfast.pro/movie/{id}?autoPlay=true',
    tvUrl: 'https://vidfast.pro/tv/{id}/{season}/{episode}?autoPlay=true'
  }
};

export const DEVICES = {
  laptop: { name: 'Laptop / Desktop', class: 'device-laptop' },
  tv: { name: 'Google TV / Android TV', class: 'device-tv' },
  phone: { name: 'Phone', class: 'device-phone' }
};

export const THEMES = Object.freeze(['noir', 'graphite', 'midnight', 'ember', 'paper']);

export const DEFAULT_PROVIDER = 'vsembed';
const SETTINGS_VERSION = 8;
const tvBrowser = fireTV || (typeof navigator !== 'undefined' &&
  /smart[- ]?tv|hbbtv|tizen|webos|googletv|android tv|aft[a-z0-9]+/i.test(navigator.userAgent));
const DEFAULT_SETTINGS = Object.freeze({
  provider: DEFAULT_PROVIDER,
  device: tvBrowser ? 'tv' : 'laptop',
  autoPlay: true,
  autoProviderFailover: false,
  subtitleLanguage: 'source',
  subtitleSDH: false,
  subtitleSize: 'medium',
  theme: 'noir',
  roundedUI: false,
  _version: SETTINGS_VERSION
});

function normalizeSettings(settings, sourceVersion = settings?._version) {
  const normalized = { ...DEFAULT_SETTINGS, ...settings, _version: SETTINGS_VERSION };
  // Version 7 made Plasma the one-time default. Version 8 only moves users
  // away from sources that are retained in code but no longer shown in the app.
  if ((Number(sourceVersion) || 0) < 7) normalized.provider = DEFAULT_PROVIDER;
  if (!PROVIDERS[normalized.provider] || PROVIDERS[normalized.provider].userVisible === false) {
    normalized.provider = DEFAULT_PROVIDER;
  }
  normalized.subtitleLanguage = subtitlePreference(normalized.subtitleLanguage);
  normalized.subtitleSDH = normalized.subtitleSDH === true;
  if (!['small', 'medium', 'large'].includes(normalized.subtitleSize)) normalized.subtitleSize = 'medium';
  return normalized;
}

export function getSettings() {
  const raw = localStorage.getItem('openccloud_settings');
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const normalized = normalizeSettings(parsed);
      if (parsed._version !== SETTINGS_VERSION || parsed.provider !== normalized.provider) {
        localStorage.setItem('openccloud_settings', JSON.stringify(normalized));
      }
      return normalized;
    } catch (e) { /* fall through */ }
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(settings, { sync = true } = {}) {
  const next = normalizeSettings(settings, SETTINGS_VERSION);
  localStorage.setItem('openccloud_settings', JSON.stringify(next));
  applyAppearanceSettings(next);
  if (sync) queueSettingsSync();
}

export function applyAppearanceSettings(settings = getSettings()) {
  if (typeof document === 'undefined') return;
  const theme = THEMES.includes(settings.theme) ? settings.theme : 'noir';
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle('ui-rounded', settings.roundedUI === true);
  document.documentElement.dataset.subtitleSize = settings.subtitleSize;
}

/* Sync settings to Supabase when authenticated */
let _settingsSyncTimeout = null;
export function queueSettingsSync() {
  if (_settingsSyncTimeout) clearTimeout(_settingsSyncTimeout);
  _settingsSyncTimeout = setTimeout(() => {
    syncSettingsToCloud();
  }, 1000);
}

async function syncSettingsToCloud() {
  try {
    const { getCurrentAuthUser, getSupabaseClient } = await import('./auth.js');
    const { saveUserSettings } = await import('./sync.js');
    const user = getCurrentAuthUser();
    if (user?.id) {
      const settings = getSettings();
      const flags = { autoProviderFailover: settings.autoProviderFailover === true,
        theme: settings.theme, roundedUI: settings.roundedUI === true,
        subtitleLanguage: settings.subtitleLanguage, subtitleSDH: settings.subtitleSDH,
        subtitleSize: settings.subtitleSize };
      await Promise.all([
        saveUserSettings(user.id, settings, { preserveDevice: fireTV }),
        getSupabaseClient()?.auth.updateUser({ data: { opencloud_preferences: flags } })
      ]);
    }
  } catch (err) {
    console.error('[Config] Settings sync failed:', err);
  }
}

/* Hydrate settings from Supabase after login */
export async function hydrateSettingsFromCloud() {
  try {
    const { getCurrentAuthUser, getSupabaseClient } = await import('./auth.js');
    const { fetchUserSettings } = await import('./sync.js');
    const user = getCurrentAuthUser();
    if (!user?.id) return;
    const [cloudSettings, identity] = await Promise.all([
      fetchUserSettings(user.id),
      getSupabaseClient()?.auth.getUser?.().catch(() => null)
    ]);
    if (getCurrentAuthUser()?.id !== user.id) return;
    const metadata = identity?.data?.user?.id === user.id
      ? identity.data.user.user_metadata : user.user_metadata;
    const preferences = metadata?.opencloud_preferences;
    if (cloudSettings || preferences || identity?.data?.user?.id === user.id) {
      saveSettings({ ...getSettings(), subtitleLanguage: 'source', subtitleSDH: false, subtitleSize: 'medium',
        ...preferences, ...cloudSettings }, { sync: false });
    }
  } catch (err) {
    console.error('[Config] Settings hydration failed:', err);
  }
}

export function getProviderUrlFor(providerKey, type, id, season = 1, episode = 1) {
  if (providerKey === 'febbox') return ''; // Direct video, no embed URL.
  const p = PROVIDERS[providerKey] || PROVIDERS[DEFAULT_PROVIDER];
  let url = type === 'movie' ? p.movieUrl : p.tvUrl;
  url = url.replace(/{id}/g, id).replace(/{season}/g, season).replace(/{episode}/g, episode);
  if (muos && providerKey === 'platinum') {
    const handheldUrl = new URL(url);
    handheldUrl.searchParams.set('quality', '480');
    return handheldUrl.href;
  }
  return url;
}

export function getProviderUrl(type, id, season = 1, episode = 1) {
  return getProviderUrlFor(getSettings().provider, type, id, season, episode);
}

export function getProviderCandidates(type) {
  if (nativeFireTV || muos) return ['platinum'];
  const selected = getSettings().provider;
  return Object.entries(PROVIDERS)
    .filter(([, provider]) => provider.userVisible !== false && provider[type] !== false)
    .sort((a, b) => {
      if (a[0] === selected) return -1;
      if (b[0] === selected) return 1;
      const bestDiff = Number(b[1].rank === 'Best') - Number(a[1].rank === 'Best');
      if (bestDiff) return bestDiff;
      const tierDiff = (a[1].tier ?? 99) - (b[1].tier ?? 99);
      return tierDiff || a[1].name.localeCompare(b[1].name);
    })
    .map(([key]) => key);
}

export function getActiveProvider() {
  const settings = getSettings();
  return PROVIDERS[settings.provider] || PROVIDERS[DEFAULT_PROVIDER];
}

export function effectiveDeviceLayout(settings = getSettings()) {
  if (tvBrowser) return 'tv';
  return DEVICES[settings.device] ? settings.device : 'laptop';
}

export function applyDeviceClass() {
  const device = effectiveDeviceLayout();
  document.body.classList.remove('device-laptop', 'device-tv', 'device-phone');
  document.body.classList.add(DEVICES[device].class);
  if (fireTV) document.body.classList.add('device-fire-tv');
  if (muos) document.body.classList.add('device-muos');
  window.dispatchEvent(new CustomEvent('opencloud:device-layout', { detail: { device } }));
}
