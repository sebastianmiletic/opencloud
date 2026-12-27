import test from 'node:test';
import assert from 'node:assert/strict';
import { cuesAt } from '../js/episode-cues.js';
import { fireRemoteAction } from '../js/fire-tv.js';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as adapters from '../js/provider-playback.js';
import * as playback from '../js/playback-progress.js';
import * as merge from '../js/data-merge.js';
import { PROVIDERS, getProviderUrlFor } from '../js/config.js';

const frameWindow = {};
const movie = { id: '550', type: 'movie', season: null, episode: null };
const tv = { id: '1399', type: 'tv', season: 1, episode: 2 };
function message(providerKey, data, context = movie, overrides = {}, previous = {}) {
  const event = { origin: adapters.BROWSER_PLAYBACK[providerKey].origins[0], source: frameWindow, data, ...overrides };
  return adapters.parseProviderEvent(event, { providerKey, frameWindow, context }, previous);
}
const playerEvent = (currentTime = 321.4, extra = {}) => ({ type: 'PLAYER_EVENT',
  data: { event: 'timeupdate', currentTime, duration: 7200, tmdbId: '550', mediaType: 'movie', ...extra } });

const plasmaEvent = (seconds = 321.4, status = 'playing', info = movie, duration = 7200) => ({
  type: 'PLAYER_EVENT', data: {
    player_info: { tmdb: info.id, mediaType: info.type, season: info.season, episode: info.episode },
    player_status: status, player_progress: seconds, player_duration: duration
  }
});

test('Plasma transport maps only supported play, pause and seek commands', () => {
  assert.deepEqual(adapters.plasmaCommand('play'), { player: true, action: 'play' });
  assert.deepEqual(adapters.plasmaCommand('pause'), { player: true, action: 'pause' });
  assert.deepEqual(adapters.plasmaCommand('seek', [187.6]), { player: true, action: 'seek188' });
  assert.deepEqual(adapters.plasmaCommand('seek', [0]), { player: true, action: 'seek0' });
  for (const args of [[], [-1], [Infinity], [NaN], ['188']]) {
    assert.equal(adapters.plasmaCommand('seek', args), null);
  }
  assert.equal(adapters.plasmaCommand('getCurrentTime'), null);
});

test('Plasma relay payloads normalize real VidAPI time/status fields', () => {
  for (const [status, eventName] of [['playing', 'playing'], ['paused', 'pause'], ['seeked', 'seeked'], ['completed', 'ended']]) {
    const data = plasmaEvent(321.4, status);
    assert.deepEqual(message('vsembed', data), {
      kind: 'progress', eventName, sample: { seconds: 321.4, durationSeconds: 7200 }
    });
    assert.deepEqual(message('vsembed', JSON.stringify(data)), message('vsembed', data));
  }
  assert.equal(message('vsembed', plasmaEvent(123, 'playing', tv), tv).sample.seconds, 123);
});

test('Plasma rejects wrong titles/episodes and untrusted or stale nested-frame events', () => {
  for (const info of [{ ...movie, id: '551' }, { ...movie, type: 'tv' }, { ...movie, id: null }]) {
    assert.equal(message('vsembed', plasmaEvent(123, 'playing', info)), null);
  }
  for (const info of [{ ...tv, season: 2 }, { ...tv, episode: 3 }, { ...tv, episode: null }]) {
    assert.equal(message('vsembed', plasmaEvent(123, 'playing', info), tv), null);
  }
  for (const overrides of [{ source: {} }, { origin: 'https://cloudorchestranova.com' },
    { origin: 'https://vsembed.ru.attacker.test' }, { origin: 'http://vsembed.ru' }]) {
    assert.equal(message('vsembed', plasmaEvent(), movie, overrides), null);
  }
});

test('Plasma requires fresh numeric time and duration on every event, never ad/startup estimates', () => {
  const previous = { seconds: 100, durationSeconds: 7200 };
  for (const seconds of [null, undefined, '123', true, NaN, Infinity, -1, 8000]) {
    const data = plasmaEvent(123, 'paused');
    data.data.player_progress = seconds;
    assert.equal(message('vsembed', data, movie, {}, previous), null);
  }
  for (const duration of [null, '7200', 0, 30, Infinity]) {
    assert.equal(message('vsembed', plasmaEvent(10, 'playing', movie, duration), movie, {}, previous), null);
  }
  for (const status of ['unknown', '__proto__', 'constructor', 'toString', null, {}]) {
    assert.equal(message('vsembed', plasmaEvent(123, status)), null);
  }
  assert.equal(message('vsembed', playerEvent()), null);
  assert.equal(message('arsenal', plasmaEvent()), null);
});

test('Arsenal accepts trusted VidLink events only for the active title and episode', () => {
  const data = playerEvent(321.4, { mtmdbId: 550 });
  delete data.data.tmdbId;
  assert.deepEqual(message('arsenal', JSON.stringify(data)), {
    kind: 'progress', eventName: 'timeupdate', sample: { seconds: 321.4, durationSeconds: 7200 }
  });
  assert.equal(message('arsenal', playerEvent(123, { mtmdbId: 1399, mediaType: 'tv', season: 1, episode: 2 }), tv).sample.seconds, 123);
  for (const overrides of [{ origin: 'https://attacker.test' }, { source: {} },
    { origin: 'https://vidlink.pro.attacker.test' }, { origin: 'http://vidlink.pro' }]) {
    assert.equal(message('arsenal', data, movie, overrides), null);
  }
  for (const invalid of ['invalid JSON', '[1,2]', null, {}, 'x'.repeat(65537),
    playerEvent(NaN), playerEvent(9000), playerEvent(12, { duration: 30 }),
    playerEvent(123, { tmdbId: 551 }), playerEvent(123, { event: 'unknown' })]) {
    assert.equal(message('arsenal', invalid), null);
  }
  assert.equal(message('arsenal', playerEvent(123, { mtmdbId: 1399, mediaType: 'tv', season: 1, episode: 3 }), tv), null);
});

test('CineSrc normalizes events, metadata and getter replies with bounded cached state', () => {
  assert.deepEqual(message('platinum', { type: 'cinesrc:ready' }), { kind: 'ready' });
  assert.deepEqual(message('platinum', { type: 'cinesrc:loadedmetadata', duration: 7200 }),
    { kind: 'metadata', durationSeconds: 7200, mediaLoaded: true });
  const previous = { seconds: 499.5, durationSeconds: 7200 };
  for (const name of ['pause', 'ended', 'play']) {
    assert.equal(message('platinum', { type: `cinesrc:${name}` }, movie, {}, previous).sample.seconds, 499.5);
    assert.equal(message('platinum', { type: `cinesrc:${name}` }), null);
  }
  const result = message('platinum', { type: 'cinesrc:response', command: 'getCurrentTime', result: 500 }, movie, {}, previous);
  assert.equal(result.eventName, 'checkpoint');
  assert.equal(result.sample.seconds, 500);
  assert.equal(message('platinum', { type: 'cinesrc:response', command: 'getCurrentTime', result: null }), null);
  assert.equal(message('platinum', { type: 'cinesrc:timeupdate', currentTime: null, duration: 7200 }, movie, {}, previous), null);
  assert.equal(message('platinum', { type: 'cinesrc:timeupdate', currentTime: 100, duration: 60 }), null);
});

test('resume URLs use only verified provider parameters and preserve TV coordinates', () => {
  const cases = [
    ['vsembed', 'https://vsembed.ru/embed/movie/550', 'startAt'],
    ['vsembed', 'https://vsembed.ru/embed/tv/1399/1/2?autoplay=1', 'startAt'],
    ['platinum', 'https://cinesrc.st/embed/tv/1399?s=1&e=2', 't'],
    ['arsenal', 'https://vidlink.pro/tv/1399/1/2', 'startAt']
  ];
  for (const [key, input, param] of cases) {
    const result = new URL(adapters.withBrowserResume(input, key, 321.46));
    assert.equal(result.searchParams.get(param), '321.46');
    assert.equal(result.pathname, new URL(input).pathname);
    if (key === 'platinum') {
      assert.equal(result.searchParams.get('s'), '1');
      assert.equal(result.searchParams.get('e'), '2');
      assert.equal(result.searchParams.get('continueprompt'), 'false');
      assert.equal(result.searchParams.has('seek'), false); // seek is the button interval, not start time.
    }
    assert.equal(adapters.withBrowserResume(input, key, 0), input);
  }
  const unsupported = 'https://embedmaster.link/movie/550';
  assert.equal(adapters.withBrowserResume(unsupported, 'omega', 321), unsupported);
  assert.equal(adapters.withBrowserResume(unsupported, 'platinum', 321), unsupported);
  assert.equal(new URL(adapters.withBrowserResume('https://cinesrc.st/embed/movie/550', 'platinum', 0.375))
    .searchParams.get('t'), '0.375');
});

// Execute the actual storage and player persistence functions, with only network
// and UI dependencies stubbed. Test reloads use a new in-memory module instance.
const playerSource = readFileSync(new URL('../js/player.js', import.meta.url), 'utf8');
const storageSource = readFileSync(new URL('../js/storage.js', import.meta.url), 'utf8')
  .replace(/^import\s[\s\S]*?from\s+'[^']+';/gm, '').replace(/\bexport /g, '');
const segment = (start, end) => playerSource.slice(playerSource.indexOf(start), playerSource.indexOf(end, playerSource.indexOf(start)));

async function storageHarness(localStorage, userId, remote = {}) {
  const uploaded = [];
  const context = {
    console, localStorage, ...merge, ...playback,
    getCurrentAuthUser: () => ({ id: userId }),
    setUserCollection() {}, setUserHistory() {}, setWatchProgress() {}, setUserFolders() {},
    fetchCollection: async () => [], fetchWatchHistory: async () => [], fetchWatchProgress: async () => remote,
    fetchUserSettings: async () => null, fetchProfile: async () => null, fetchFolders: async () => [], fetchDataTombstones: async () => [],
    backupMyUserData: async () => {}, syncDataTombstones: async () => {}, syncCollection: async () => {},
    syncWatchHistory: async () => {}, syncSaveFolders: async () => {},
    syncSaveProgress: async (id, item) => { uploaded.push({ id, item }); }
  };
  runInNewContext(`${storageSource}\nthis.storage = { initStorage, getWatchProgress, saveWatchProgress, syncWatchProgressCheckpoint };`, context);
  await context.storage.initStorage();
  return { ...context.storage, uploaded };
}

function localHarness() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

function playerHarness(storage, state = movie, key = 'platinum', nativeFireTV = false) {
  const classes = new Set();
  const commands = [], callbacks = [], toasts = [];
  const nextArt = { hidden: true, removeAttribute() {} };
  const nextMeta = { textContent: '' };
  const frame = { contentWindow: {}, classList: { remove() {} }, src: '' };
  const context = {
    console, ...adapters, ...playback, URL, Date, Number, String, Object, Math, performance,
    nativeFireTV, fireRemoteAction, nativeToggleRequestedAt: null,
    skipIntro: { hidden: true }, activeMarkers: null, cuesAt, episodeMarkers: async () => null,
    platinumControls: undefined, playerChrome: undefined,
    playerState: { ...state, tmdbData: { title: 'Series', 1: 10 } },
    playerFrame: frame, playerFrameStatus: null, playerOverlay: { dataset: {}, classList: { contains: x => classes.has(x),
      add: x => classes.add(x), remove: x => classes.delete(x) } },
    _browserProgress: {}, _currentProviderKey: key, _playerFrameSessionToken: 1, _providerSwitchToken: 1,
    _metadataRequestId: 1, _isPlayerFullscreen: false, _activePlaybackFrameId: null,
    _activePlaybackDuration: 0, _activePlaybackFrameSeenAt: 0, _sessionResumePoint: null,
    _lastPlaybackCheckpoint: null, _seriesResumeAnchor: null, _episodeExplicitlySelected: false,
    _lastLocalCheckpointAt: 0, _lastCloudCheckpointAt: 0,
    _checkpointResolvers: [], _resumeConfirmationKey: null, _autoplayNextEpisode: false,
    _mediaStarted: false, _mediaStartupTimer: null, _playbackSignalsActive: false,
    _nextEpisodeTarget: null, _nextEpisodePhase: null, _nextEpisodeTimer: null, _dismissedNextEpisodeKey: null,
    playerUpNext: { classList: { add: name => classes.add('prompt-' + name),
      remove: name => classes.delete('prompt-' + name) } },
    playerUpNextStatus: { textContent: '' }, playerUpNextTitle: { textContent: '' },
    LOCAL_CHECKPOINT_INTERVAL_MS: 10000, CLOUD_CHECKPOINT_INTERVAL_MS: 60000,
    _sessionStart: 0, _sessionSeconds: 0, _playerOpenedAt: 0,
    _providerCandidates: [], _attemptedProviders: new Set(), _metadataFailed: false,
    isTauri: () => false, getCurrentProgress: storage.getWatchProgress,
    setCurrentProgress: storage.saveWatchProgress, syncWatchProgressCheckpoint: storage.syncWatchProgressCheckpoint,
    confirmPlayerFrameReady() {}, stopProviderHealthProbes() {}, clearTimeout() {},
    updatePlaybackHealth() {}, trackWatchTime() {},
    getSettings: () => ({ autoPlay: true }),
    switchEpisode: (season, episode, _name, options) => { context.switched = { season, episode, options }; },
    showToast: text => toasts.push(text),
    finishEpisodeSession: () => context.flushPlaybackCheckpoint(),
    setPlayerState: next => { context.playerState = { ...context.playerState, ...next }; },
    resetPlaybackMonitoring: () => { context._browserProgress = {}; },
    updatePlayerTitle() {}, configureNextButton() {}, persistProgress: async () => {},
    loadSeasonData: async () => {}, handleSeasonLoadFailure() {},
    closeProviderMenu() {}, closeEpPopover() {}, requestFreshPlaybackCheckpoint: async () => false,
    flushElapsedAndSave() {}, stopProgressInterval() {}, stopFrameMonitoring() {}, clearHealthTimer() {},
    recordCurrentSession() {}, detachWatchActivityListeners() {}, setPlayerHealth() {}, unlockScroll() {},
    document: { body: { classList: { remove() {} } }, getElementById: id => id === 'playerUpNextMeta' ? nextMeta : nextArt },
    BASE_URL: 'https://test.invalid', IMG_BASE: 'https://images.test.invalid/',
    fetchWithAuth: async () => ({ episodes: [{ episode_number: 3, name: 'The Next Chapter', vote_average: 8.2, still_path: '/next.jpg' }] }),
    window: { dispatchEvent() {}, addEventListener: (name, fn) => { callbacks[name] = fn; } },
    CustomEvent: class {}, setTimeout: fn => { callbacks.push(fn); },
    getProviderUrlFor
  };
  frame.contentWindow.postMessage = (data, origin) => commands.push({ data, origin });
  runInNewContext([
    segment('function currentPlaybackContext()', 'function requestProviderPlayback()'),
    segment('function isActivePlaybackSample(', '/* Count only playback that the active media frame actually reports. */'),
    segment('function clearNextEpisodePrompt()', 'function resetPlaybackMonitoring()'),
    segment('function getNextEp(', 'function configureNextButton('),
    segment('function isFollowingEpisode(', 'async function switchEpisode('),
    segment('function updateNextEpisodePrompt(', 'function playPromptedNextEpisode('),
    segment('function getPlayerSrc(', 'function preconnectProvider('),
    segment('export function closePlayer()', 'export async function openPlayer(').replace('export ', ''),
    "window.addEventListener('pagehide', () => { flushPlaybackCheckpoint(); });"
  ].join('\n'), context);
  return { context, frame, commands, classes, callbacks, toasts,
    send: data => context.handleBrowserProviderMessage({ data, source: frame.contentWindow,
      origin: adapters.BROWSER_PLAYBACK[key].origins[0] }) };
}

test('APK media keys control only the current trusted Platinum frame', async () => {
  const storage = await storageHarness(localHarness(), 'account-a');
  const h = playerHarness(storage, movie, 'platinum', true);
  assert.equal(new URL(h.context.getPlayerSrc()).searchParams.get('controls'), 'false');
  const press = key => h.context.handleNativePlaybackKey({ key, preventDefault() {} });
  press('MediaPlayPause');
  assert.equal(h.commands.at(-1).data.command, 'getPaused');
  const response = { type: 'cinesrc:response', command: 'getPaused', result: false };
  h.context.handleBrowserProviderMessage({ data: response, origin: 'https://other.example', source: h.frame.contentWindow });
  h.context.handleBrowserProviderMessage({ data: response, origin: 'https://cinesrc.st', source: {} });
  assert.equal(h.commands.length, 1);
  h.send(response);
  assert.equal(h.commands.at(-1).data.command, 'pause');
  h.send({ type: 'cinesrc:timeupdate', currentTime: 5, duration: 7200 });
  assert.equal(h.context.playerOverlay.dataset.playbackTime, '5');
  assert.equal(h.context.playerOverlay.dataset.playbackDuration, '7200');
  press('MediaRewind');
  assert.equal(h.commands.at(-1).data.command, 'seek');
  assert.equal(h.commands.at(-1).data.args[0], 0);
  press('MediaFastForward');
  assert.equal(h.commands.at(-1).data.args[0], 15);
  assert.equal(h.commands.at(-1).origin, 'https://cinesrc.st');
});

test('movie close and website pagehide preserve the latest sample, then a fresh session resumes it', async () => {
  for (const action of ['close', 'pagehide']) {
    const local = localHarness(), storage = await storageHarness(local, 'account-a');
    const h = playerHarness(storage);
    h.send({ type: 'cinesrc:timeupdate', currentTime: 123.4, duration: 7200 });
    h.send({ type: 'cinesrc:timeupdate', currentTime: 125.7, duration: 7200 });
    // A regular update within ten seconds is cached without rewriting storage.
    assert.equal(storage.getWatchProgress()['550'].playbackSeconds, 123.4);
    if (action === 'close') h.context.closePlayer();
    else h.callbacks.pagehide();
    assert.equal(JSON.parse(local.getItem('oc_user_account-a_progress'))['550'].playbackSeconds, 125.7);
    const reloaded = await storageHarness(local, 'account-a');
    const next = playerHarness(reloaded);
    const url = new URL(next.context.getPlayerSrc());
    assert.equal(url.searchParams.get('t'), '125.7');
    assert.equal(url.searchParams.get('continueprompt'), 'false');
    assert.ok(reloaded.uploaded.some(upload => upload.item.progress_seconds === 126));
    const otherAccount = await storageHarness(local, 'account-b');
    assert.equal(otherAccount.getWatchProgress()['550'], undefined);
  }
});

test('Plasma saves the latest movie sample on player close/site exit and resumes after reload', async () => {
  for (const action of ['close', 'pagehide', 'pause']) {
    const local = localHarness(), storage = await storageHarness(local, 'account-a');
    const h = playerHarness(storage, movie, 'vsembed');
    h.send(plasmaEvent(123.4));
    h.send(plasmaEvent(125.7));
    assert.equal(storage.getWatchProgress()['550'].playbackSeconds, 123.4);
    if (action === 'close') h.context.closePlayer();
    else if (action === 'pagehide') h.callbacks.pagehide();
    else h.send(plasmaEvent(125.7, 'paused'));
    const reloaded = await storageHarness(local, 'account-a');
    const next = playerHarness(reloaded, movie, 'vsembed');
    assert.equal(new URL(next.context.getPlayerSrc()).searchParams.get('startAt'), '125.7');
    assert.ok(reloaded.uploaded.some(upload => upload.item.progress_seconds === 126));
    const otherAccount = await storageHarness(local, 'account-b');
    assert.equal(otherAccount.getWatchProgress()['550'], undefined);
  }
});

test('Plasma checkpoints stay per episode and backward seeks save after a confirmed resume', async () => {
  const local = localHarness(), storage = await storageHarness(local, 'account-a');
  const h = playerHarness(storage, tv, 'vsembed');
  h.context._sessionResumePoint = { contextKey: 'tv:1399:s1:e2', seconds: 600, durationSeconds: 7200, active: true };
  h.send(plasmaEvent(0, 'playing', tv));
  assert.equal(storage.getWatchProgress()['1399'], undefined);
  h.send(plasmaEvent(600, 'seeked', tv));
  assert.equal(h.context._sessionResumePoint.active, false);
  h.send(plasmaEvent(500, 'seeked', tv));
  h.send(plasmaEvent(505, 'paused', tv));
  const reloaded = await storageHarness(local, 'account-a');
  assert.equal(reloaded.getWatchProgress()['1399'].episodes.s1e2.playbackSeconds, 505);
  const next = playerHarness(reloaded, tv, 'vsembed');
  const url = new URL(next.context.getPlayerSrc());
  assert.equal(url.pathname, '/embed/tv/1399/1/2');
  assert.equal(url.searchParams.get('startAt'), '505');
  next.context.playerState.episode = 3;
  assert.equal(new URL(next.context.getPlayerSrc()).searchParams.has('startAt'), false);
  next.send(plasmaEvent(510, 'playing', tv)); // Old episode cannot update the new one.
  assert.equal(reloaded.getWatchProgress()['1399'].episodes.s1e3, undefined);
});

test('Plasma completion is saved as a real end event, without duplicate desktop telemetry', async () => {
  const storage = await storageHarness(localHarness(), 'account-a');
  const h = playerHarness(storage, tv, 'vsembed');
  h.send(plasmaEvent(7200, 'completed', tv));
  assert.equal(storage.getWatchProgress()['1399'].episodes.s1e2.playbackSeconds, 7200);
  assert.equal(h.context._nextEpisodeTarget, null);
  assert.equal(storage.getWatchProgress()['1399'].episodes.s1e2.completed, false);
  h.context.isTauri = () => true;
  h.send(plasmaEvent(100, 'seeked', tv));
  assert.equal(storage.getWatchProgress()['1399'].episodes.s1e2.playbackSeconds, 7200);
});

test('pause/seeked save immediately; individual episode checkpoints survive reopen', async () => {
  const local = localHarness(), storage = await storageHarness(local, 'account-a');
  const h = playerHarness(storage, tv, 'vsembed');
  const data = (seconds, event = 'playing') => plasmaEvent(seconds, event, tv, 3600);
  h.send(data(600));
  h.send(data(1200, 'seeked'));
  h.send(data(1190, 'seeked')); // A deliberate backwards seek is not discarded.
  assert.equal(storage.getWatchProgress()['1399'].episodes.s1e2.playbackSeconds, 1190);
  h.send(data(1192, 'paused'));
  const reloaded = await storageHarness(local, 'account-a');
  assert.equal(reloaded.getWatchProgress()['1399'].episodes.s1e2.playbackSeconds, 1192);
  const next = playerHarness(reloaded, tv, 'platinum');
  assert.equal(new URL(next.context.getPlayerSrc()).searchParams.get('t'), '1192');
  next.context.playerState.episode = 3;
  assert.equal(new URL(next.context.getPlayerSrc()).searchParams.has('t'), false);
});

test('same-frame CineSrc episode navigation preserves the old episode and never reuses its time', async () => {
  const storage = await storageHarness(localHarness(), 'account-a');
  const h = playerHarness(storage, tv);
  h.send({ type: 'cinesrc:timeupdate', currentTime: 777, duration: 3600 });
  h.send({ type: 'cinesrc:nextepisode', season: 1, episode: 3, internalNavigation: true });
  assert.equal(h.context.playerState.episode, 3);
  h.send({ type: 'cinesrc:pause' });
  assert.equal(storage.getWatchProgress()['1399'].episodes.s1e3, undefined);
  h.send({ type: 'cinesrc:response', command: 'getDuration', result: 3600 });
  h.send({ type: 'cinesrc:timeupdate', currentTime: 777, duration: 3600 });
  assert.equal(storage.getWatchProgress()['1399'].episodes.s1e3, undefined);
  h.send({ type: 'cinesrc:loadedmetadata', duration: 3500 });
  h.send({ type: 'cinesrc:timeupdate', currentTime: 777, duration: 3500 });
  assert.deepEqual(Array.from(h.commands.at(-1).data.args), [0]);
  h.send({ type: 'cinesrc:timeupdate', currentTime: 1, duration: 3500 });
  assert.equal(storage.getWatchProgress()['1399'].episodes.s1e2.playbackSeconds, 777);
  assert.equal(storage.getWatchProgress()['1399'].episodes.s1e3.playbackSeconds, 1);
  assert.equal(storage.getWatchProgress()['1399'].episode, 2);
});

test('startup samples cannot overwrite a saved resume point; backwards seeks work after resume', async () => {
  const storage = await storageHarness(localHarness(), 'account-a');
  const h = playerHarness(storage);
  h.context._sessionResumePoint = { contextKey: 'movie:550', seconds: 500, durationSeconds: 7200, active: true };
  h.send({ type: 'cinesrc:timeupdate', currentTime: 0, duration: 7200 });
  assert.equal(storage.getWatchProgress()['550'], undefined);
  h.send({ type: 'cinesrc:timeupdate', currentTime: 500, duration: 7200 });
  assert.equal(h.context._sessionResumePoint.active, false);
  assert.equal(h.toasts.length, 1);
  h.send({ type: 'cinesrc:seeked', currentTime: 100, duration: 7200 });
  assert.equal(storage.getWatchProgress()['550'].playbackSeconds, 100);
  assert.equal(h.toasts.length, 1);
});

test('closed players and desktop-native bridge sessions ignore browser messages', async () => {
  const storage = await storageHarness(localHarness(), 'account-a');
  const h = playerHarness(storage);
  h.classes.add('hidden');
  h.send({ type: 'cinesrc:timeupdate', currentTime: 100, duration: 7200 });
  h.classes.delete('hidden');
  h.context.isTauri = () => true;
  h.send({ type: 'cinesrc:timeupdate', currentTime: 100, duration: 7200 });
  assert.equal(storage.getWatchProgress()['550'], undefined);
});

for (const [key, provider] of Object.entries(PROVIDERS)) {
  for (let index = 0; index < 20; index++) {
    test(`${provider.name}: isolated desktop playback checkpoint ${index + 1}`, async () => {
      const local = localHarness();
      const storage = await storageHarness(local, 'fixture');
      const initial = { ...tv, season: 1 + index % 4, episode: 2 + index % 5 };
      const next = { ...initial, episode: initial.episode + 1 };
      const h = playerHarness(storage, initial, key);
      h.context.isTauri = () => true;
      const send = (context, seconds, eventName, playedRanges = [], rootFrameCurrent = true) => {
        h.context.handlePlayerFrameInput({ rootFrameCurrent, type: 'playback-progress', eventName,
          sessionKey: `tv:${context.id}:s${context.season}:e${context.episode}`, frameId: 'native',
          sample: { seconds, durationSeconds: 1800, playedRanges } });
      };
      const position = 1189.125 + index / 1000;
      send(initial, position, 'pause', [[0, position]]);
      send(initial, 1800, 'ended', [[0, position]]);
      assert.equal(storage.getWatchProgress()[tv.id].episode, initial.episode);
      assert.equal(storage.getWatchProgress()[tv.id].episodes[
        playback.episodeProgressKey(initial.season, initial.episode)].completed, false);
      assert.equal(h.context._nextEpisodeTarget, null);
      send(initial, position, 'seeked', [[0, position]]);
      h.context.playerState.episode = next.episode;
      send(initial, 0, 'pause');
      send(next, 71, 'pause', [], false);
      send(next, 5.375, 'pause');
      h.context.flushPlaybackCheckpoint();
      const recovered = (await storageHarness(local, 'fixture')).getWatchProgress()[tv.id];
      assert.equal(recovered.episode, initial.episode);
      assert.equal(playback.getSavedPlaybackSeconds(recovered, 'tv', initial.season, initial.episode), position);
      assert.equal(playback.getSavedPlaybackSeconds(recovered, 'tv', next.season, next.episode), 5.375);
      const embed = getProviderUrlFor(key, 'tv', tv.id, next.season, next.episode);
      if (key === 'febbox') assert.equal(embed, '');
      else assert.match(new URL(embed).href, /1399/);
    });
  }
}

for (const [key, adapter] of Object.entries(adapters.BROWSER_PLAYBACK)) {
  for (let index = 0; index < 12; index++) {
    test(`${key}: browser checkpoint protocol ${index + 1}`, () => {
      const season = index % 4 + 1, episode = index + 1, seconds = 120.567 + index;
      const context = { ...tv, season, episode };
      const sample = { currentTime: seconds, duration: 2300 };
      const data = adapter.protocol === 'cinesrc' ? { type: 'cinesrc:timeupdate', ...sample }
        : adapter.protocol === 'vidapi' ? plasmaEvent(seconds, 'paused', context, 2300)
        : playerEvent(seconds, { event: 'pause', duration: 2300, mtmdbId: 1399, mediaType: 'tv', season, episode });
      assert.equal(message(key, data, context).sample.seconds, seconds);
      assert.equal(message(key, data, context, { source: {} }), null);
      assert.equal(new URL(adapters.withBrowserResume(getProviderUrlFor(key, 'tv', tv.id, season, episode), key, seconds))
        .searchParams.get(adapter.resumeParam), String(seconds));
    });
  }
}

test('completion requires two-thirds of distinct playback and a near-end position', () => {
  const durationSeconds = 1800;
  const make = (watchedRanges, seconds = 1800) => playback.mergePlaybackCheckpoint({}, tv,
    { seconds, durationSeconds, watchedRanges }).episodes.s1e2;
  assert.equal(make([[0, 1199.999]]).completed, false);
  assert.equal(make([[0, 1200]]).completed, true);
  assert.equal(make([[0, 1200]], 1200).completed, false);
  assert.equal(make([[0, 800], [400, 1000]]).completed, false);
  assert.equal(make([[0, 900], [1500, 1800]]).completed, true);
  assert.equal(make([]).completed, false);
});

test('watching across reopens counts coverage once and moving to another episode preserves the unfinished cursor', () => {
  const sample = (seconds, watchedRanges) => ({ seconds, durationSeconds: 1800, watchedRanges });
  let progress = playback.mergePlaybackCheckpoint({}, tv, sample(800, [[0, 800]]));
  progress = playback.mergePlaybackCheckpoint(progress, { ...tv, episode: 3 }, sample(20.125, [[0, 20.125]]));
  assert.equal(progress.episode, 2);
  progress = playback.mergePlaybackCheckpoint(progress, tv, sample(1640, [[1200, 1640]]));
  assert.equal(progress.episodes.s1e2.completed, true);
  progress = playback.mergePlaybackCheckpoint(progress, { ...tv, episode: 3 }, sample(25.125, [[20.125, 25.125]]));
  assert.equal(progress.episode, 3);
  assert.equal(progress.playbackSeconds, 25.125);
  assert.equal(progress.episodes.s1e2.playbackSeconds, 1640);
});

test('seeks, pause gaps and a changed iframe do not add browser watch time', () => {
  const observation = (seconds, observedAt, extra = {}) => ({
    frameId: 'a', eventName: 'timeupdate', observedAt, sample: { seconds, durationSeconds: 1800 }, ...extra
  });
  const before = observation(130, 0);
  assert.deepEqual(playback.observedPlaybackRanges(before, observation(135, 5000)), [[130, 135]]);
  assert.deepEqual(playback.observedPlaybackRanges(before, observation(1300, 5000)), []);
  assert.deepEqual(playback.observedPlaybackRanges(before, observation(132, 5000, { eventName: 'seeked' })), []);
  assert.deepEqual(playback.observedPlaybackRanges(before, observation(132, 5000, { frameId: 'b' })), []);
  assert.deepEqual(playback.observedPlaybackRanges(observation(130, 0, { eventName: 'pause' }), observation(132, 5000)), []);
  assert.deepEqual(playback.observedPlaybackRanges(before, observation(132, 90000)), []);
  assert.deepEqual(playback.observedPlaybackRanges(before, observation(220, 90000, { eventName: 'pause' })), [[130, 220]]);
});

test('movie and series checkpoints sharing a TMDB number retain separate exact positions', () => {
  const film = { id: tv.id, type: 'movie' };
  const legacySeries = { season: 1, episode: 2, playbackSeconds: 165.684, durationSeconds: 1800 };
  assert.equal(playback.getSavedPlaybackSeconds(legacySeries, 'movie'), 0);
  assert.equal(playback.getSavedPlaybackDuration(legacySeries, 'movie'), 0);
  const movieProgress = playback.mergePlaybackCheckpoint({}, film, { seconds: 300.123, durationSeconds: 7000 });
  const tvProgress = playback.mergePlaybackCheckpoint({}, tv, { seconds: 165.684, durationSeconds: 1800 });
  for (const first of [movieProgress, tvProgress]) {
    const combined = merge.mergeProgressMaps({ [tv.id]: first }, { [tv.id]: first === movieProgress ? tvProgress : movieProgress })[tv.id];
    assert.equal(playback.getSavedPlaybackSeconds(combined, 'movie'), 300.123);
    assert.equal(playback.getSavedPlaybackSeconds(combined, 'tv', 1, 2), 165.684);
    assert.equal(playback.getSavedPlaybackDuration(combined, 'movie'), 7000);
    assert.equal(playback.getSavedPlaybackDuration(combined, 'tv', 1, 2), 1800);
    const updated = playback.mergePlaybackCheckpoint(combined, film, { seconds: 600.123, durationSeconds: 7000 });
    assert.equal(playback.getSavedPlaybackSeconds(updated, 'tv', 1, 2), 165.684);
    assert.equal(playback.getSavedPlaybackSeconds(updated, 'movie'), 600.123);
  }
});

test('account reload prefers exact cloud JSON over legacy integer episode columns', async () => {
  const syncSource = readFileSync(new URL('../js/sync.js', import.meta.url), 'utf8');
  const raw = syncSource.slice(syncSource.indexOf('function progressFromRow'),
    syncSource.indexOf('/* ─── Settings ─── */')).replace('export ', '');
  const data = [{ tmdb_id: 1399, media_type: 'tv', season: 1, episode: 2, progress_seconds: 601,
    duration_seconds: 1800, updated_at: '2026-12-02T01:00:00Z',
    episode_progress: { s1e2: { playbackSeconds: 600.625, durationSeconds: 1799.625,
      watchedRanges: [[0, 600.625]], completed: false } } }];
  const context = { console, getClient: () => ({ from: () => ({ select: () => ({
    eq: () => ({ order: () => ({ range: async () => ({ data }) }) })
  }) }) }) };
  runInNewContext(raw.replaceAll('export ', ''), context);
  const progress = await context.fetchWatchProgress('fixture');
  assert.equal(progress[1399].playbackSeconds, 600.625);
  assert.equal(progress[1399].durationSeconds, 1799.625);
  assert.equal(progress[1399].episodes.s1e2.watchedRanges[0][1], 600.625);
});

test('a final provider reply during the close animation can still save the latest timestamp', async () => {
  const storage = await storageHarness(localHarness(), 'fixture');
  const h = playerHarness(storage);
  h.send({ type: 'cinesrc:timeupdate', currentTime: 325.75, duration: 7200 });
  h.context.requestFreshPlaybackCheckpoint = async () => {
    h.context._checkpointResolvers.push(() => {});
  };
  h.context.closePlayer();
  h.send({ type: 'cinesrc:response', command: 'getCurrentTime', result: 326.125 });
  await h.callbacks.at(-1)();
  assert.equal(storage.getWatchProgress()['550'].playbackSeconds, 326.125);
});


test('an early Next click preserves the originally opened episode even before its first telemetry', () => {
  const progress = playback.mergePlaybackCheckpoint({}, { ...tv, episode: 3 }, {
    seconds: 3.625, durationSeconds: 1800, resumeAnchor: { season: 1, episode: 2 }
  });
  assert.equal(progress.episode, 2);
  assert.equal(playback.getSavedPlaybackSeconds(progress, 'tv', 1, 2), 0);
  assert.equal(playback.getSavedPlaybackSeconds(progress, 'tv', 1, 3), 3.625);
  assert.equal(progress.episodes.s1e2, undefined);
});


test('a real credits chapter shows Play Next without starting the autoplay countdown', async () => {
  const storage = await storageHarness(localHarness(), 'credits-fixture');
  const h = playerHarness(storage, tv);
  h.context.isTauri = () => true;
  const detail = (seconds, eventName = 'timeupdate') => ({
    rootFrameCurrent: true, type: 'playback-progress', frameId: 'active', sessionKey: 'tv:1399:s1:e2', eventName,
    sample: { seconds, durationSeconds: 1800, creditsStartSeconds: 1550, playedRanges: [[0, seconds]] }
  });
  h.context.handlePlayerFrameInput(detail(1549));
  assert.equal(h.context._nextEpisodeTarget, null);
  h.context.handlePlayerFrameInput(detail(1550));
  assert.equal(h.context.playerUpNextStatus.textContent, 'Credits started');
  assert.equal(storage.getWatchProgress()['1399'].episodes.s1e2.completed, true);
  assert.equal(h.context._nextEpisodeTarget.episode, 3);
  await Promise.resolve();
  assert.equal(h.context.playerUpNextTitle.textContent, 'The Next Chapter');
  assert.equal(h.context.document.getElementById('playerUpNextMeta').textContent, 'S1 E3 · ★ 8.2');
  assert.match(h.context.document.getElementById('playerUpNextArt').src, /\/w300\/next\.jpg$/);
  assert.equal(h.callbacks.length, 0);
  h.context.handlePlayerFrameInput(detail(1420, 'seeked'));
  assert.equal(h.context._nextEpisodeTarget, null);
  h.context.handlePlayerFrameInput(detail(1800, 'ended'));
  h.context.handlePlayerFrameInput(detail(1800, 'ended'));
  assert.equal(h.callbacks.length, 1);
  h.callbacks[0]();
  assert.equal(h.context.switched.episode, 3);
  assert.equal(h.context.switched.options.autoplay, true);
});

test('near-end fallback waits for watched playback and suppresses dismissed or finale prompts', async () => {
  const storage = await storageHarness(localHarness(), 'credits-fixture');
  const h = playerHarness(storage, tv);
  h.context.isTauri = () => true;
  const detail = (seconds, watchedTo, eventName = 'timeupdate') => ({
    rootFrameCurrent: true, type: 'playback-progress', eventName,
    frameId: 'active', sessionKey: 'tv:1399:s1:e2',
    sample: { seconds, durationSeconds: 1800, playedRanges: [[0, watchedTo]] }
  });
  h.context.handlePlayerFrameInput(detail(1720, 870, 'seeked'));
  assert.equal(h.context._nextEpisodeTarget, null);
  h.context.handlePlayerFrameInput(detail(1718, 1718));
  assert.equal(h.context._nextEpisodeTarget, null);
  h.context.handlePlayerFrameInput(detail(1720, 1720));
  assert.equal(h.context.playerUpNextStatus.textContent, 'Episode wrapping up');
  assert.equal(h.callbacks.length, 0);
  h.context._dismissedNextEpisodeKey = 'tv:1399:s1:e2';
  h.context.clearNextEpisodePrompt();
  h.context.handlePlayerFrameInput(detail(1800, 1800, 'ended'));
  assert.equal(h.context._nextEpisodeTarget, null);
  h.context._dismissedNextEpisodeKey = null;
  h.context.playerState.tmdbData = { 1: 2, seasons: [1] };
  h.context.handlePlayerFrameInput(detail(1800, 1800, 'ended'));
  assert.equal(h.context._nextEpisodeTarget, null);
});

test('desktop chapter detection ignores subtitle text and post-credit scenes', () => {
  const bridge = readFileSync(new URL('../src-tauri/src/blocker_init.js', import.meta.url), 'utf8');
  const start = bridge.indexOf('  const endCreditsStart =');
  const end = bridge.indexOf('  const videoSample =', start);
  const context = {};
  runInNewContext(bridge.slice(start, end) + '\nthis.detect = endCreditsStart;', context);
  const chapter = { kind: 'chapters', mode: 'disabled', cues: [
    { startTime: 120, text: 'Credits' }, { startTime: 400, text: 'Post-credits scene' },
    { startTime: 1600, text: 'Closing credits' },
    { startTime: 1700, text: 'Credits' }
  ] };
  const subtitle = { kind: 'subtitles', mode: 'showing', cues: [{ startTime: 50, text: 'End credits' }] };
  assert.equal(context.detect({ duration: 1800, textTracks: [subtitle, chapter] }), 1600);
  assert.equal(chapter.mode, 'hidden');
  assert.equal(subtitle.mode, 'showing');
  assert.equal(context.detect({ duration: 1800, textTracks: [subtitle] }), undefined);
});

test('closing a movie during marked credits saves completion and exact progress before the throttle expires', async () => {
  const storage = await storageHarness(localHarness(), 'movie-credits');
  const h = playerHarness(storage, movie);
  h.context.isTauri = () => true;
  const event = (seconds, eventName = 'timeupdate') => ({
    rootFrameCurrent: true, type: 'playback-progress', eventName,
    frameId: 'movie', sessionKey: 'movie:550',
    sample: { seconds, durationSeconds: 7000, creditsStartSeconds: 6420, playedRanges: [[0, seconds]] }
  });
  h.context.handlePlayerFrameInput(event(6419));
  assert.equal(storage.getWatchProgress()['550'].episodes.movie.completed, false);
  h.context.handlePlayerFrameInput(event(6420.125));
  const checkpoint = storage.getWatchProgress()['550'].episodes.movie;
  assert.equal(checkpoint.completed, true);
  assert.equal(checkpoint.playbackSeconds, 6420.125);
  assert.equal(checkpoint.creditsStartSeconds, 6420);
  h.context.flushPlaybackCheckpoint();
  assert.equal(playback.isMovieComplete(storage.getWatchProgress()['550'].episodes.movie), true);
});

test('unmarked movie credits fallback needs real late playback, and only recent unfinished movies remain eligible', () => {
  const end = (type, seconds, ranges, eventName = 'pause') => playback.mergePlaybackCheckpoint({}, { id: '5', type },
    { seconds, durationSeconds: 7000, watchedRanges: ranges, eventName }).episodes[type === 'movie' ? 'movie' : 's1e1'];
  assert.equal(playback.isMovieComplete(end('movie', 6740, [[0, 6740]])), true);
  assert.equal(playback.isMovieComplete(end('movie', 6650, [[0, 6650]])), false);
  assert.equal(playback.isMovieComplete(end('movie', 6800, [[0, 5000]], 'seeked')), false);
  assert.equal(playback.isMovieComplete(end('movie', 6800, [[6799, 6800]])), false);
  assert.equal(playback.isEpisodeComplete(end('tv', 6500, [[0, 5000]], 'seeked')), false);
  const now = Date.parse('2026-12-02T01:00:00Z');
  assert.equal(playback.isRecentMovieCheckpoint({ updated_at: '2026-11-18T01:00:00Z' }, now), true);
  assert.equal(playback.isRecentMovieCheckpoint({ updated_at: '2026-11-18T00:59:59Z' }, now), false);
});

test('finished movie checks retain saved rewatch positions and distinguish explicit ends from seeks', () => {
  const base = { playbackSeconds: 5900, durationSeconds: 6000, completed: false, watchedRanges: [] };
  assert.equal(playback.isMovieComplete(base), true);
  assert.equal(playback.isMovieComplete({ ...base, eventName: 'seeked' }), false);
  assert.equal(playback.isMovieComplete({ ...base, durationSeconds: 0 }, 6000), true);
  assert.equal(playback.isMovieComplete({ ...base, playbackSeconds: 3600 }), false);
  const watched = { media_type: 'movie', folder: 'Watched', folder_updated_at: '2026-11-01' };
  const checkpoint = { ...base, playbackSeconds: 5500, updated_at: '2026-11-02' };
  assert.equal(playback.isMovieFiledAsWatched(watched, checkpoint), true);
  assert.equal(playback.isMovieFiledAsWatched(watched, { ...checkpoint, playbackSeconds: 1500 }), false);
  const ended = playback.mergePlaybackCheckpoint({}, { id: '8', type: 'movie' },
    { seconds: 5999, durationSeconds: 6000, eventName: 'ended' });
  assert.equal(ended.episodes.movie.completed, true);
});

test('a confirmed series resume correction retains old episodes without letting them override the new cursor', () => {
  const old = { playbackSeconds: 41.2 };
  const current = { playbackSeconds: 2990.9 };
  const row = { season: 1, episode: 1, episodes: {
    s1e1: old, s3e5: current, resumeStart: { season: 3, episode: 5 }
  } };
  const selected = playback.selectEpisodeCheckpoint(row);
  assert.equal(selected.season, 3);
  assert.equal(selected.episode, 5);
  assert.equal(selected.playbackSeconds, current.playbackSeconds);
  assert.deepEqual(row.episodes.s1e1, old);
});

test('a brief Season 1 visit cannot displace a real Season 3 bookmark', () => {
  const row = { season: 1, episode: 1, episodes: {
    s1e1: { playbackSeconds: 21, watchedRanges: [[17, 21]], updated_at: '2026-12-04T11:52:00Z' },
    s3e3: { playbackSeconds: 261.5, updated_at: '2026-11-28T05:12:00Z' },
    s3e4: { playbackSeconds: 6, watchedRanges: [], updated_at: '2026-12-04T11:52:00Z' },
    s3e5: { playbackSeconds: 8.125, watchedRanges: [[0, 8.125]], updated_at: '2026-12-04T11:52:01Z' }
  } };
  const recovered = playback.selectEpisodeCheckpoint(row);
  assert.deepEqual([recovered.season, recovered.episode, recovered.playbackSeconds], [3, 3, 261.5]);
  row.episodes.resumeStart = { season: 3, episode: 5, updated_at: '2026-12-04T11:53:00Z' };
  const corrected = playback.selectEpisodeCheckpoint(row);
  assert.deepEqual([corrected.season, corrected.episode, corrected.playbackSeconds], [3, 5, 8.125]);
});

test('an intentionally selected episode earns a resume bookmark through playback without completing the prior episode', () => {
  const sample = (seconds, updatedAt, extra = {}) => ({
    seconds, durationSeconds: 1800, watchedRanges: [[0, seconds]], updatedAt, ...extra
  });
  const prior = playback.mergePlaybackCheckpoint({}, tv, sample(575, '2026-12-04T11:00:00Z'));
  const next = { ...tv, episode: 5 };
  const opened = playback.mergePlaybackCheckpoint(prior, next, sample(8, '2026-12-04T11:01:00Z', { explicitEpisode: true }));
  assert.equal(playback.selectEpisodeCheckpoint(opened).episode, 2);
  const played = playback.mergePlaybackCheckpoint(opened, next, sample(125.125, '2026-12-04T11:05:00Z', { explicitEpisode: true }));
  const resume = playback.selectEpisodeCheckpoint(played);
  assert.deepEqual([resume.episode, resume.playbackSeconds], [5, 125.125]);
  assert.equal(played.episodes.s1e2.completed, false);
});

test('a movie too short for the shelf still restores its exact checkpoint after reload', async () => {
  const local = localHarness();
  const account = await storageHarness(local, 'fixture');
  const h = playerHarness(account);
  h.send({ type: 'cinesrc:pause', currentTime: 73.125, duration: 7200 });
  const reopened = await storageHarness(local, 'fixture');
  const saved = reopened.getWatchProgress()[movie.id];
  assert.equal(playback.hasWatchedMovieMinimum(saved.episodes.movie), false);
  assert.equal(playback.getSavedPlaybackSeconds(saved, 'movie'), 73.125);
});

test('a different source cut cannot combine its viewing coverage with the previous cut', () => {
  const previous = playback.mergePlaybackCheckpoint({}, tv, {
    seconds: 915, durationSeconds: 2400, watchedRanges: [[0, 915]], eventName: 'pause'
  });
  const current = playback.mergePlaybackCheckpoint(previous, tv, {
    seconds: 1740, durationSeconds: 1800, watchedRanges: [[1000, 1740]], eventName: 'pause'
  });
  assert.equal(current.episodes.s1e2.completed, false);
  assert.deepEqual(current.episodes.s1e2.watchedRanges, [[1000, 1740]]);
  assert.equal(playback.getSavedPlaybackSeconds(current, 'tv', 1, 2), 1740);
});

test('a legacy series cursor pointing at a later episode recovers an earlier unfinished episode', () => {
  const progress = {
    season: 2, episode: 1,
    episodes: {
      s1e1: { completed: true, playbackSeconds: 1440 },
      s1e2: { completed: false, playbackSeconds: 590.125 },
      s2e1: { completed: false, playbackSeconds: 12 }
    }
  };
  const selected = playback.selectEpisodeCheckpoint(progress);
  assert.deepEqual([selected.season, selected.episode, selected.playbackSeconds], [1, 2, 590.125]);
  progress.episodes.s1e2 = { playbackSeconds: 1440.25, durationSeconds: 1800, creditsStartSeconds: 1440,
    watchedRanges: [[0, 1440.25]] };
  const next = playback.selectEpisodeCheckpoint(progress);
  assert.deepEqual([next.season, next.episode], [2, 1]);
});

test('end reports tolerate a sparse last update while seeks and unwatched endings stay unfinished', () => {
  const durationSeconds = 1800;
  const previous = playback.mergePlaybackCheckpoint({}, tv, {
    seconds: 1794.25, durationSeconds, watchedRanges: [[0, 1150], [1690, 1794.25]], eventName: 'timeupdate'
  });
  const finished = playback.mergePlaybackCheckpoint(previous, tv, {
    seconds: 1800, durationSeconds, eventName: 'ended'
  });
  assert.equal(finished.episodes.s1e2.completed, true);
  assert.equal(finished.episodes.s1e2.playbackSeconds, 1800);
  const seek = playback.mergePlaybackCheckpoint({}, tv, {
    seconds: 1700, durationSeconds, watchedRanges: [[0, 1700]], eventName: 'seeked'
  });
  assert.equal(playback.isEpisodeComplete(seek.episodes.s1e2), false);
  const unwatched = playback.mergePlaybackCheckpoint({}, tv, {
    seconds: 1800, durationSeconds, watchedRanges: [[1690, 1794.25]], eventName: 'ended'
  });
  assert.equal(playback.isEpisodeComplete(unwatched.episodes.s1e2), false);
});

test('movies need two minutes of actual playback to appear in Continue Watching', () => {
  assert.equal(playback.hasWatchedMovieMinimum({ playbackSeconds: 500, watchedRanges: [[480, 500]] }), false);
  assert.equal(playback.hasWatchedMovieMinimum({ playbackSeconds: 500, watchedRanges: [] }), false);
  assert.equal(playback.hasWatchedMovieMinimum({ playbackSeconds: 121, watchedRanges: [[0, 119.99]] }), false);
  assert.equal(playback.hasWatchedMovieMinimum({ playbackSeconds: 120, watchedRanges: [[0, 120]] }), true);
  assert.equal(playback.hasWatchedMovieMinimum({ playbackSeconds: 500, eventName: 'seeked' }), false);
  assert.equal(playback.hasWatchedMovieMinimum({ playbackSeconds: 120 }), true);
});

test('concurrent device writes retry and retain exact movie and episode checkpoints in the same row', async () => {
  const source = readFileSync(new URL('../js/sync.js', import.meta.url), 'utf8');
  const raw = source.slice(source.indexOf('function progressFromRow'), source.indexOf('/* ─── Settings ─── */'))
    .replaceAll('export ', '');
  const at = second => `2026-12-04T11:00:${String(second).padStart(2, '0')}Z`;
  const movieEntry = { playbackSeconds: 945.375, durationSeconds: 6000, updated_at: at(4) };
  let row = { tmdb_id: 1399, media_type: 'tv', season: 3, episode: 5, progress_seconds: 8, duration_seconds: 2800,
    updated_at: at(1), episode_progress: {
      resumeStart: { season: 3, episode: 5, updated_at: at(1) },
      s3e5: { playbackSeconds: 8.125, durationSeconds: 2800, updated_at: at(1) }
    } };
  let writes = 0;
  const query = change => {
    let matchedVersion;
    const builder = {
      eq(field, value) { if (field === 'updated_at') matchedVersion = value; return this; },
      select() { return this; },
      async maybeSingle() {
        if (!change) return { data: structuredClone(row) };
        writes++;
        if (writes === 1) row = { ...row, updated_at: at(4), episode_progress: { ...row.episode_progress, movie: movieEntry } };
        if (matchedVersion !== row.updated_at) return { data: null };
        row = { ...row, ...change };
        return { data: { tmdb_id: row.tmdb_id } };
      }
    };
    return builder;
  };
  const sb = { from: () => ({ select: () => query(), update: change => query(change) }) };
  const context = { console, ...merge, getClient: () => sb };
  runInNewContext(raw, context);
  assert.equal(await context.saveWatchProgress('fixture', {
    id: 1399, media_type: 'tv', season: 3, episode: 5, progress_seconds: 101,
    duration_seconds: 2800, updated_at: at(2), episodes: {
      s3e5: { playbackSeconds: 101.125, durationSeconds: 2800, watchedRanges: [[0, 101.125]], updated_at: at(2) }
    }
  }), true);
  assert.equal(writes, 2);
  assert.equal(row.episode_progress.movie.playbackSeconds, 945.375);
  assert.equal(row.episode_progress.s3e5.playbackSeconds, 101.125);
  assert.equal(row.episode_progress.resumeStart.episode, 5);
});

test('Next Episode saves an adjacent handoff before playback starts and survives older synced checkpoints', () => {
  const current = { ...tv, episode: 8 };
  const next = { ...tv, season: 2, episode: 1 };
  const prior = playback.mergePlaybackCheckpoint({}, current, {
    seconds: 1400, durationSeconds: 1800, watchedRanges: [[0, 1400]], eventName: 'timeupdate',
    updatedAt: '2026-12-04T11:00:00Z'
  });
  assert.equal(prior.episodes.s1e8.completed, false);

  const handoff = playback.recordEpisodeHandoff(prior, current, next, '2026-12-04T11:00:01Z');
  assert.deepEqual([handoff.season, handoff.episode, handoff.playbackSeconds], [2, 1, 0]);
  assert.equal(handoff.episodes.s1e8.completed, true);
  assert.equal(handoff.episodes.s2e1, undefined);

  const staleReplay = { ...prior, updated_at: '2026-12-04T11:00:03Z' };
  const merged = merge.mergeProgressMaps({ 1399: handoff }, { 1399: staleReplay })[1399];
  const resume = playback.selectEpisodeCheckpoint(merged);
  assert.deepEqual([resume.season, resume.episode], [2, 1]);
  const played = playback.mergePlaybackCheckpoint(merged, next, {
    seconds: 20.125, durationSeconds: 1700, watchedRanges: [[0, 20.125]], eventName: 'timeupdate'
  });
  assert.equal(playback.getSavedPlaybackSeconds(played, 'tv', 2, 1), 20.125);
});

test('an early Next Episode or a seek into the outro keeps the previous episode unfinished', () => {
  for (const [seconds, watchedRanges] of [[1100, [[0, 1100]]], [1770, [[0, 400], [1760, 1770]]]]) {
    const prior = playback.mergePlaybackCheckpoint({}, tv, {
      seconds, durationSeconds: 1800, watchedRanges, eventName: 'seeked'
    });
    assert.equal(playback.recordEpisodeHandoff(prior, tv, { ...tv, episode: 3 }), null);
    assert.equal(playback.selectEpisodeCheckpoint(prior).episode, 2);
  }
});

test('a trusted provider advancing at the outro persists the next episode before it reports any playback', async () => {
  const local = localHarness();
  const storage = await storageHarness(local, 'account-a');
  const progress = playback.mergePlaybackCheckpoint({}, tv, {
    durationSeconds: 1800, seconds: 1370, watchedRanges: [[0, 1370]], eventName: 'timeupdate'
  });
  await storage.saveWatchProgress({ [tv.id]: progress });
  const player = playerHarness(storage, tv);
  player.send({ type: 'cinesrc:nextepisode', season: 1, episode: 3, internalNavigation: true });
  assert.equal(player.context.playerState.episode, 3);
  const reloaded = await storageHarness(local, 'account-a');
  const checkpoint = reloaded.getWatchProgress()[tv.id];
  assert.equal(checkpoint.episodes.s1e2.completed, true);
  assert.equal(checkpoint.episodes.s1e3, undefined);
  assert.equal(playback.selectEpisodeCheckpoint(checkpoint).episode, 3);
});

test('Platinum controls accept confirmed state from the current CineSrc frame only', () => {
  const source = {};
  const parse = (data, overrides = {}) => adapters.parsePlatinumControlEvent({
    data, source, origin: 'https://cinesrc.st', ...overrides
  }, source);
  assert.deepEqual(parse({ type: 'cinesrc:response', command: 'getPaused', result: false }), { paused: false });
  assert.deepEqual(parse({ type: 'cinesrc:volumechange', volume: 0.42, muted: true }), { volume: 0.42, muted: true });
  assert.deepEqual(parse({ type: 'cinesrc:seeked', currentTime: 42, duration: 900 }), { position: 42, duration: 900, seeked: true });
  assert.equal(parse({ type: 'cinesrc:response', command: 'getVolume', result: 1.01 }), null);
  assert.equal(parse({ type: 'cinesrc:response', command: 'getCurrentTime', result: '42' }), null);
  assert.equal(parse({ type: 'cinesrc:play' }, { source: {} }), null);
  assert.equal(parse({ type: 'cinesrc:play' }, { origin: 'https://invalid.test' }), null);
});

test('Arsenal pauses by detaching the frame and resumes at the most recent scrub position', async () => {
  const h = playerHarness(await storageHarness(localHarness(), 'account-a'), movie, 'arsenal');
  const c = h.context;
  const signals = [];
  c.platinumControls = { observe: signal => { if (signal) signals.push(signal); } };
  c.detachIframeLoadListener = () => {};
  c.document.createElement = () => ({ contentWindow: {} });
  h.frame.replaceWith = replacement => { c.placeholder = replacement; };
  c.loadPlayerIframe = point => { c.restart = new URL(c.getPlayerSrc('arsenal', point)); };
  h.send(playerEvent(124));
  assert.equal(signals.at(-1).paused, false);
  c.sendSharedPlayerCommand('pause');
  assert.equal(c.playerFrame, c.placeholder);
  assert.equal(signals.at(-1).paused, true);
  h.send(playerEvent(130));
  c.sendSharedPlayerCommand('seek', [42]);
  assert.equal(signals.at(-1).position, 42);
  assert.equal(c.restart, undefined);
  c.sendSharedPlayerCommand('play');
  assert.equal(c.restart.searchParams.get('startAt'), '42');
  assert.equal(c.restart.searchParams.get('selectedLanguage'), 'eng');
  assert.equal(c.restart.searchParams.get('autoplay'), 'false');
});

test('Plasma forwards shared controls and reports progress to the dock', async () => {
  const h = playerHarness(await storageHarness(localHarness(), 'account-a'), tv, 'vsembed');
  const signals = [];
  h.context.platinumControls = { observe: signal => { if (signal) signals.push(signal); } };
  h.send(plasmaEvent(237, 'playing', tv));
  assert.equal(signals.at(-1).position, 237);
  for (const action of ['pause', 'play', 'seek']) h.context.sendSharedPlayerCommand(action, [72]);
  assert.deepEqual(h.commands.map(c => c.data.action), ['pause', 'play', 'seek72']);
  assert.ok(h.commands.every(c => c.origin === 'https://vsembed.ru'));
});

test('Platinum suppresses its controls even on foreign titles and dub routes', async () => {
  const h = playerHarness(await storageHarness(localHarness(), 'account-a'), { ...tv, id: '71446', foreignAudio: true });
  assert.equal(new URL(h.context.getPlayerSrc()).searchParams.get('controls'), 'false');
  h.context.playerState.englishDub = true;
  assert.equal(new URL(h.context.getPlayerSrc()).searchParams.get('controls'), 'false');
  h.context.playerState.englishDub = false;
  assert.equal(new URL(h.context.getPlayerSrc('arsenal')).searchParams.get('selectedLanguage'), 'eng');
});

test('Arsenal requests sound on initial web playback and next episodes', async () => {
  const h = playerHarness(await storageHarness(localHarness(), 'account-a'), tv, 'arsenal');
  for (const next of [false, true]) {
    h.context._autoplayNextEpisode = next;
    const { searchParams } = new URL(h.context.getPlayerSrc());
    assert.equal(searchParams.get('autoplay'), 'false');
    assert.equal(searchParams.has('autoPlay'), false);
  }
});

test('opening Money Heist starts on the configured provider even after using Arsenal', async () => {
  const { context: c } = playerHarness(await storageHarness(localHarness(), 'account-a'), tv, 'arsenal');
  Object.assign(c, {
    catalogPlayerNames: {}, lockScroll() {}, startFrameMonitoring() {}, initPlayerData() {},
    getProviderCandidates: () => ['platinum', 'arsenal', 'vsembed'],
    getSettings: () => ({ provider: 'platinum' }),
    fetchWithAuth: async () => ({ original_language: 'es' }),
    loadPlayerIframe: () => { c.loaded = new URL(c.getPlayerSrc()); }
  });
  c.playerOverlay.setAttribute = () => {};
  c.document.body.classList.add = () => {};
  runInNewContext([
    segment('function resetProviderSession(', 'function clearPlaybackWatchdog('),
    segment('export async function openPlayer(', 'function updatePlayerTitle(').replace('export ', '')
  ].join('\n'), c);
  await c.openPlayer(71446, 'tv', 1, 3);
  assert.equal(c._currentProviderKey, 'platinum');
  assert.equal(c.loaded.hostname, 'cinesrc.st');
  assert.equal(c.loaded.searchParams.get('e'), '3');
  assert.equal(c.loaded.searchParams.get('controls'), 'false');
});

test('Platinum chooses the server per episode and preserves the resume time and OpenCloud controls', async () => {
  const storage = await storageHarness(localHarness(), 'account-a');
  const moneyHeist = { ...tv, id: '71446', episode: 3 };
  const h = playerHarness(storage, moneyHeist);
  h.send({ type: 'cinesrc:timeupdate', currentTime: 126, duration: 3126 });
  const params = () => new URL(h.context.getPlayerSrc()).searchParams;
  assert.equal(params().get('t'), '126');
  assert.equal(params().get('prioritize'), 'true');
  assert.equal(params().get('lastserver'), 'thunder');
  assert.equal(params().get('controls'), 'false');
  for (const episode of [1, 2, 4]) {
    assert.equal(adapters.preferredPlatinumServer({ ...moneyHeist, episode }), 'nebula');
  }
  assert.equal(adapters.preferredPlatinumServer(tv), null);
  assert.equal(adapters.preferredPlatinumServer(movie), null);
  assert.equal(adapters.preferredPlatinumServer({ ...tv, platinumServer: 'bogus' }), null);
  assert.equal(adapters.preferredPlatinumServer({ ...moneyHeist, platinumServer: 'comet' }), 'comet');
  h.send({ type: 'cinesrc:nextepisode', season: 1, episode: 4, internalNavigation: true });
  assert.equal(h.context.switched.episode, 4);
});

test('only the current Platinum frame can report which server it used', () => {
  const event = { type: 'cinesrc:sourceused', sourceId: 'thunder' };
  assert.deepEqual(message('platinum', event), { kind: 'server', id: 'thunder' });
  assert.equal(message('platinum', event, tv, { source: {} }), null);
  assert.equal(message('platinum', event, tv, { origin: 'https://invalid.test' }), null);
  assert.equal(message('platinum', { ...event, sourceId: 'unknown?server' }), null);
});

for (const key of ['platinum', 'arsenal', 'vsembed']) {
  test(key + ' exposes intro and credits only in their windows without autoplay on a seek', async () => {
    const storage = await storageHarness(localHarness(), 'markers');
    const h = playerHarness(storage, tv, key);
    h.context.activeMarkers = { intro: { start: 21, end: 50 }, credits: 1650 };
    const move = seconds => h.context.updateNextEpisodePrompt({
      eventName: 'seeked', sample: { seconds, durationSeconds: 1800 }
    });
    move(20);
    assert.equal(h.context.skipIntro.hidden, true);
    move(21);
    assert.equal(h.context.skipIntro.hidden, false);
    move(50);
    assert.equal(h.context.skipIntro.hidden, true);
    move(1650);
    assert.equal(h.context._nextEpisodeTarget.episode, 3);
    assert.equal(h.callbacks.length, 0);
    move(1649);
    assert.equal(h.context._nextEpisodeTarget, null);
  });
}

test('only countdown launches restrict Endgame to Platinum and bypass the saved offset', async () => {
  const { context: c } = playerHarness(await storageHarness(localHarness(), 'event'), movie, 'arsenal');
  Object.assign(c, {
    ENDGAME: 299534, snapPosition: () => 0,
    catalogPlayerNames: {}, lockScroll() {}, startFrameMonitoring() {}, initPlayerData() {},
    getProviderCandidates: () => ['arsenal', 'platinum', 'febbox'],
    getSettings: () => ({ provider: 'arsenal' }),
    getCurrentProgress: () => ({ 299534: { playbackSeconds: 512, durationSeconds: 10896 } }),
    loadPlayerIframe: () => { c.loaded = new URL(c.getPlayerSrc()); }
  });
  c.playerOverlay.setAttribute = () => {};
  c.document.body.classList.add = () => {};
  runInNewContext([
    segment('function resetProviderSession(', 'function clearPlaybackWatchdog('),
    segment('export async function openPlayer(', 'function updatePlayerTitle(').replace('export ', '')
  ].join('\n'), c);
  const event = () => c.openPlayer(299534, 'movie', undefined, undefined, '', '', { snapEvent: true });
  await event();
  assert.deepEqual([...c._providerCandidates], ['platinum']);
  assert.equal(c.loaded.hostname, 'cinesrc.st');
  assert.equal(c.loaded.searchParams.get('lastserver'), 'nebula');
  assert.equal(c.loaded.searchParams.get('t'), '0');
  assert.equal(c.loaded.searchParams.get('autoplay'), 'false');
  c.snapPosition = () => 1831;
  await event();
  assert.equal(c.loaded.searchParams.get('t'), '1831');
  await c.openPlayer(299534, 'movie');
  assert.equal(c.loaded.hostname, 'vidlink.pro');
  assert.equal(c.loaded.searchParams.get('startAt'), '512');
  assert.equal(c.playerState.snapEvent, false);
  assert.equal(c.playerState.platinumServer, undefined);
});
