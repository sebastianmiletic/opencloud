import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { resolveUpNextEpisode } from '../js/series.js';
import {
  connectionScoreForLatency,
  connectionScoreForPlayback,
  stallThresholdsForConnection
} from '../js/player-health.js';
import { getProviderCandidates, getProviderUrlFor, getSettings, PROVIDERS } from '../js/config.js';
import {
  getSavedPlaybackDuration,
  getSavedPlaybackSeconds,
  isPlausiblePlaybackSample,
  mergePlaybackCheckpoint
} from '../js/playback-progress.js';
import { getNextProviderCandidate, isCurrentFrameGeneration, requiresDirectFrame } from '../js/player-frame-lifecycle.js';

const localValues = new Map();
globalThis.localStorage = {
  getItem: key => localValues.get(key) ?? null,
  setItem: (key, value) => localValues.set(key, String(value))
};

test('Continue Watching resumes an episode below the completion threshold', () => {
  const show = { seasons: [{ season_number: 1, episode_count: 8 }] };
  assert.deepEqual(
    resolveUpNextEpisode(show, { season: 1, episode: 3, elapsedMinutes: 20, episodeRuntime: 45 }),
    { season: 1, episode: 3, advanced: false }
  );
});

test('Continue Watching advances completed episodes and crosses season boundaries', () => {
  const show = { seasons: [
    { season_number: 0, episode_count: 4 },
    { season_number: 1, episode_count: 8 },
    { season_number: 2, episode_count: 6 }
  ] };
  assert.deepEqual(
    resolveUpNextEpisode(show, { season: 1, episode: 8, completed: true }),
    { season: 2, episode: 1, advanced: true }
  );
});

test('Continue Watching stays on the series finale instead of inventing an episode', () => {
  const show = { seasons: [{ season_number: 1, episode_count: 2 }] };
  assert.deepEqual(
    resolveUpNextEpisode(show, { season: 1, episode: 2, elapsedMinutes: 50, episodeRuntime: 50 }),
    { season: 1, episode: 2, advanced: false }
  );
});

test('home exposes one episode-aware Continue Watching row and no Up Next heading', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.equal((html.match(/id="continueWatchingSection"/g) || []).length, 1);
  assert.match(html, /<h3[^>]*>Continue<\/h3>/);
  assert.match(html, /class="category-row up-next-row" id="continueWatchingRow"/);
  assert.doesNotMatch(html, /<h3>Up Next<\/h3>/);
});

test('collection and history preserve complete posters on older Intel Mac WebKit', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.collection-grid \.grid-item \.item-poster::before,[\s\S]*?padding-top:\s*150%/);
  assert.match(css, /\.collection-grid \.grid-item \.item-poster img,[\s\S]*?\.history-grid \.grid-item \.item-poster img\s*\{[\s\S]*?position:\s*absolute[\s\S]*?inset:\s*0[\s\S]*?object-fit:\s*contain/);
  assert.match(css, /\.collection-grid \.grid-item:hover \.item-poster img,[\s\S]*?transform:\s*none/);
});

test('macOS builds use the framed multi-resolution app icon', () => {
  const config = readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8');
  const iconBuilder = readFileSync(new URL('../build/create-macos-icon.py', import.meta.url), 'utf8');
  const icns = readFileSync(new URL('../icon.icns', import.meta.url));
  assert.match(config, /\.\.\/icon\.icns/);
  assert.match(iconBuilder, /rounded_rectangle/);
  assert.match(iconBuilder, /target_width = 470/);
  assert.match(iconBuilder, /cloud_y = \(CANVAS_SIZE - target_height\) \/\/ 2/);
  assert.equal(icns.subarray(0, 4).toString('ascii'), 'icns');
});

test('Plasma becomes the default once for new and existing settings', async () => {
  const { getSettings } = await import('../js/config.js');
  localValues.clear();
  assert.equal(getSettings().provider, 'vsembed');
  assert.equal(getSettings().autoProviderFailover, false);

  localValues.set('openccloud_settings', JSON.stringify({
    _version: 6,
    provider: 'moviesapi',
    device: 'tv',
    autoPlay: false
  }));
  assert.deepEqual(
    { provider: getSettings().provider, device: getSettings().device, autoPlay: getSettings().autoPlay, autoProviderFailover: getSettings().autoProviderFailover },
    { provider: 'vsembed', device: 'tv', autoPlay: false, autoProviderFailover: false }
  );
  assert.equal(JSON.parse(localValues.get('openccloud_settings'))._version, 8);

  localValues.set('openccloud_settings', JSON.stringify({
    _version: 7,
    provider: 'platinum'
  }));
  assert.equal(getSettings().provider, 'platinum');

  localValues.set('openccloud_settings', JSON.stringify({
    _version: 7,
    provider: 'omega',
    device: 'phone',
    roundedUI: true
  }));
  assert.equal(getSettings().provider, 'vsembed');
  assert.equal(getSettings().device, 'phone');
  assert.equal(getSettings().roundedUI, true);
});

test('provider health maps reachability and latency onto five honest levels', () => {
  assert.equal(connectionScoreForLatency(180, 200, true), 5);
  assert.equal(connectionScoreForLatency(620, 200, true), 4);
  assert.equal(connectionScoreForLatency(1300, 200, true), 3);
  assert.equal(connectionScoreForLatency(2600, 200, true), 2);
  assert.equal(connectionScoreForLatency(500, 503, true), 1);
  assert.equal(connectionScoreForLatency(100, 200, false), 1);
});

test('player provider picker is accessible and checkpoints before switching sources', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const playerSource = readFileSync(new URL('../js/player.js', import.meta.url), 'utf8');
  assert.match(html, /id="playerHealth"[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"/);
  assert.match(html, /id="playerProviderMenu"[^>]*role="menu"[^>]*aria-label="Choose playback provider"/);

  const switchStart = playerSource.indexOf('async function switchPlayerProvider(providerKey, server)');
  const checkpoint = playerSource.indexOf('await requestFreshPlaybackCheckpoint', switchStart);
  const providerChange = playerSource.indexOf('_currentProviderKey = providerKey', switchStart);
  const reload = playerSource.indexOf('loadPlayerIframe()', providerChange);
  assert.ok(switchStart >= 0);
  assert.ok(checkpoint > switchStart);
  assert.ok(providerChange > checkpoint);
  assert.ok(reload > providerChange);
});

test('rapid provider switches ignore stale iframe events and choose an untried fallback', () => {
  const oldFrame = {};
  const currentFrame = {};
  const current = {
    frame: currentFrame,
    sessionToken: 12,
    providerKey: 'arsenal',
    playerOpen: true
  };

  assert.equal(isCurrentFrameGeneration({
    frame: oldFrame,
    sessionToken: 11,
    providerKey: 'platinum'
  }, current), false);
  assert.equal(isCurrentFrameGeneration({
    frame: currentFrame,
    sessionToken: 12,
    providerKey: 'arsenal'
  }, current), true);
  assert.equal(isCurrentFrameGeneration({
    frame: currentFrame,
    sessionToken: 12,
    providerKey: 'arsenal'
  }, { ...current, playerOpen: false }), false);
  assert.equal(getNextProviderCandidate(['vsembed', 'arsenal', 'platinum'], new Set(['vsembed', 'arsenal'])), 'platinum');
  assert.equal(getNextProviderCandidate(['vsembed'], new Set(['vsembed'])), null);
});

test('player source transitions replace the iframe and expose loading and recovery states', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const playerSource = readFileSync(new URL('../js/player.js', import.meta.url), 'utf8');

  assert.match(html, /id="playerFrameStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /id="playerFrameRetryBtn"/);
  assert.match(html, /id="playerFrameChooseBtn"/);
  assert.match(html, /id="playerFrame"[^>]*referrerpolicy="origin"/);
  assert.match(css, /\.player-frame-wrap iframe\s*\{[\s\S]*?opacity:\s*0/);
  assert.match(css, /\.player-frame-wrap iframe\.is-ready\s*\{[\s\S]*?opacity:\s*1/);
  assert.match(playerSource, /const nextFrame = document\.createElement\('iframe'\)/);
  assert.match(playerSource, /nextFrame\.referrerPolicy = 'origin'/);
  assert.match(playerSource, /previousFrame\.replaceWith\(nextFrame\)/);
  assert.match(playerSource, /providerKey, sessionToken\);/);
  assert.match(playerSource, /detail\?\.type === 'frame-ready'\) confirmPlayerFrameReady\(\)/);
  assert.match(playerSource, /if \(!isTauri\(\)\) confirmPlayerFrameReady\(providerKey, sessionToken\)/);
  assert.match(playerSource, /dns\.rel = 'dns-prefetch'/);
  assert.match(playerSource, /connection\.rel = 'preconnect'/);
  assert.match(playerSource, /warmProviderConnections\(getSettings\(\)\.provider\)/);
  assert.match(playerSource, /requestFreshPlaybackCheckpoint\(145\)/);
  assert.match(playerSource, /const forceLocal = forceCloud \|\| detail\.eventName === 'seeked'/);
});

test('playback suspends background rendering and persists only progress checkpoints', () => {
  const playerSource = readFileSync(new URL('../js/player.js', import.meta.url), 'utf8');
  const heroSource = readFileSync(new URL('../js/hero.js', import.meta.url), 'utf8');
  const storageSource = readFileSync(new URL('../js/storage.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

  assert.match(playerSource, /document\.body\.classList\.add\('player-active'\)/);
  assert.match(playerSource, /CLOUD_CHECKPOINT_INTERVAL_MS = 60000/);
  assert.match(playerSource, /LOCAL_CHECKPOINT_INTERVAL_MS = 1000/);
  assert.match(heroSource, /opencloud:player-opened', pauseHero/);
  assert.match(css, /body\.player-active \.main-header,[\s\S]*?visibility:\s*hidden/);
  assert.match(storageSource, /function persistLocalProgress\(\)[\s\S]*?\+ 'progress'/);
  assert.match(storageSource, /saveWatchProgress\(data\)[\s\S]*?persistLocalProgress\(\)/);
});

test('Tauri playback preserves provider buffering and uses a secure browser-like origin', () => {
  const blockerSource = readFileSync(new URL('../src-tauri/src/blocker_init.js', import.meta.url), 'utf8');
  const tauriSource = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');

  assert.doesNotMatch(blockerSource, /video\.preload\s*=/);
  assert.doesNotMatch(blockerSource, /video\.load\?\./);
  assert.match(blockerSource, /reportVideoProgress\(video, 'progress-sample'\)/);
  assert.match(tauriSource, /\.use_https_scheme\(true\)/);
  assert.match(tauriSource, /BackgroundThrottlingPolicy::Disabled/);
});

test('Electron allows verified provider redirects only inside child frames', () => {
  const electronSource = readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(electronSource, /'player\.videasy\.to'/);
  assert.match(electronSource, /'play\.xpass\.top'/);
  assert.match(electronSource, /'1414\.hexa\.su'/);
  assert.match(electronSource, /'vidlink\.pro'/);
  assert.match(electronSource, /'player\.moviesapi\.vip'/);
  assert.match(electronSource, /'cinesrc\.st'/);
  assert.match(electronSource, /'a\.cineflix\.st'/);
  assert.match(electronSource, /will-navigate[\s\S]*?if \(!isAppUrl\(url\)\)[\s\S]*?event\.preventDefault\(\)/);
  assert.match(electronSource, /will-frame-navigate[\s\S]*?shouldAllowUrl\(details\.url\)/);
});

test('provider health uses actual video buffer depth and media failures', () => {
  assert.equal(connectionScoreForPlayback(45, 4, false, 0), 5);
  assert.equal(connectionScoreForPlayback(18, 4, false, 0), 4);
  assert.equal(connectionScoreForPlayback(7, 3, false, 0), 3);
  assert.equal(connectionScoreForPlayback(1, 2, false, 0), 2);
  assert.equal(connectionScoreForPlayback(60, 4, true, 0), 1);
  assert.equal(connectionScoreForPlayback(60, 4, false, 2), 1);
});

test('stall recovery gives providers browser-like time to refill before failover', () => {
  assert.deepEqual(stallThresholdsForConnection({ effectiveType: '4g', downlink: 20 }), {
    recoverAfterMs: 10000,
    failoverAfterMs: 30000
  });
  assert.deepEqual(stallThresholdsForConnection({ effectiveType: '3g', downlink: 2 }), {
    recoverAfterMs: 15000,
    failoverAfterMs: 45000
  });
});

test('retired providers remain in code but are hidden from every user-facing source list', () => {
  const hiddenKeys = ['vidsrccc', 'omega', 'vixsrc', 'vidfast', 'vidsrcto', 'moviesapi', 'vidsrcme'];
  for (const key of hiddenKeys) assert.equal(PROVIDERS[key].userVisible, false);

  const visibleCandidates = getProviderCandidates('movie');
  assert.deepEqual(
    new Set(visibleCandidates),
    new Set(['vsembed', 'arsenal', 'platinum', 'febbox'])
  );
  hiddenKeys.forEach(key => assert.equal(visibleCandidates.includes(key), false));

  const settingsSource = readFileSync(new URL('../js/settings.js', import.meta.url), 'utf8');
  assert.match(settingsSource, /filter\(\(\[, provider\]\) => provider\.userVisible !== false\)/);
});

test('removed providers are absent and persisted preferences return to Plasma', () => {
  const setting = 'openccloud_settings';
  try {
    for (const provider of ['delta', 'videasy', 'pathos', 'ultra', 'vidlink', 'vidsrcsu', 'titan']) {
      assert.equal(PROVIDERS[provider], undefined);
      localStorage.setItem(setting, JSON.stringify({ _version: 8, provider, autoPlay: false }));
      assert.equal(getSettings().provider, 'vsembed');
      assert.equal(getSettings().autoPlay, false);
      assert.equal(JSON.parse(localStorage.getItem(setting)).provider, 'vsembed');
      assert.equal(getProviderUrlFor(provider, 'tv', 1399, 1, 2), getProviderUrlFor('vsembed', 'tv', 1399, 1, 2));
    }
  } finally {
    localValues.delete(setting);
  }
});

test('Arsenal and Platinum expose exact movie and TV routes', () => {
  assert.equal(PROVIDERS.arsenal.name, 'Arsenal');
  assert.equal(PROVIDERS.arsenal.requiresUnsandboxedFrame, true);
  assert.equal(PROVIDERS.vsembed.requiresUnsandboxedFrame, true);
  assert.equal(PROVIDERS.platinum.requiresUnsandboxedFrame, undefined);
  assert.equal(PROVIDERS.platinum.name, 'Platinum');
  assert.equal(getProviderUrlFor('arsenal', 'movie', 550), 'https://vidlink.pro/movie/550');
  assert.equal(getProviderUrlFor('arsenal', 'tv', 1399, 1, 2), 'https://vidlink.pro/tv/1399/1/2');
  assert.equal(getProviderUrlFor('platinum', 'movie', 550), 'https://cinesrc.st/embed/movie/550');
  assert.equal(getProviderUrlFor('platinum', 'tv', 1399, 1, 2), 'https://cinesrc.st/embed/tv/1399?s=1&e=2');
  assert.equal(PROVIDERS.vixsrc.userVisible, false);
});

test('only the configured Arsenal and Plasma playback routes can omit the browser sandbox', () => {
  const source = readFileSync(new URL('../js/player.js', import.meta.url), 'utf8');
  for (const key of ['arsenal', 'vsembed']) {
    for (const type of ['movie', 'tv']) {
      const src = getProviderUrlFor(key, type, 550, 1, 2);
      assert.equal(requiresDirectFrame(key, src + '?startAt=45'), true);
      assert.equal(requiresDirectFrame(key, src.replace('https:', 'http:')), false);
      assert.equal(requiresDirectFrame(key, src.replace('.pro/', '.pro.invalid/').replace('.ru/', '.ru.invalid/')), false);
      assert.equal(requiresDirectFrame(key, src + '/extra'), false);
      assert.equal(requiresDirectFrame('platinum', src), false);
    }
  }
  assert.equal(requiresDirectFrame('vsembed', 'https://vidlink.pro/movie/550'), false);
  assert.match(source, /if \(!nativeFireTV && !direct\)\s*\{[\s\S]*setAttribute\('sandbox'/);
  assert.match(source, /allow-scripts/);
  assert.match(source, /allow-forms/);
  assert.doesNotMatch(source, /allow-top-navigation/);
});

test('Omega retains its working tags and exact movie and TV embed URLs', () => {
  const expected = {
    omega: ['https://embedmaster.link/movie/666243', 'https://embedmaster.link/tv/94997/1/1']
  };

  for (const [key, [movieUrl, tvUrl]] of Object.entries(expected)) {
    assert.deepEqual(PROVIDERS[key].tags, ['New', 'Working']);
    assert.equal(getProviderUrlFor(key, 'movie', 666243), movieUrl);
    assert.equal(getProviderUrlFor(key, 'tv', 94997, 1, 1), tvUrl);
  }

  const providersMarkedNew = Object.entries(PROVIDERS)
    .filter(([, provider]) => provider.tags?.includes('New') || provider.rank === 'New')
    .map(([key]) => key);
  assert.deepEqual(providersMarkedNew, ['omega']);
});

test('original provider names are preserved without character aliases', () => {
  assert.equal(PROVIDERS.moviesapi.name, 'Dossier');
  assert.equal(PROVIDERS.vidsrcme.name, 'Pulse');
  assert.equal(PROVIDERS.vixsrc.name, 'Magma');
  assert.equal(PROVIDERS.vidfast.name, 'VidFast');
  assert.equal(PROVIDERS.vsembed.rank, 'Default');

  const forbiddenAliases = new Set(['Rakan', 'Bard', 'Xayah', 'Ekko', 'Naafiri', 'Ryze']);
  assert.equal(Object.values(PROVIDERS).some(provider => forbiddenAliases.has(provider.name)), false);
});

test('exact playback checkpoints stay isolated per episode', () => {
  const contextOne = { id: '42', type: 'tv', season: 1, episode: 2 };
  const first = mergePlaybackCheckpoint({}, contextOne, {
    seconds: 413.7,
    durationSeconds: 2712.4,
    updatedAt: '2026-07-19T01:00:00.000Z'
  });
  const second = mergePlaybackCheckpoint(first, { ...contextOne, episode: 3 }, {
    seconds: 12.3,
    durationSeconds: 2630,
    updatedAt: '2026-07-19T02:00:00.000Z'
  });

  assert.equal(getSavedPlaybackSeconds(second, 'tv', 1, 2), 413.7);
  assert.equal(getSavedPlaybackDuration(second, 'tv', 1, 2), 2712.4);
  assert.equal(getSavedPlaybackSeconds(second, 'tv', 1, 3), 12.3);
  assert.equal(second.progress_seconds, 414);
  assert.equal(second.episode, 2);
});

test('movie checkpoints preserve sub-second local precision and reject short ad samples', () => {
  const movie = mergePlaybackCheckpoint({}, { id: '99', type: 'movie' }, {
    seconds: 3671.6,
    durationSeconds: 7200.2
  });
  assert.equal(getSavedPlaybackSeconds(movie, 'movie'), 3671.6);
  assert.equal(getSavedPlaybackDuration(movie, 'movie'), 7200.2);
  assert.equal(isPlausiblePlaybackSample({ seconds: 15, durationSeconds: 30 }), false);
  assert.equal(isPlausiblePlaybackSample({ seconds: 15, durationSeconds: 7200 }), true);
});

test('native child-frame bridge forwards controls and resumes the content video', () => {
  const listeners = {};
  const documentListeners = {};
  const messages = [];
  const videoListeners = {};
  let recoveryPlayCalls = 0;
  class MockHTMLElement {}
  MockHTMLElement.prototype.click = () => {};
  const parent = { postMessage: message => messages.push(message) };
  const video = {
    tagName: 'VIDEO',
    currentTime: 0,
    duration: 3600,
    paused: true,
    ended: false,
    readyState: 4,
    networkState: 1,
    seekable: { length: 1, start: () => 0, end: () => 3600 },
    buffered: {
      length: 1,
      start: () => 0,
      end: () => 360
    },
    error: null,
    videoWidth: 1920,
    videoHeight: 1080,
    addEventListener: (type, listener) => { videoListeners[type] = listener; },
    setAttribute: () => {},
    play: () => {
      recoveryPlayCalls += 1;
      return Promise.resolve();
    },
    getBoundingClientRect: () => ({ width: 1280, height: 720 }),
    querySelectorAll: () => []
  };
  const mockWindow = {
    top: {},
    parent,
    location: { href: 'https://vixsrc.to/tv/1/1/1', hostname: 'vixsrc.to' },
    open: () => null,
    addEventListener: (type, listener) => { listeners[type] = listener; },
    dispatchEvent: () => {}
  };
  const mockDocument = {
    addEventListener: (type, listener) => { documentListeners[type] = listener; },
    querySelectorAll: selector => selector === 'video' ? [video] : [],
    documentElement: {},
    referrer: '',
    body: {
      innerText: 'Movie player ready',
      childElementCount: 1,
      querySelectorAll: () => [video]
    }
  };

  runInNewContext(
    readFileSync(new URL('../src-tauri/src/blocker_init.js', import.meta.url), 'utf8'),
    {
      window: mockWindow,
      document: mockDocument,
      HTMLElement: MockHTMLElement,
      URL,
      Date,
      CustomEvent: class {},
      MutationObserver: class { observe() {} }
    }
  );

  assert.equal(mockDocument.referrer, 'https://github.com/');
  documentListeners.DOMContentLoaded();
  listeners.message({
    source: parent,
    data: {
      channel: '__opencloud_player_control_v1__',
      type: 'resume',
      seconds: 321.4,
      durationSeconds: 3600,
      sessionKey: 'movie:99'
    }
  });
  videoListeners.timeupdate();
  video.paused = false;
  videoListeners.waiting();
  listeners.message({
    source: parent,
    data: {
      channel: '__opencloud_player_control_v1__',
      type: 'recover',
      sessionKey: 'movie:99'
    }
  });
  listeners.message({
    source: parent,
    data: {
      channel: '__opencloud_player_control_v1__',
      type: 'play',
      sessionKey: 'movie:99'
    }
  });

  assert.equal(listeners.keydown, undefined);
  assert.equal(listeners.mousemove, undefined);
  assert.equal(video.currentTime, 321.4);
  assert.ok(messages.some(message => message.type === 'frame-ready' && message.documentReady === true));
  assert.ok(messages.some(message => message.type === 'resume-applied' && message.sessionKey === 'movie:99'));
  assert.ok(messages.some(message => message.type === 'playback-progress'
    && message.sessionKey === 'movie:99'
    && message.sample.seconds === 321.4
    && Math.abs(message.sample.bufferedAheadSeconds - 38.6) < 0.01));
  assert.ok(messages.some(message => message.type === 'playback-progress' && message.eventName === 'waiting'));
  assert.equal(recoveryPlayCalls, 1);
  assert.ok(messages.some(message => message.type === 'playback-progress' && message.eventName === 'recovery-observed'));
});

test('Continue Watching needs real playback in the adjacent episode to move past uncertain credits', () => {
  const show = { seasons: [{ season_number: 1, episode_count: 3 }] };
  for (const duration of [900, 1800, 2700, 3600, 5400]) {
    for (const prior of [0.5, 0.6, 2 / 3, 0.71, 0.82, 0.89]) {
      for (const following of [0, 1, 30, 119, 120, 200].map(seconds => seconds + 0.001)) {
        const row = { season: 1, episode: 1, episodes: {
          s1e1: { playbackSeconds: duration * prior, durationSeconds: duration,
            watchedRanges: [[0, duration * prior]], completed: false },
          s1e2: { playbackSeconds: following, durationSeconds: duration,
            watchedRanges: [[0, following]], completed: false }
        }};
        const shouldAdvance = prior >= 2 / 3 && following >= 120;
        assert.deepEqual(resolveUpNextEpisode(show, row),
          { season: 1, episode: shouldAdvance ? 2 : 1, advanced: shouldAdvance });
        assert.equal(row.episodes.s1e1.completed, false);
      }
    }
  }
});

test('a genuinely completed later episode supersedes a stale cursor across season boundaries', () => {
  const show = { seasons: [{ season_number: 1, episode_count: 2 }, { season_number: 2, episode_count: 3 }] };
  const progress = { season: 1, episode: 1, episodes: {
    s1e1: { playbackSeconds: 303.5, completed: false },
    s1e2: { playbackSeconds: 1800, durationSeconds: 1800, completed: true },
    s2e1: { playbackSeconds: 195.125, durationSeconds: 1800, completed: false }
  }};
  assert.deepEqual(resolveUpNextEpisode(show, progress), { season: 2, episode: 1, advanced: true });
  assert.deepEqual(resolveUpNextEpisode({ ...show, last_episode_to_air: { season_number: 1, episode_number: 2 } },
    { ...progress, episodes: { s1e1: progress.episodes.s1e1, s1e2: progress.episodes.s1e2 } }),
  { season: 1, episode: 2, advanced: false });
});

test('a legacy end position advances to meaningful adjacent playback but ignores an accidental open', () => {
  const show = { seasons: [{ season_number: 1, episode_count: 8 }] };
  const row = { season: 1, episode: 5, episodes: {
    s1e5: { playbackSeconds: 1796.5, durationSeconds: 1800, eventName: 'checkpoint', watchedRanges: [] },
    s1e6: { playbackSeconds: 361.625, durationSeconds: 1780 }
  } };
  assert.deepEqual(resolveUpNextEpisode(show, row), { season: 1, episode: 6, advanced: true });
  row.episodes.s1e6.completed = true;
  assert.equal(resolveUpNextEpisode(show, row).episode, 7);
  row.episodes.s1e6 = { playbackSeconds: 500, durationSeconds: 1780, eventName: 'seeked', watchedRanges: [] };
  assert.deepEqual(resolveUpNextEpisode(show, row), { season: 1, episode: 5, advanced: false });
  row.episodes.s1e6.eventName = 'timeupdate';
  row.episodes.s1e5.watchedRanges = [[0, 900]];
  assert.equal(resolveUpNextEpisode(show, row).episode, 5);
});

test('a later verified finish repairs Continue Watching without completing earlier partial episodes', () => {
  const show = { seasons: [{ season_number: 3, episode_count: 8 }] };
  const current = { season: 3, episode: 5, episodes: {
    resumeStart: { season: 3, episode: 5 },
    s3e5: { playbackSeconds: 2999, durationSeconds: 3286, completed: false, eventName: 'checkpoint',
      watchedRanges: [[2991, 2999]], updated_at: '2026-12-02T12:00:00Z' },
    s3e6: { playbackSeconds: 2582, durationSeconds: 3857, completed: false,
      watchedRanges: [[2492, 2582]], updated_at: '2026-12-03T12:00:00Z' },
    s3e7: { playbackSeconds: 3872, durationSeconds: 4068, completed: true, eventName: 'timeupdate',
      watchedRanges: [[100, 3872]], updated_at: '2026-12-04T12:00:00Z' },
    s3e8: { playbackSeconds: 84.125, durationSeconds: 4000, watchedRanges: [[0, 84.125]] }
  } };
  assert.deepEqual(resolveUpNextEpisode(show, current), { season: 3, episode: 8, advanced: true });
  assert.equal(current.episodes.s3e5.completed, false);
  assert.equal(current.episodes.s3e6.completed, false);

  const later = current.episodes.s3e7;
  current.episodes.s3e7 = { ...later, eventName: 'seeked', watchedRanges: [[0, 15]], completed: false };
  assert.deepEqual(resolveUpNextEpisode(show, current), { season: 3, episode: 5, advanced: false });
  current.episodes.s3e7 = later;
  current.episodes.s3e5.updated_at = '2026-12-05T12:00:00Z';
  assert.deepEqual(resolveUpNextEpisode(show, current), { season: 3, episode: 5, advanced: false });
});
