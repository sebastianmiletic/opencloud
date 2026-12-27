import { ENDGAME, snapPosition } from './seasonal.js';
import { createFebBox } from './febbox.js';
import { cuesAt, episodeMarkers } from './episode-cues.js';
import { titanDubUrl, dubSources } from './titan-dub.js';
/** Player Overlay & Episode Picker */
import { fireTV, fireRemoteAction, nativeFireTV } from './fire-tv.js';
import { resolveUpNextEpisode } from './series.js';
import { initPlayerSubtitles } from './player-subtitles.js';
import { playerState, setPlayerState, setWatchProgress } from './state.js';
import { getProviderCandidates, getProviderUrlFor, getSettings, PROVIDERS as standardProviders } from './config.js';
import { fetchWithAuth } from './api.js';
import { watchRegion } from './provider-browse.js';
import { BASE_URL, IMG_BASE } from './config.js';
import { showToast, lockScroll, unlockScroll } from './utils.js';
import { recordWatchSession } from './supabase.js';
import { measuredWatchSeconds } from './watch-stats.js';
import { getWatchProgress, saveWatchProgress, syncWatchProgressCheckpoint, addToUserHistory } from './storage.js';
import { invokeDesktop, isElectron, isTauri, openExternal } from './desktop.js';
import { connectionScoreForLatency, connectionScoreForPlayback, stallThresholdsForConnection } from './player-health.js';
import { getSavedPlaybackDuration, getSavedPlaybackSeconds, isPlausiblePlaybackSample, mergePlaybackCheckpoint, episodeProgressKey, isEpisodeComplete, mergeWatchedRanges, observedPlaybackRanges, formatPlaybackTime, playbackCompletionCue, recordEpisodeHandoff, selectEpisodeCheckpoint, isMovieComplete } from './playback-progress.js';
import { getNextProviderCandidate, isCurrentFrameGeneration, requiresDirectFrame } from './player-frame-lifecycle.js';
import { BROWSER_PLAYBACK, parseProviderEvent, withBrowserResume, cinesrcCommand, parsePlatinumControlEvent, plasmaCommand, preferredPlatinumServer, PLATINUM_SERVERS } from './provider-playback.js';
import { initPlatinumControls } from './platinum-controls.js';
import { bindPlayerChrome } from './player-chrome.js';

// Only offered inside a supported English episode, never as a global provider.
const PROVIDERS = { ...standardProviders, vidnest: {
  name: 'VidNest', requiresUnsandboxedFrame: true, description: 'English dub'
} };

/* DOM refs */
const playerOverlay = document.getElementById('playerOverlay');
let playerFrame = document.getElementById('playerFrame');
const playerFrameStatus = document.getElementById('playerFrameStatus');
const playerFrameStatusIcon = document.getElementById('playerFrameStatusIcon');
const playerFrameStatusTitle = document.getElementById('playerFrameStatusTitle');
const playerFrameStatusMessage = document.getElementById('playerFrameStatusMessage');
const playerFrameStatusActions = document.getElementById('playerFrameStatusActions');
const playerFrameRetryBtn = document.getElementById('playerFrameRetryBtn');
const playerFrameChooseBtn = document.getElementById('playerFrameChooseBtn');
const playerWhereToWatch = document.getElementById('playerWhereToWatch');
const playerTitleText = document.getElementById('playerTitleText');
const playerSeriesTitle = document.getElementById('playerSeriesTitle');
const playerEpisodeTitle = document.getElementById('playerEpisodeTitle');
const playerBackBtn = document.getElementById('playerBackBtn');
const playerNextBtn = document.getElementById('playerNextBtn');
const playerEpBtn = document.getElementById('playerEpBtn');
const playerFullscreenBtn = document.getElementById('playerFullscreenBtn');
const playerUpNext = document.getElementById('playerUpNext');
const playerUpNextTitle = document.getElementById('playerUpNextTitle');
const playerUpNextStatus = document.getElementById('playerUpNextStatus');
const playerUpNextPlay = document.getElementById('playerUpNextPlay');
const playerUpNextDismiss = document.getElementById('playerUpNextDismiss');
const playerProviderControl = document.getElementById('playerProviderControl');
const playerHealth = document.getElementById('playerHealth');
const playerHealthText = document.getElementById('playerHealthText');
const playerHealthScore = document.getElementById('playerHealthScore');
const playerProviderMenu = document.getElementById('playerProviderMenu');
const playerRetryBtn = document.getElementById('playerRetryBtn');
const epPopoverOverlay = document.getElementById('epPopoverOverlay');
const epPopoverList = document.getElementById('epPopoverList');
const epPopoverTitle = document.getElementById('epPopoverTitle');
const epPopoverBack = document.getElementById('epPopoverBack');
const epPopoverClose = document.getElementById('epPopoverClose');
const skipIntro = document.getElementById('playerSkipIntro');
let activeMarkers = null;
let febbox;
const epPopoverTabs = document.getElementById('epPopoverTabs');

/* Elapsed-time tracking */
let _healthTimer = null;
let _providerProbeInterval = null;
let _providerProbeTimeout = null;
let _providerProbeToken = 0;
let _providerProbeFailures = 0;
let _frameLoadStartedAt = 0;
let _frameNavigationLoaded = false;
let _frameReady = false;
let _lastFrameScore = 1;
let _currentProviderKey = null;
let _providerCandidates = [];
let _attemptedProviders = new Set();
let _providerSwitchToken = 0;
let _iframeErrorHandler = null;
let _metadataFailed = false;
let _isPlayerFullscreen = false;
let _metadataRequestId = 0;
let _playerFrameSessionToken = 0;
let _activePlaybackFrameId = null;
let _activePlaybackDuration = 0;
let _activePlaybackFrameSeenAt = 0;
let _lastPlaybackCheckpoint = null;
let _seriesResumeAnchor = null;
let _episodeExplicitlySelected = false;
let _lastCloudCheckpointAt = 0;
let _lastLocalCheckpointAt = 0;
let _resumeConfirmationKey = null;
let _checkpointResolvers = [];
let _sessionResumePoint = null;
let _playbackWatchdogTimer = null;
let _mediaStartupTimer = null;
let _mediaStarted = false;
let _mediaStartupObserved = false;
let _nextEpisodeTarget = null;
let _nextEpisodePhase = null;
let _dismissedNextEpisodeKey = null;
let _nextEpisodeTimer = null;
let _autoplayNextEpisode = false;
let _browserProgress = {};
let platinumControls;
let playerChrome;
let nativeToggleRequestedAt = null;
let _playbackBufferingSince = 0;
let _playbackRecoverySent = false;
let _playbackLastAdvancedAt = 0;
let _playbackLastSeconds = null;
let _playbackSignalsActive = false;
const _seasonCache = new Map();
const _preconnectedProviderOrigins = new Set();
const PLAYER_CONTROL_CHANNEL = '__opencloud_player_control_v1__';
const CLOUD_CHECKPOINT_INTERVAL_MS = 60000;
const LOCAL_CHECKPOINT_INTERVAL_MS = 1000;

function healthQuality(score) {
  return ['Unavailable', 'Poor', 'Fair', 'Good', 'Excellent'][Math.max(1, Math.min(5, score)) - 1];
}

function adjustScoreForConnection(score) {
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (!navigator.onLine) return 1;
  if (!connection) return score;
  if (connection.saveData) score = Math.min(score, 3);
  if (connection.effectiveType === 'slow-2g') return 1;
  if (connection.effectiveType === '2g') score = Math.min(score, 2);
  if (connection.effectiveType === '3g') score = Math.min(score, 3);
  if (Number(connection.rtt) > 1200 || (Number(connection.downlink) > 0 && Number(connection.downlink) < 1)) return Math.min(score, 2);
  if (Number(connection.rtt) > 600 || (Number(connection.downlink) > 0 && Number(connection.downlink) < 3)) return Math.min(score, 3);
  return score;
}

function setPlayerHealth(state, text, retry = false, score = 1, latencyMs = null) {
  const normalizedScore = Math.max(1, Math.min(5, Number(score) || 1));
  if (playerHealth) {
    playerHealth.className = `player-health is-${state} score-${normalizedScore}`;
    const latency = Number.isFinite(Number(latencyMs)) ? `, ${Math.round(Number(latencyMs))} milliseconds` : '';
    playerHealth.setAttribute('aria-label', `${providerName(_currentProviderKey)} connection ${normalizedScore} out of 5, ${healthQuality(normalizedScore)}${latency}. Change provider`);
    playerHealth.title = `Change provider. Current source: ${providerName(_currentProviderKey)}`;
  }
  if (playerHealthScore) playerHealthScore.textContent = `${normalizedScore}/5`;
  if (playerHealthText) playerHealthText.textContent = text;
  playerRetryBtn?.classList.toggle('hidden', !retry);
  window.dispatchEvent(new CustomEvent('opencloud:provider-health', {
    detail: { provider: _currentProviderKey, state, score: normalizedScore, text, latencyMs }
  }));
}

function clearHealthTimer() {
  if (_healthTimer) clearTimeout(_healthTimer);
  _healthTimer = null;
}

function showPlayerFrameLoading(providerKey = _currentProviderKey) {
  if (!playerFrameStatus) return;
  playerFrameStatus.hidden = false;
  playerFrameStatus.classList.remove('is-failed');
  if (playerFrameStatusIcon) playerFrameStatusIcon.className = 'fas fa-circle-notch fa-spin player-frame-status-icon';
  if (playerFrameStatusTitle) playerFrameStatusTitle.textContent = `Connecting to ${providerName(providerKey)}`;
  if (playerFrameStatusMessage) playerFrameStatusMessage.textContent = playerState.englishDub
    ? 'If this episode is unavailable, try another English dub source from the player menu.'
    : 'Your saved position will be restored when the player is ready.';
  playerFrameStatusActions?.classList.add('hidden');
}

function showPlayerFrameReady() {
  if (playerFrameStatus) playerFrameStatus.hidden = true;
  playerFrame?.classList.add('is-ready');
}

function showPlayerFrameFailure(reason = 'This source did not respond.') {
  if (!playerFrameStatus) return;
  playerFrame?.classList.remove('is-ready');
  playerFrameStatus.hidden = false;
  playerFrameStatus.classList.add('is-failed');
  if (playerFrameStatusIcon) playerFrameStatusIcon.className = 'fas fa-triangle-exclamation player-frame-status-icon';
  if (playerFrameStatusTitle) playerFrameStatusTitle.textContent = `${providerName(_currentProviderKey)} could not start`;
  if (playerFrameStatusMessage) playerFrameStatusMessage.textContent = reason;
  playerFrameStatusActions?.classList.remove('hidden');
  if (playerWhereToWatch) {
    const { id, type } = playerState;
    const validTitle = Number.isSafeInteger(Number(id)) && Number(id) > 0 && ['movie', 'tv'].includes(type);
    playerWhereToWatch.hidden = !validTitle;
    if (validTitle) {
      const page = new URL(`https://www.themoviedb.org/${type}/${Number(id)}/watch`);
      page.searchParams.set('locale', watchRegion());
      playerWhereToWatch.href = page.href;
    } else {
      playerWhereToWatch.removeAttribute('href');
    }
  }
}

function confirmPlayerFrameReady(providerKey = _currentProviderKey, sessionToken = _playerFrameSessionToken) {
  // A provider's DOMContentLoaded/bridge message can precede iframe load.
  // Waiting for load here loses the one-shot readiness signal, and some ad
  // subresources never finish loading at all. Current-frame evidence suffices.
  if (sessionToken !== _playerFrameSessionToken
    || providerKey !== _currentProviderKey
    || playerOverlay?.classList.contains('hidden')) return false;
  if (_frameReady) return true;
  _frameReady = true;
  clearHealthTimer();
  showPlayerFrameReady();
  const latency = Math.max(0, performance.now() - _frameLoadStartedAt);
  const score = adjustScoreForConnection(connectionScoreForLatency(latency));
  _lastFrameScore = score;
  _providerProbeFailures = 0;
  if (!_playbackSignalsActive && !_playbackBufferingSince) {
    setPlayerHealth(score <= 2 ? 'slow' : 'ready', `${providerName(providerKey)} · ${healthQuality(score)}`, false, score, latency);
  }
  startProviderHealthProbes();
  scheduleResumeAttempts();
  if (!_mediaStarted && isTauri()) {
    _mediaStartupTimer = setTimeout(() => {
      _mediaStartupTimer = null;
      if (sessionToken !== _playerFrameSessionToken || _mediaStarted
        || playerOverlay?.classList.contains('hidden')) return;
      // Keep server selection and Play clickable. A loaded HTML page is not
      // proof that the media CDN delivered a stream; do not hide or reload it.
      setPlayerHealth('slow', `${providerName(providerKey)} · Video not started. Try Play or another server`, true, 1);
    }, 45000);
  }
  return true;
}

function providerName(key) {
  return PROVIDERS[key]?.name || 'source';
}

function isProviderMenuOpen() {
  return Boolean(playerProviderMenu && !playerProviderMenu.classList.contains('hidden'));
}

function renderProviderMenu() {
  if (!playerProviderMenu) return;
  playerProviderMenu.replaceChildren();

  const heading = document.createElement('div');
  heading.className = 'player-provider-menu-heading';
  const headingText = document.createElement('span');
  headingText.textContent = playerState.snapEvent ? 'Midnight countdown' : 'Choose player';
  const headingHint = document.createElement('small');
  headingHint.textContent = playerState.snapEvent ? 'Platinum only' : playerState.englishDub ? 'Choose a dub source' : 'Your position is saved';
  heading.append(headingText, headingHint);
  playerProviderMenu.appendChild(heading);

  _providerCandidates.forEach((key) => {
    const provider = PROVIDERS[key];
    if (!provider) return;
    const selected = key === _currentProviderKey;
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'player-provider-option';
    option.dataset.provider = key;
    option.setAttribute('role', 'menuitemradio');
    option.setAttribute('aria-checked', String(selected));
    const subtitle = key === 'febbox' ? (febbox?.connected() ? 'Browse your files' : 'Set up your library') : playerState.englishDub && titanDubUrl(playerState, key)
      ? 'English dub' : selected ? 'Playing now' : 'Switch player';
    option.setAttribute('aria-label', `${provider.name}${selected ? ', current provider' : ''}. ${subtitle}`);

    const check = document.createElement('span');
    check.className = 'player-provider-option-check';
    check.setAttribute('aria-hidden', 'true');
    check.innerHTML = selected ? '<i class="fas fa-check"></i>' : '<i class="far fa-circle"></i>';

    const copy = document.createElement('span');
    copy.className = 'player-provider-option-copy';
    const name = document.createElement('span');
    name.className = 'player-provider-option-name';
    name.textContent = provider.name;
    const meta = document.createElement('span');
    meta.className = 'player-provider-option-meta';
    meta.textContent = subtitle;
    copy.append(name, meta);
    option.append(check, copy);

    const providerLabels = key === getSettings().provider ? ['Default'] : [];
    if (providerLabels.length) {
      const rank = document.createElement('span');
      rank.className = 'player-provider-option-rank';
      rank.textContent = providerLabels.join(' · ');
      option.appendChild(rank);
    } else {
      option.appendChild(document.createElement('span'));
    }
    playerProviderMenu.appendChild(option);
  });

  if (_currentProviderKey === 'platinum') {
    const servers = document.createElement('div');
    servers.className = 'player-provider-menu-heading';
    servers.textContent = 'Platinum audio servers';
    playerProviderMenu.appendChild(servers);
    const grid = document.createElement('div');
    grid.className = 'player-server-grid';
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', servers.textContent);
    playerProviderMenu.appendChild(grid);
    const preferred = playerFrame.dataset.server || preferredPlatinumServer(playerState);
    for (const server of PLATINUM_SERVERS) {
      const option = document.createElement('button');
      option.className = 'player-provider-option';
      option.type = 'button';
      option.dataset.provider = 'platinum';
      option.dataset.server = server;
      option.setAttribute('role', 'menuitemradio');
      option.setAttribute('aria-checked', String(preferred === server));
      const icon = document.createElement('i');
      icon.className = preferred === server ? 'fas fa-check' : 'server-dot';
      icon.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.textContent = server[0].toUpperCase() + server.slice(1);
      option.append(icon, name);
      grid.appendChild(option);
    }
  }
}

function closeProviderMenu(restoreFocus = false) {
  if (!playerProviderMenu || !playerHealth) return;
  playerProviderMenu.classList.add('hidden');
  playerHealth.setAttribute('aria-expanded', 'false');
  if (restoreFocus) playerHealth.focus();
}

function openProviderMenu(focusTarget = null) {
  if (!playerProviderMenu || !playerHealth || !playerState.id) return;
  renderProviderMenu();
  playerProviderMenu.classList.remove('hidden');
  playerHealth.setAttribute('aria-expanded', 'true');
  if (!focusTarget) return;
  requestAnimationFrame(() => {
    const options = [...playerProviderMenu.querySelectorAll('.player-provider-option')];
    const selectedIndex = Math.max(0, options.findIndex(option => option.dataset.provider === _currentProviderKey));
    const index = focusTarget === 'last' ? options.length - 1 : selectedIndex;
    options[Math.max(0, index)]?.focus();
  });
}

function toggleProviderMenu() {
  if (isProviderMenuOpen()) closeProviderMenu();
  else openProviderMenu(fireTV ? 'selected' : null);
}

function handleProviderMenuKeydown(event) {
  if (!playerProviderMenu) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeProviderMenu(true);
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const options = [...playerProviderMenu.querySelectorAll('.player-provider-option')];
  if (!options.length) return;
  event.preventDefault();
  event.stopPropagation();
  const currentIndex = Math.max(0, options.indexOf(event.target.closest('.player-provider-option')));
  let nextIndex = currentIndex;
  if (['ArrowDown', 'ArrowRight'].includes(event.key)) nextIndex = (currentIndex + 1) % options.length;
  if (['ArrowUp', 'ArrowLeft'].includes(event.key)) nextIndex = (currentIndex - 1 + options.length) % options.length;
  if (event.key === 'Home') nextIndex = 0;
  if (event.key === 'End') nextIndex = options.length - 1;
  options[nextIndex].focus();
}

async function switchPlayerProvider(providerKey, server) {
  if (playerState.snapEvent && providerKey !== 'platinum') return false;
  if (server && (providerKey !== 'platinum' || !PLATINUM_SERVERS.includes(server))) return false;
  if (!PROVIDERS[providerKey] || !_providerCandidates.includes(providerKey)) return false;
  if (providerKey === _currentProviderKey && !server) {
    closeProviderMenu(true);
    if (providerKey === 'febbox') febbox.browse();
    return true;
  }

  const switchToken = ++_providerSwitchToken;
  const contextKey = playbackContextKey();
  const previousProvider = _currentProviderKey;
  closeProviderMenu();
  setPlayerHealth('switching', `Saving position for ${providerName(providerKey)}…`, false, 2);
  await requestFreshPlaybackCheckpoint(145).catch(() => false);
  flushPlaybackCheckpoint();

  if (switchToken !== _providerSwitchToken
    || contextKey !== playbackContextKey()
    || previousProvider !== _currentProviderKey
    || playerOverlay?.classList.contains('hidden')) return false;

  if (playerState.englishDub && !titanDubUrl(playerState, providerKey)) {
    setPlayerState({ ...playerState, englishDub: false });
    _providerCandidates = getProviderCandidates(playerState.type);
  }
  if (server) setPlayerState({ ...playerState, platinumServer: server });
  recordCurrentSession();
  _currentProviderKey = providerKey;
  _providerProbeFailures = 0;
  const resumeSeconds = getCurrentResumePoint().seconds;
  loadPlayerIframe();
  if (server) return true;
  showToast(
    resumeSeconds > 0
      ? `Switched to ${providerName(providerKey)}. Resuming at ${formatPlaybackTime(resumeSeconds)}.`
      : `Switched to ${providerName(providerKey)}.`,
    'info'
  );
  return true;
}

function resetProviderSession(type) {
  closeProviderMenu();
  _providerCandidates = playerState.snapEvent ? ['platinum'] : getProviderCandidates(type);
  _currentProviderKey = _providerCandidates[0] || getSettings().provider;
  _attemptedProviders = new Set();
  _providerProbeFailures = 0;
  _lastFrameScore = 1;
}

function clearPlaybackWatchdog() {
  if (_playbackWatchdogTimer) clearTimeout(_playbackWatchdogTimer);
  _playbackWatchdogTimer = null;
}

function clearNextEpisodePrompt() {
  if (_nextEpisodeTimer) clearTimeout(_nextEpisodeTimer);
  _nextEpisodeTimer = null;
  _nextEpisodeTarget = null;
  _nextEpisodePhase = null;
  playerUpNext?.classList.add('hidden');
}

function refreshEpisodeMarkers() {
  activeMarkers = null;
  skipIntro.hidden = true;
  const context = currentPlaybackContext();
  const key = playbackContextKey();
  const generation = _playerFrameSessionToken;
  if (context?.type !== 'tv' || (_currentProviderKey !== 'febbox' && !BROWSER_PLAYBACK[_currentProviderKey])) return;
  void episodeMarkers(context, BASE_URL === '/api/tmdb').then(markers => {
    if (!markers || key !== playbackContextKey() || generation !== _playerFrameSessionToken) return;
    activeMarkers = markers;
    if (_lastPlaybackCheckpoint?.contextKey === key) updateNextEpisodePrompt(_lastPlaybackCheckpoint.detail);
  });
}

function resetPlaybackMonitoring() {
  clearPlaybackWatchdog();
  clearNextEpisodePrompt();
  if (_mediaStartupTimer) clearTimeout(_mediaStartupTimer);
  _mediaStartupTimer = null;
  _mediaStarted = false;
  _mediaStartupObserved = false;
  _browserProgress = {};
  nativeToggleRequestedAt = null;
  _playbackBufferingSince = 0;
  _playbackRecoverySent = false;
  _playbackLastAdvancedAt = 0;
  _playbackLastSeconds = null;
  _playbackSignalsActive = false;
}

function sendPlaybackRecovery() {
  const sessionKey = playbackContextKey();
  if (!playerFrame?.contentWindow || !sessionKey) return;
  playerFrame.contentWindow.postMessage({
    channel: PLAYER_CONTROL_CHANNEL,
    type: 'recover',
    sessionKey
  }, '*');
}

function finishPlaybackStall(sample = null) {
  const wasBuffering = _playbackBufferingSince > 0;
  clearPlaybackWatchdog();
  _playbackBufferingSince = 0;
  _playbackRecoverySent = false;
  if (!sample) return;
  const score = adjustScoreForConnection(connectionScoreForPlayback(
    sample.bufferedAheadSeconds,
    sample.readyState,
    false,
    sample.mediaErrorCode
  ));
  _lastFrameScore = score;
  setPlayerHealth(score <= 2 ? 'slow' : 'ready', `${providerName(_currentProviderKey)} · ${healthQuality(score)}`, false, score);
  if (wasBuffering) console.info('[player health] playback recovered');
}

function evaluatePlaybackStall(providerKey, sessionKey) {
  _playbackWatchdogTimer = null;
  if (!_playbackBufferingSince
    || providerKey !== _currentProviderKey
    || sessionKey !== playbackContextKey()
    || playerOverlay?.classList.contains('hidden')) return;

  const thresholds = stallThresholdsForConnection(
    navigator.connection || navigator.mozConnection || navigator.webkitConnection
  );
  const elapsed = Date.now() - _playbackBufferingSince;
  if (!_playbackRecoverySent && elapsed >= thresholds.recoverAfterMs) {
    _playbackRecoverySent = true;
    sendPlaybackRecovery();
    setPlayerHealth('buffering', `${providerName(providerKey)} · Recovering playback…`, false, 1);
  }

  if (elapsed >= thresholds.failoverAfterMs) {
    const reason = `${providerName(providerKey)} kept buffering`;
    clearPlaybackWatchdog();
    if (getSettings().autoProviderFailover === true) {
      requestFreshPlaybackCheckpoint(180).catch(() => false).finally(() => {
        if (_playbackBufferingSince
          && providerKey === _currentProviderKey
          && sessionKey === playbackContextKey()) {
          _playbackBufferingSince = 0;
          tryNextProvider(reason);
        }
      });
    } else {
      _playbackBufferingSince = 0;
      setPlayerHealth('slow', `${providerName(providerKey)} · Playback stalled`, true, 1);
    }
    return;
  }

  _playbackWatchdogTimer = setTimeout(
    () => evaluatePlaybackStall(providerKey, sessionKey),
    Math.min(1000, Math.max(250, thresholds.failoverAfterMs - elapsed))
  );
}

function beginPlaybackStall(sample, eventName) {
  if (sample.paused || sample.ended) return;
  const now = Date.now();
  if (!_playbackBufferingSince) {
    const thresholds = stallThresholdsForConnection(
      navigator.connection || navigator.mozConnection || navigator.webkitConnection
    );
    _playbackBufferingSince = Number(sample.mediaErrorCode) > 0
      ? now - thresholds.failoverAfterMs + 2500
      : now;
    _playbackRecoverySent = false;
  }
  const label = Number(sample.mediaErrorCode) > 0 || eventName === 'error'
    ? 'Playback error'
    : 'Buffering';
  setPlayerHealth('buffering', `${providerName(_currentProviderKey)} · ${label}…`, false, 1);
  if (!_playbackWatchdogTimer) {
    _playbackWatchdogTimer = setTimeout(
      () => evaluatePlaybackStall(_currentProviderKey, playbackContextKey()),
      500
    );
  }
}

function updatePlaybackHealth(detail) {
  const sample = detail.sample || {};
  const eventName = String(detail.eventName || '');
  const now = Date.now();
  const seconds = Number(sample.seconds);
  const previousSeconds = _playbackLastSeconds;
  const advanced = Number.isFinite(previousSeconds)
    && Number.isFinite(seconds)
    && (seconds > previousSeconds + 0.2 || seconds < previousSeconds - 1);

  _playbackSignalsActive = true;
  if (Number.isFinite(seconds)) _playbackLastSeconds = seconds;

  if (sample.paused || sample.ended || eventName === 'pause' || eventName === 'ended') {
    clearPlaybackWatchdog();
    _playbackBufferingSince = 0;
    _playbackRecoverySent = false;
    return;
  }

  if (advanced || eventName === 'playing' || eventName === 'seeked') {
    _playbackLastAdvancedAt = now;
    finishPlaybackStall(sample);
    return;
  }

  const explicitStall = ['waiting', 'stalled', 'error', 'abort'].includes(eventName)
    || Number(sample.mediaErrorCode) > 0;
  const stoppedAdvancing = _playbackLastAdvancedAt > 0
    && now - _playbackLastAdvancedAt >= 3500
    && ['progress-sample', 'recovery-attempt'].includes(eventName);
  if (explicitStall || stoppedAdvancing) beginPlaybackStall(sample, eventName);
}

function tryNextProvider(reason = 'The source did not respond') {
  clearHealthTimer();
  closeProviderMenu();
  const nextKey = playerState.englishDub
    ? _providerCandidates.find(key => titanDubUrl(playerState, key) && !_attemptedProviders.has(key))
    : getNextProviderCandidate(_providerCandidates.filter(key => key !== 'febbox'), _attemptedProviders);
  if (!nextKey && playerState.englishDub) {
    setPlayerHealth('failed', 'English dub did not load', true, 1);
    showPlayerFrameFailure('The English dub did not load. Retry or choose another source for standard playback.');
    return false;
  }
  if (!nextKey) {
    setPlayerHealth('failed', 'No source responded', true, 1);
    showPlayerFrameFailure('No playback source responded. Try this source again or choose another one.');
    showToast('No video source responded. Retry or choose another source.', 'error');
    return false;
  }
  _currentProviderKey = nextKey;
  _providerProbeFailures = 0;
  setPlayerHealth('switching', `Switching to ${providerName(nextKey)}…`, false, 2);
  showToast(`${reason}. Trying ${providerName(nextKey)}…`, 'info');
  loadPlayerIframe();
  return true;
}

function handleProviderFailure(reason, providerKey = _currentProviderKey, sessionToken = _playerFrameSessionToken) {
  if (sessionToken !== _playerFrameSessionToken
    || providerKey !== _currentProviderKey
    || playerOverlay?.classList.contains('hidden')) return;
  clearHealthTimer();
  if (getSettings().autoProviderFailover === true) {
    tryNextProvider(reason);
    return;
  }
  setPlayerHealth('failed', `${providerName(providerKey)} · Unavailable`, true, 1);
  showPlayerFrameFailure(`${reason}. Try again or choose another source.`);
}

function stopProviderHealthProbes() {
  _providerProbeToken += 1;
  if (_providerProbeTimeout) clearTimeout(_providerProbeTimeout);
  if (_providerProbeInterval) clearInterval(_providerProbeInterval);
  _providerProbeTimeout = null;
  _providerProbeInterval = null;
}

async function probeCurrentProvider() {
  // Once real media telemetry is flowing, it is both more accurate and less
  // wasteful than a second native HTTP request to the provider landing page.
  if (_playbackSignalsActive || _mediaStartupObserved) return;
  const providerKey = _currentProviderKey;
  if (!providerKey || !playerState.id || playerOverlay?.classList.contains('hidden')) return;
  const probeToken = _providerProbeToken;
  if (!navigator.onLine) {
    setPlayerHealth('failed', `${providerName(providerKey)} · Offline`, true, 1);
    return;
  }
  if (!isTauri()) return;

  try {
    const result = await invokeDesktop('probe_provider', { url: getPlayerSrc() });
    if (probeToken !== _providerProbeToken || providerKey !== _currentProviderKey) return;
    const measuredScore = connectionScoreForLatency(result?.latencyMs, result?.status, result?.reachable);
    const statusRejectedProbe = Number(result?.status) >= 400 && Number(result?.status) < 500 && result?.reachable;
    const score = adjustScoreForConnection(statusRejectedProbe ? _lastFrameScore : measuredScore);
    const playbackRecentlyAdvanced = _playbackSignalsActive
      && Date.now() - _playbackLastAdvancedAt < 8000;
    if (playbackRecentlyAdvanced) {
      _providerProbeFailures = 0;
      return;
    }
    if (score === 1) _providerProbeFailures += 1;
    else _providerProbeFailures = 0;

    if (_providerProbeFailures >= 2 && getSettings().autoProviderFailover === true) {
      tryNextProvider(`${providerName(providerKey)} stopped responding`);
      return;
    }

    if (_playbackBufferingSince) return;
    const state = score <= 2 ? 'slow' : 'ready';
    setPlayerHealth(state, `${providerName(providerKey)} · ${healthQuality(score)}`, score <= 1, score, result?.latencyMs);
  } catch (error) {
    if (probeToken !== _providerProbeToken || providerKey !== _currentProviderKey) return;
    console.warn('[provider probe]', error);
    if (_playbackSignalsActive && Date.now() - _playbackLastAdvancedAt < 8000) return;
    _providerProbeFailures += 1;
    if (_providerProbeFailures >= 2 && getSettings().autoProviderFailover === true) {
      tryNextProvider(`${providerName(providerKey)} stopped responding`);
    } else {
      setPlayerHealth('slow', `${providerName(providerKey)} · Check connection`, true, 1);
    }
  }
}

function startProviderHealthProbes() {
  stopProviderHealthProbes();
  _providerProbeTimeout = setTimeout(probeCurrentProvider, 2500);
  _providerProbeInterval = setInterval(probeCurrentProvider, 30000);
}

/* Active watch tracking */
let _sessionStart = 0;
let _sessionSeconds = 0;

function getCurrentProgress() {
  return getWatchProgress();
}

function setCurrentProgress(data) {
  try {
    saveWatchProgress(data); // fire-and-forget: async but non-blocking
    setWatchProgress(data);
  } catch (e) { console.error('[setCurrentProgress] failed', e); }
}

function currentPlaybackContext() {
  if (!playerState.id || !playerState.type) return null;
  return {
    id: String(playerState.id),
    type: playerState.type,
    season: playerState.type === 'tv' ? Number(playerState.season) || 1 : null,
    episode: playerState.type === 'tv' ? Number(playerState.episode) || 1 : null
  };
}

function playbackContextKey(context = currentPlaybackContext()) {
  if (!context) return '';
  return context.type === 'tv'
    ? `tv:${context.id}:s${context.season}:e${context.episode}`
    : `movie:${context.id}`;
}

function getCurrentResumePoint() {
  if (playerState.snapEvent) return { seconds: snapPosition(new Date()), durationSeconds: 0 };
  const context = currentPlaybackContext();
  if (!context) return { seconds: 0, durationSeconds: 0 };
  const progressItem = getCurrentProgress()[context.id];
  return {
    seconds: getSavedPlaybackSeconds(progressItem, context.type, context.season, context.episode),
    durationSeconds: getSavedPlaybackDuration(progressItem, context.type, context.season, context.episode)
  };
}

function requestProviderPlayback() {
  const sessionKey = playbackContextKey();
  if (!playerFrame?.contentWindow || !sessionKey) return;
  playerFrame.contentWindow.postMessage({ channel: PLAYER_CONTROL_CHANNEL, type: 'play', sessionKey }, '*');
}

function sendResumeToProviderFrames() {
  const sessionKey = playbackContextKey();
  if (!playerFrame?.contentWindow || !sessionKey) return;
  const resumePoint = _sessionResumePoint?.contextKey === sessionKey && _sessionResumePoint.active
    ? _sessionResumePoint
    : { seconds: 0, durationSeconds: 0 };
  playerFrame.contentWindow.postMessage({
    channel: PLAYER_CONTROL_CHANNEL,
    type: 'resume',
    preferEnglish: true,
    seconds: resumePoint.seconds,
    durationSeconds: resumePoint.durationSeconds,
    sessionKey
  }, '*');
}

function requestFreshPlaybackCheckpoint(timeoutMs = 120) {
  const sessionKey = playbackContextKey();
  if (!playerFrame?.contentWindow || !sessionKey) return Promise.resolve(false);
  return new Promise(resolve => {
    const finish = (saved) => {
      _checkpointResolvers = _checkpointResolvers.filter(candidate => candidate !== finish);
      resolve(saved);
    };
    _checkpointResolvers.push(finish);
    if (!isTauri() && _currentProviderKey === 'platinum') {
      playerFrame.contentWindow.postMessage(cinesrcCommand('getCurrentTime'), 'https://cinesrc.st');
    }
    playerFrame.contentWindow.postMessage({
      channel: PLAYER_CONTROL_CHANNEL,
      type: 'checkpoint',
      sessionKey
    }, '*');
    setTimeout(() => finish(false), timeoutMs);
  });
}

function scheduleResumeAttempts() {
  const sessionToken = _playerFrameSessionToken;
  [0, 300, 1000, 3000].forEach(delay => {
    setTimeout(() => {
      if (sessionToken === _playerFrameSessionToken && !playerOverlay?.classList.contains('hidden')) {
        sendResumeToProviderFrames();
        if (_autoplayNextEpisode) requestProviderPlayback();
      }
    }, delay);
  });
}

function isActivePlaybackSample(detail) {
  if (detail?.sessionKey !== playbackContextKey()) return false;
  if (!isPlausiblePlaybackSample(detail?.sample)) return false;
  if (_sessionResumePoint?.active && _sessionResumePoint.contextKey === detail.sessionKey) {
    const target = _sessionResumePoint.seconds;
    if (target > Number(detail.sample.durationSeconds) + 2) _sessionResumePoint.active = false;
    else if (Number(detail.sample.seconds) < target - Math.min(2, target * 0.08)) return false;
  }
  const now = Date.now();
  const frameId = String(detail.frameId || 'provider-frame');
  const duration = Number(detail.sample.durationSeconds);
  const previous = _lastPlaybackCheckpoint?.detail;
  if (previous?.sessionKey === detail.sessionKey && previous.frameId === detail.frameId &&
      previous.sample.mediaId && detail.sample.mediaId && previous.sample.mediaId !== detail.sample.mediaId &&
      Number(previous.sample.seconds) > 30 && Number(detail.sample.seconds) < Number(previous.sample.seconds) - 2) {
    return false;
  }
  const context = currentPlaybackContext();
  const progressItem = context ? getCurrentProgress()[context.id] : null;
  const expectedDuration = context
    ? getSavedPlaybackDuration(progressItem, context.type, context.season, context.episode)
    : 0;
  if (isTauri() && expectedDuration >= 180) {
    const allowedDifference = Math.max(30, expectedDuration * 0.08);
    if (Math.abs(duration - expectedDuration) > allowedDifference) return false;
  }
  if (!_activePlaybackFrameId || _activePlaybackFrameId === frameId) {
    _activePlaybackFrameId = frameId;
  } else {
    const activeFrameStale = now - _activePlaybackFrameSeenAt > 8000;
    const clearlyLongerContent = duration > _activePlaybackDuration + 60;
    if (!activeFrameStale && !clearlyLongerContent) return false;
    _activePlaybackFrameId = frameId;
  }
  _activePlaybackDuration = duration;
  _activePlaybackFrameSeenAt = now;
  return true;
}

function persistPlaybackSample(detail, forceCloud = false, forceLocal = forceCloud) {
  if (detail.eventName === 'seeking' || !isActivePlaybackSample(detail)) return false;
  const context = currentPlaybackContext();
  if (!context) return false;
  const now = Date.now();
  const contextKey = playbackContextKey(context);
  const previous = _lastPlaybackCheckpoint?.contextKey === contextKey ? _lastPlaybackCheckpoint : null;
  const observation = { ...detail, observedAt: detail.observedAt ?? now };
  if (previous?.detail.frameId === detail.frameId &&
      previous.detail.sample.mediaId === detail.sample.mediaId && detail.sample.creditsStartSeconds == null) {
    observation.sample = { ...detail.sample, creditsStartSeconds: previous.detail.sample.creditsStartSeconds };
  }
  trackWatchTime(previous?.interrupted ? null : previous?.detail, observation);
  const watchedRanges = mergeWatchedRanges(previous?.watchedRanges || [],
    observedPlaybackRanges(previous?.interrupted ? null : previous?.detail, observation));
  _lastPlaybackCheckpoint = { contextKey, detail: observation, watchedRanges };
  if (_sessionResumePoint?.contextKey === _lastPlaybackCheckpoint.contextKey
    && Number(detail.sample.seconds) >= _sessionResumePoint.seconds - Math.min(2, _sessionResumePoint.seconds * 0.08)) {
    _sessionResumePoint.active = false;
  }
  const checkpointResolvers = _checkpointResolvers.splice(0);
  checkpointResolvers.forEach(resolve => resolve(true));

  // Preloading at zero for midnight must not erase an ordinary resume point.
  if (playerState.snapEvent && !_mediaStarted && detail.eventName !== 'playing') return true;
  const saved = getCurrentProgress()[context.id];
  const entry = context.type === 'tv' ? saved?.episodes?.[episodeProgressKey(context.season, context.episode)]
    : saved?.episodes?.movie;
  const alreadyComplete = context.type === 'tv' ? isEpisodeComplete(entry) : isMovieComplete(entry);
  const completion = !alreadyComplete && playbackCompletionCue(observation,
    mergeWatchedRanges(entry?.watchedRanges || [], watchedRanges), context.type);
  const shouldPersistLocal = completion || forceLocal || now - _lastLocalCheckpointAt >= LOCAL_CHECKPOINT_INTERVAL_MS;
  if (!shouldPersistLocal) return true;
  _lastLocalCheckpointAt = now;
  const progress = { ...getCurrentProgress() };
  const merged = mergePlaybackCheckpoint(progress[context.id], context, {
    seconds: detail.sample.seconds,
    durationSeconds: detail.sample.durationSeconds,
    watchedRanges,
    eventName: detail.eventName,
    creditsStartSeconds: observation.sample.creditsStartSeconds,
    explicitEpisode: _episodeExplicitlySelected,
    resumeAnchor: _seriesResumeAnchor,
    updatedAt: new Date(observation.observedAt).toISOString()
  });
  progress[context.id] = merged;
  setCurrentProgress(progress);

  const selectionChanged = context.type === 'tv' && _episodeExplicitlySelected &&
    merged.episodes?.[episodeProgressKey(context.season, context.episode)]?.chosenAt && !entry?.chosenAt;
  const shouldSyncCloud = completion || selectionChanged || forceCloud || now - _lastCloudCheckpointAt >= CLOUD_CHECKPOINT_INTERVAL_MS;
  if (shouldSyncCloud) {
    _lastCloudCheckpointAt = now;
    syncWatchProgressCheckpoint(context.id, merged)
      .catch(error => console.warn('[playback checkpoint sync]', error));
  }
  return true;
}

function flushPlaybackCheckpoint() {
  const contextKey = playbackContextKey();
  if (!_lastPlaybackCheckpoint || _lastPlaybackCheckpoint.contextKey !== contextKey) return false;
  return persistPlaybackSample(_lastPlaybackCheckpoint.detail, true);
}

function handleBrowserProviderMessage(event) {
  // Tauri's injected bridge remains authoritative there: do not double-save.
  if (!playerFrame || playerOverlay?.classList.contains('hidden')) return;
  if (nativeFireTV && _currentProviderKey === 'platinum' &&
      event.origin === 'https://cinesrc.st' && event.source === playerFrame.contentWindow &&
      event.data?.type === 'cinesrc:response' && event.data.command === 'getPaused' &&
      typeof event.data.result === 'boolean') {
    if (nativeToggleRequestedAt !== null && performance.now() - nativeToggleRequestedAt < 1000) {
      sendPlatinumCommand(event.data.result ? 'play' : 'pause');
    }
    nativeToggleRequestedAt = null;
    return;
  }
  const controlSignal = _currentProviderKey === 'platinum' && !nativeFireTV && !playerOverlay.classList.contains('closing')
    ? parsePlatinumControlEvent(event, playerFrame.contentWindow) : null;
  platinumControls?.observe(controlSignal);
  const context = currentPlaybackContext();
  const parsed = parseProviderEvent(event, {
    providerKey: _currentProviderKey, frameWindow: playerFrame.contentWindow, context
  }, _browserProgress);
  if (parsed?.kind === 'server') {
    // The preferred server may be down. Show the one CineSrc actually used.
    playerFrame.dataset.server = parsed.id;
    playerProviderMenu?.querySelectorAll('[data-server]').forEach(button => {
      const selected = button.dataset.server === parsed.id;
      button.setAttribute('aria-checked', String(selected));
      button.querySelector('i').className = selected ? 'fas fa-check' : 'server-dot';
    });
    return;
  }
  if (!parsed || (isTauri() && !['episode', 'metadata'].includes(parsed.kind))) return;
  if (parsed.kind === 'episode') {
    if (playerOverlay.classList.contains('closing') ||
        (parsed.season === context.season && parsed.episode === context.episode)) return;
    // An internal CineSrc jump retains its previous server. Open the new
    // episode in a fresh frame when it needs its own server preference.
    if (!parsed.internalNavigation || preferredPlatinumServer(context)) {
      void switchEpisode(parsed.season, parsed.episode);
      return;
    }
    // CineSrc can change episodes without replacing its iframe. Save the old
    // episode first and update our identity, otherwise new time is saved to it.
    _providerSwitchToken += 1;
    finishEpisodeSession();
    const to = { season: parsed.season, episode: parsed.episode };
    if (isFollowingEpisode(context, to)) saveNextEpisodeHandoff(context, to);
    _episodeExplicitlySelected = false;
    setPlayerState({ ...playerState, ...to, platinumServer: undefined });
    _lastPlaybackCheckpoint = null;
    _activePlaybackFrameId = null;
    _lastLocalCheckpointAt = 0;
    _lastCloudCheckpointAt = 0;
    _resumeConfirmationKey = null;
    resetPlaybackMonitoring();
    refreshEpisodeMarkers();
    platinumControls?.reset(undefined, { newEpisode: true });
    const resumePoint = getCurrentResumePoint();
    _sessionResumePoint = { contextKey: playbackContextKey(), ...resumePoint,
      active: resumePoint.seconds > 0, browserAwaitMetadata: true, browserSeekPending: true };
    updatePlayerTitle(playerState.tmdbData?.title || 'Series', parsed.season, parsed.episode);
    configureNextButton();
    loadSeasonData(parsed.season).catch(handleSeasonLoadFailure);
    return;
  }
  if (parsed.kind === 'ready') {
    confirmPlayerFrameReady();
    playerFrame.contentWindow.postMessage(cinesrcCommand('getDuration'), 'https://cinesrc.st');
    return;
  }
  if (parsed.kind === 'metadata') {
    _browserProgress.durationSeconds = parsed.durationSeconds;
    // Only a new media metadata event unlocks an internal episode transition;
    // a delayed getter reply for the previous video must not do so.
    if (parsed.mediaLoaded && _sessionResumePoint?.browserAwaitMetadata) {
      _sessionResumePoint.browserAwaitMetadata = false;
      if (isTauri()) sendResumeToProviderFrames();
    }
    return;
  }
  if (_sessionResumePoint?.browserAwaitMetadata ||
      (parsed.eventName === 'checkpoint' && !_checkpointResolvers.length)) return;
  if (_sessionResumePoint?.browserSeekPending) {
    if (parsed.eventName === 'checkpoint') return;
    _sessionResumePoint.browserSeekPending = false;
    // Wait for usable time/duration rather than seeking the previous video.
    // This also removes a carried-over start offset when the next episode has
    // no saved position. Use CineSrc's documented command, not DOM access.
    playerFrame.contentWindow.postMessage(cinesrcCommand('seek', [_sessionResumePoint.seconds]), 'https://cinesrc.st');
    return;
  }
  handlePlaybackProgress(parsed);
}

function handlePlaybackProgress({ sample, eventName }) {
  const previousSeconds = _browserProgress.seconds || 0;
  const detail = { sessionKey: playbackContextKey(), frameId: `browser:${_playerFrameSessionToken}`,
    sample, eventName };
  const forceCloud = ['pause', 'ended'].includes(eventName);
  if (eventName === 'seeking') {
    if (_lastPlaybackCheckpoint?.contextKey === detail.sessionKey) {
      _lastPlaybackCheckpoint.interrupted = true;
    }
    return;
  }
  if (!playerOverlay.classList.contains('closing') &&
      (_currentProviderKey === 'vsembed' || _currentProviderKey === 'arsenal')) {
    platinumControls?.observe({
      position: sample.seconds, duration: sample.durationSeconds,
      paused: eventName === 'playing' || (eventName === 'timeupdate' && sample.seconds > previousSeconds)
        ? false : ['pause', 'ended'].includes(eventName) ? true : undefined
    });
  }
  if (!persistPlaybackSample(detail, forceCloud, forceCloud || ['seeked', 'checkpoint'].includes(eventName))) return;
  _browserProgress = { ...sample };
  if (nativeFireTV) {
    playerOverlay.dataset.playbackTime = String(sample.seconds);
    playerOverlay.dataset.playbackDuration = String(sample.durationSeconds);
    if (['pause', 'playing', 'ended'].includes(eventName)) playerOverlay.dataset.playbackPaused = String(eventName !== 'playing');
  }
  if (playerOverlay.classList.contains('closing')) return;
  if (['pause', 'ended'].includes(eventName)) playerChrome?.setPlaying(false);
  if (eventName === 'playing' || (eventName === 'timeupdate' && sample.seconds > previousSeconds)) {
    playerChrome?.setPlaying(true);
  }
  _playbackSignalsActive = true;
  stopProviderHealthProbes();
  confirmPlayerFrameReady();
  if (eventName === 'playing' || (eventName === 'timeupdate' && sample.seconds > previousSeconds)) {
    _mediaStarted = true;
    _autoplayNextEpisode = false;
    if (_mediaStartupTimer) clearTimeout(_mediaStartupTimer);
    _mediaStartupTimer = null;
  }
  updateNextEpisodePrompt(detail);
  if (_sessionResumePoint?.seconds > 0 && !_sessionResumePoint.active &&
      Math.abs(sample.seconds - _sessionResumePoint.seconds) <= 2) {
    const key = `${playbackContextKey()}:${_sessionResumePoint.seconds}`;
    if (key !== _resumeConfirmationKey) {
      _resumeConfirmationKey = key;
      showToast(`Resumed at ${formatPlaybackTime(_sessionResumePoint.seconds)}`, 'info');
    }
  }
}

function sendPlatinumCommand(command, args) {
  playerFrame?.contentWindow?.postMessage(cinesrcCommand(command, args), 'https://cinesrc.st');
}

function sendSharedPlayerCommand(command, args = []) {
  if (_currentProviderKey === 'febbox') return febbox.command(command, args);
  if (!playerFrame?.contentWindow || playerOverlay.classList.contains('closing')) return;
  if (_currentProviderKey === 'platinum') {
    sendPlatinumCommand(command, args);
    return;
  }
  if (_currentProviderKey === 'arsenal' && !isTauri()) {
    // VidLink only emits events. Stop the old frame on pause and use its
    // startAt API on resume or seek. A detached frame cannot send stale ticks.
    if (!['pause', 'play', 'seek'].includes(command)) return;
    const { seconds, durationSeconds, suspended } = _browserProgress;
    if (!Number.isFinite(seconds) || !(durationSeconds > 0)) return;
    const target = command === 'seek' ? args[0] : seconds;
    if (!Number.isFinite(target) || target < 0 || target > durationSeconds) return;
    if (command === 'pause' || (suspended && command === 'seek')) {
      if (!suspended) {
        flushPlaybackCheckpoint();
        recordCurrentSession();
        skipIntro.hidden = true;
        detachIframeLoadListener();
        const placeholder = document.createElement('iframe');
        placeholder.id = 'playerFrame';
        placeholder.title = 'Arsenal paused';
        playerFrame.replaceWith(placeholder);
        playerFrame = placeholder;
        playerChrome?.setPlaying(false);
        clearNextEpisodePrompt();
      }
      _browserProgress = { seconds: target, durationSeconds, suspended: true };
      platinumControls?.observe({ paused: true, position: target, duration: durationSeconds });
    } else {
      loadPlayerIframe({ seconds: target, durationSeconds });
    }
    return;
  }
  if (_currentProviderKey === 'vsembed' && !isTauri()) {
    const payload = plasmaCommand(command, args);
    if (payload) playerFrame.contentWindow.postMessage(payload, 'https://vsembed.ru');
    return;
  }
  if (!isTauri() || !['arsenal', 'vsembed'].includes(_currentProviderKey)) return;
  const sessionKey = playbackContextKey();
  const checkpoint = _lastPlaybackCheckpoint?.contextKey === sessionKey ? _lastPlaybackCheckpoint.detail : null;
  if (!checkpoint || !_activePlaybackFrameId || !checkpoint.sample.mediaId) return;
  playerFrame.contentWindow.postMessage({
    channel: PLAYER_CONTROL_CHANNEL, type: 'transport', command, args, sessionKey,
    targetFrameId: _activePlaybackFrameId, mediaId: checkpoint.sample.mediaId
  }, BROWSER_PLAYBACK[_currentProviderKey].origins[0]);
}

function handleNativePlaybackKey(event) {
  const action = fireRemoteAction(event.key, event.keyCode);
  if (!action || action === 'back') return;
  event.preventDefault();
  if (event.repeat) return;
  if (action === 'toggle') {
    nativeToggleRequestedAt = performance.now();
    sendPlatinumCommand('getPaused');
  } else if (action === 'play' || action === 'pause') {
    nativeToggleRequestedAt = null;
    sendPlatinumCommand(action);
  } else {
    const { seconds, durationSeconds } = _browserProgress;
    if (!Number.isFinite(seconds) || !(durationSeconds > 0)) return;
    const position = seconds + (action === 'forward' ? 10 : -10);
    sendPlatinumCommand('seek', [Math.max(0, Math.min(position, durationSeconds))]);
  }
}

function handlePlayerFrameInput(detail) {
  if (detail?.rootFrameCurrent !== true) return;
  if (detail?.type === 'bridge-ready') sendResumeToProviderFrames();
  if (detail?.type === 'frame-ready') confirmPlayerFrameReady();
  if (detail?.type === 'media-startup' && detail.sessionKey === playbackContextKey() && !_mediaStarted) {
    const sample = detail.sample || {};
    if (Number(sample.area) > 0) {
      if (!_mediaStartupObserved) {
        _mediaStartupObserved = true;
        stopProviderHealthProbes();
        setPlayerHealth('connecting', `${providerName(_currentProviderKey)} · Waiting for video data…`, false, 2);
      }
      const code = Number(sample.mediaErrorCode);
      const reason = code === 2 ? 'Video network request failed'
        : code === 3 ? 'Video decoding failed'
        : code === 4 ? 'Video format or source unsupported' : null;
      if (reason) setPlayerHealth('failed', `${providerName(_currentProviderKey)} · ${reason}`, true, 1);
      // Do not persist this diagnostic as watch progress: duration is unknown.
      console.info('[media startup]', { provider: _currentProviderKey, event: detail.eventName,
        readyState: sample.readyState, networkState: sample.networkState, mediaErrorCode: code });
    }
  }
  if (detail?.type === 'playback-progress') {
    if (playerState.englishDub && _currentProviderKey === 'platinum' &&
        detail.sessionKey === playbackContextKey() && detail.eventName === 'playing' &&
        isPlausiblePlaybackSample(detail.sample) && !detail.sample.englishAudio &&
        playerFrame && !playerFrame.dataset.audioNotice) {
      playerFrame.dataset.audioNotice = 'shown';
      showToast('English audio unconfirmed. Select Arsenal to try the English dub.', 'info');
    }
    if (detail.sessionKey === playbackContextKey() && isPlausiblePlaybackSample(detail.sample)
      && detail.eventName === 'playing') {
      _mediaStarted = true;
      _autoplayNextEpisode = false;
      if (_mediaStartupTimer) clearTimeout(_mediaStartupTimer);
      _mediaStartupTimer = null;
    }
    const forceCloud = ['pause', 'ended', 'pagehide'].includes(detail.eventName);
    const forceLocal = forceCloud || detail.eventName === 'seeked';
    if (persistPlaybackSample(detail, forceCloud, forceLocal)) {
      if (typeof detail.sample.paused === 'boolean') playerChrome?.setPlaying(!detail.sample.paused);
      if (platinumControls && !playerOverlay.classList.contains('closing')) {
        platinumControls.observe({
          position: detail.sample.seconds, duration: detail.sample.durationSeconds,
          paused: typeof detail.sample.paused === 'boolean' ? detail.sample.paused : undefined,
          muted: typeof detail.sample.muted === 'boolean' ? detail.sample.muted : undefined,
          volume: Number.isFinite(detail.sample.volume) ? detail.sample.volume : undefined
        });
      }
      confirmPlayerFrameReady();
      updatePlaybackHealth(detail);
      updateNextEpisodePrompt(detail);
    }
  }
  if (detail?.type === 'resume-applied') {
    if (detail.sessionKey !== playbackContextKey()) return;
    if (_sessionResumePoint?.contextKey === detail.sessionKey
      && Math.abs(Number(detail.seconds) - _sessionResumePoint.seconds) <= Math.min(2, _sessionResumePoint.seconds * 0.08)) {
      _sessionResumePoint.active = false;
    }
    const key = `${playbackContextKey()}:${Math.round(Number(detail.seconds) || 0)}`;
    if (Number(detail.seconds) > 0 && key !== _resumeConfirmationKey) {
      _resumeConfirmationKey = key;
      showToast(`Resumed at ${formatPlaybackTime(detail.seconds)}`, 'info');
    }
  }
}

function currentEpisodeCompleted() {
  const context = currentPlaybackContext();
  return context?.type === 'tv' && isEpisodeComplete(
    getCurrentProgress()[context.id]?.episodes?.[episodeProgressKey(context.season, context.episode)]
  );
}

/* Count only playback that the active media frame actually reports. */
function trackWatchTime(previous, observation) {
  const seconds = measuredWatchSeconds(previous, observation);
  if (seconds > 0) {
    if (!_sessionStart) _sessionStart = previous.observedAt;
    _sessionSeconds += seconds;
  }
  if (_sessionSeconds >= 60 || ['pause', 'ended', 'pagehide'].includes(observation.eventName)) recordCurrentSession();
}

function recordCurrentSession() {
  if (!_sessionStart || _sessionSeconds < 1 || !playerState.id) return;
  const p = playerState;
  const duration = Math.floor(_sessionSeconds);
  const title = p.tmdbData?.title || p.tmdbData?.name || p.title || `TMDB ${p.id}`;
  void recordWatchSession({
    tmdb_id: p.id,
    media_type: p.type,
    title,
    season: p.type === 'tv' ? p.season : null,
    episode: p.type === 'tv' ? p.episode : null,
    started_at: new Date(_sessionStart).toISOString(),
    ended_at: new Date().toISOString(),
    duration_seconds: duration
  });
  _sessionStart = 0;
  _sessionSeconds = 0;
}

/* Observe each embed generation independently so stale frame events cannot win a source switch. */
let _iframeLoadHandler = null;
let _monitoredPlayerFrame = null;

function attachIframeLoadListener() {
  if (!playerFrame || _iframeLoadHandler) return;
  const monitoredFrame = playerFrame;
  const sessionToken = _playerFrameSessionToken;
  const providerKey = _currentProviderKey;
  _monitoredPlayerFrame = monitoredFrame;
  _iframeLoadHandler = () => {
    if (!isCurrentFrameGeneration(
      { frame: monitoredFrame, sessionToken, providerKey },
      {
        frame: playerFrame,
        sessionToken: _playerFrameSessionToken,
        providerKey: _currentProviderKey,
        playerOpen: !playerOverlay?.classList.contains('hidden')
      }
    )) return;
    _frameNavigationLoaded = true;
    if (_frameReady) return;
    setPlayerHealth('connecting', `${providerName(providerKey)} · Opening player…`, false, 2);
    sendResumeToProviderFrames();
    // Browser and legacy Electron builds do not have the all-frame native
    // readiness bridge. Their load event remains the compatibility fallback.
    if (!isTauri()) confirmPlayerFrameReady(providerKey, sessionToken);
  };
  monitoredFrame.addEventListener('load', _iframeLoadHandler);
  _iframeErrorHandler = () => handleProviderFailure(`${providerName(providerKey)} failed to load`, providerKey, sessionToken);
  monitoredFrame.addEventListener('error', _iframeErrorHandler);
}

function detachIframeLoadListener() {
  if (_monitoredPlayerFrame && _iframeLoadHandler) {
    _monitoredPlayerFrame.removeEventListener('load', _iframeLoadHandler);
    if (_iframeErrorHandler) _monitoredPlayerFrame.removeEventListener('error', _iframeErrorHandler);
  }
  _monitoredPlayerFrame = null;
  _iframeLoadHandler = null;
  _iframeErrorHandler = null;
}

function startFrameMonitoring() {
  attachIframeLoadListener();
}

function stopFrameMonitoring() {
  detachIframeLoadListener();
}

/* beforeunload: always do a final save */
window.addEventListener('beforeunload', () => {
  flushPlaybackCheckpoint();
  recordCurrentSession();
});
// pagehide also runs on mobile navigation / BFCache, where beforeunload may not.
// Flush the last observed media time synchronously to account-scoped localStorage.
// Cloud writes are best effort; initStorage reconciles local checkpoints on reopen.
window.addEventListener('pagehide', () => { flushPlaybackCheckpoint(); recordCurrentSession(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { flushPlaybackCheckpoint(); recordCurrentSession(); }
});

function updateFullscreenButton(fullscreen) {
  _isPlayerFullscreen = fullscreen;
  platinumControls?.fullscreen(fullscreen);
  document.body.classList.toggle('player-fullscreen', fullscreen);
  if (!playerFullscreenBtn) return;
  playerFullscreenBtn.setAttribute('aria-pressed', String(fullscreen));
  playerFullscreenBtn.setAttribute('aria-label', fullscreen ? 'Exit fullscreen' : 'Enter fullscreen');
  playerFullscreenBtn.title = fullscreen ? 'Exit fullscreen (F)' : 'Enter fullscreen (F)';
  const icon = playerFullscreenBtn.querySelector('i');
  if (icon) icon.className = fullscreen ? 'fas fa-compress' : 'fas fa-expand';
}

async function setPlayerFullscreen(fullscreen) {
  const setWebFullscreen = async () => {
    if (fullscreen) {
      const request = playerOverlay?.requestFullscreen || playerOverlay?.webkitRequestFullscreen;
      if (!request) throw new Error('Fullscreen is not supported');
      await request.call(playerOverlay);
    } else {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit && (document.fullscreenElement || document.webkitFullscreenElement)) await exit.call(document);
    }
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  };

  try {
    if (isTauri()) {
      updateFullscreenButton(fullscreen);
      try {
        const actualState = await invokeDesktop('set_player_fullscreen', { fullscreen });
        updateFullscreenButton(Boolean(actualState));
        return;
      } catch (nativeError) {
        console.warn('[player fullscreen] native fullscreen failed, using web fallback', nativeError);
      }
    }
    updateFullscreenButton(await setWebFullscreen());
  } catch (error) {
    updateFullscreenButton(false);
    console.error('[player fullscreen]', error);
    showToast('Fullscreen could not be changed', 'error');
  }
}

function togglePlayerFullscreen() {
  return setPlayerFullscreen(!_isPlayerFullscreen);
}

export function initPlayer() {
  if (playerOverlay && !nativeFireTV) playerChrome = bindPlayerChrome(playerOverlay, '.player-header-bar, #platinumControls', {
    menuOpen: () => playerOverlay.hasAttribute('data-source-controls') || Boolean(playerOverlay.querySelector(
      '#playerProviderMenu:not(.hidden), #playerCaptionsPanel:not(.hidden), #epPopoverOverlay:not(.hidden)'))
  });
  if (playerOverlay && !nativeFireTV) platinumControls = initPlatinumControls({
    overlay: playerOverlay, send: sendSharedPlayerCommand, onFullscreen: togglePlayerFullscreen
  });
  if (nativeFireTV) {
    window.addEventListener('message', event => {
      if (event.origin !== 'https://cinesrc.st' || event.source !== playerFrame?.contentWindow ||
          event.data !== 'opencloud:fire-video-ready' || _currentProviderKey !== 'platinum' ||
          playerOverlay?.classList.contains('hidden') || playerOverlay?.classList.contains('closing')) return;
      window.OpenCloudTvPlayback?.postMessage('ready');
    });
    playerOverlay?.addEventListener('opencloud:fire-seek', event => {
      const position = event.detail;
      if (_currentProviderKey === 'platinum' && !playerOverlay.classList.contains('hidden') &&
          Number.isFinite(position) && position >= 0 && position <= _browserProgress.durationSeconds) {
        sendPlatinumCommand('seek', [position]);
      }
    });
  }
  skipIntro.addEventListener('click', () => {
    const last = _lastPlaybackCheckpoint;
    if (!last || last.contextKey !== playbackContextKey() || skipIntro.hidden) return;
    const { skipTo } = cuesAt(activeMarkers, last.detail.sample);
    if (skipTo == null) return;
    skipIntro.hidden = true;
    sendSharedPlayerCommand('seek', [skipTo]);
  });
  playerUpNextPlay?.addEventListener('click', playPromptedNextEpisode);
  playerUpNextDismiss?.addEventListener('click', () => {
    _dismissedNextEpisodeKey = playbackContextKey();
    clearNextEpisodePrompt();
  });

  // Start DNS, TCP and TLS setup for the preferred player while the user is
  // browsing. No provider page or media is downloaded until playback starts.
  warmProviderConnections(getSettings().provider);

  if (playerBackBtn) playerBackBtn.addEventListener('click', closePlayer);
  for (const [id, direction] of [['epPrev', -1], ['epNext', 1]]) {
    document.getElementById(id)?.addEventListener('click', () => {
      epPopoverList.scrollBy({ left: direction * epPopoverList.clientWidth * .85 });
    });
  }
  epPopoverList?.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const item = event.target.closest('li');
    const next = event.key === 'ArrowLeft' ? item?.previousElementSibling : item?.nextElementSibling;
    next?.focus();
  });
  if (epPopoverClose) epPopoverClose.addEventListener('click', () => closeEpPopover(true));
  if (epPopoverBack) epPopoverBack.addEventListener('click', () => {
    if (playerState.tmdbData) showSeasons(playerState.tmdbData.title);
  });
  if (epPopoverOverlay) {
    epPopoverOverlay.addEventListener('click', (e) => {
      if (e.target === epPopoverOverlay) closeEpPopover(true);
    });
  }
  if (playerTitleText) {
    playerTitleText.addEventListener('click', () => {
      if (playerState.id) {
        openExternal(`https://www.themoviedb.org/${playerState.type}/${playerState.id}`).catch(console.error);
      }
    });
  }
  playerRetryBtn?.addEventListener('click', () => {
    if (_metadataFailed) initPlayerData();
    _attemptedProviders.delete(_currentProviderKey);
    loadPlayerIframe();
  });
  playerFrameRetryBtn?.addEventListener('click', () => {
    _attemptedProviders.delete(_currentProviderKey);
    loadPlayerIframe();
  });
  playerWhereToWatch?.addEventListener('click', event => {
    flushPlaybackCheckpoint();
    if (isTauri() || isElectron()) {
      event.preventDefault();
      void openExternal(playerWhereToWatch.href).catch(() => showToast('Could not open viewing options', 'error'));
    }
  });
  playerFrameChooseBtn?.addEventListener('click', () => {
    openProviderMenu('selected');
  });
  playerHealth?.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleProviderMenu();
  });
  playerHealth?.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    openProviderMenu(event.key === 'ArrowUp' ? 'last' : 'selected');
  });
  const warmProviderOption = (event) => {
    const option = event.target.closest?.('.player-provider-option');
    if (option?.dataset.provider) warmProviderConnections(option.dataset.provider);
  };
  playerProviderMenu?.addEventListener('pointerover', warmProviderOption);
  playerProviderMenu?.addEventListener('focusin', warmProviderOption);
  playerProviderMenu?.addEventListener('click', (event) => {
    const option = event.target.closest('.player-provider-option');
    if (!option) return;
    event.stopPropagation();
    switchPlayerProvider(option.dataset.provider, option.dataset.server).catch(error => {
      console.error('[provider switch]', error);
      setPlayerHealth('failed', `${providerName(_currentProviderKey)} · Switch failed`, true, 1);
      showToast('The playback source could not be changed.', 'error');
    });
  });
  playerProviderMenu?.addEventListener('keydown', handleProviderMenuKeydown);
  playerProviderControl?.addEventListener('focusout', (event) => {
    if (!event.relatedTarget || !playerProviderControl.contains(event.relatedTarget)) closeProviderMenu();
  });
  document.addEventListener('click', (event) => {
    if (isProviderMenuOpen() && !playerProviderControl?.contains(event.target)) closeProviderMenu();
  });
  playerFullscreenBtn?.addEventListener('click', togglePlayerFullscreen);
  window.addEventListener('opencloud:player-frame-input', (event) => {
    handlePlayerFrameInput(event.detail);
  });
  window.addEventListener('message', handleBrowserProviderMessage);
  const subtitles = playerOverlay && initPlayerSubtitles({
    overlay: playerOverlay,
    isNative: isTauri,
    isFireTV: nativeFireTV,
    getContext() {
      if (!playerFrame?.contentWindow || playerOverlay.classList.contains('hidden') ||
          playerOverlay.classList.contains('closing') || !_currentProviderKey) return null;
      const playback = currentPlaybackContext();
      if (!playback) return null;
      const key = playbackContextKey(playback);
      const checkpoint = _lastPlaybackCheckpoint?.contextKey === key ? _lastPlaybackCheckpoint.detail : null;
      return {
        key, playback, epoch: _playerFrameSessionToken, provider: _currentProviderKey, frame: playerFrame,
        targetFrameId: _activePlaybackFrameId, mediaId: checkpoint?.sample.mediaId
      };
    },
    sendControl(context, type, payload) {
      if (nativeFireTV && context.provider === 'platinum') {
        context.frame.contentWindow?.postMessage({ channel: 'opencloud:fire-subtitles',
          type, mediaId: context.mediaId, ...payload }, 'https://cinesrc.st');
        return;
      }
      context.frame.contentWindow?.postMessage({
        channel: PLAYER_CONTROL_CHANNEL, type, sessionKey: context.key,
        targetFrameId: context.targetFrameId, mediaId: context.mediaId, ...payload
      }, '*');
    }
  });
  if (playerOverlay && !nativeFireTV) febbox = createFebBox({
    chooseProvider: () => openProviderMenu('selected'),
    observe: signal => platinumControls?.observe(signal),
    progress(eventName, sample) {
      if (_currentProviderKey !== 'febbox' || playerOverlay.classList.contains('closing')) return;
      handlePlaybackProgress({ eventName, sample });
      subtitles?.directClock(eventName, sample);
    },
    status(label) {
      const ready = label === 'Ready';
      setPlayerHealth(ready ? 'ready' : 'idle', 'FebBox · ' + label, false, ready ? 5 : 1);
      if (!ready) {
        playerChrome?.setPlaying(false);
        clearNextEpisodePrompt();
        skipIntro.hidden = true;
      }
    }
  });
  window.addEventListener('offline', () => {
    if (!playerOverlay?.classList.contains('hidden')) setPlayerHealth('failed', `${providerName(_currentProviderKey)} · Offline`, true, 1);
  });
  window.addEventListener('online', () => {
    if (_currentProviderKey !== 'febbox' && !playerOverlay?.classList.contains('hidden')) probeCurrentProvider();
  });
  document.addEventListener('fullscreenchange', () => updateFullscreenButton(Boolean(document.fullscreenElement)));
  document.addEventListener('webkitfullscreenchange', () => updateFullscreenButton(Boolean(document.webkitFullscreenElement)));

  document.addEventListener('keydown', (e) => {
    if (e.target.closest?.('#febPanel') && e.key !== 'Escape') return;
    const playerIsOpen = playerOverlay && !playerOverlay.classList.contains('hidden');
    if (nativeFireTV && playerIsOpen && _currentProviderKey === 'platinum') handleNativePlaybackKey(e);
    const episodeMenuOpen = epPopoverOverlay && !epPopoverOverlay.classList.contains('hidden');
    const captionMenuOpen = document.getElementById('playerCaptionsPanel')?.classList.contains('hidden') === false;
    if (playerIsOpen && !e.defaultPrevented && !isProviderMenuOpen() && !episodeMenuOpen && !captionMenuOpen &&
        platinumControls?.handleKey(e, document.body.classList.contains('device-tv'))) {
      e.preventDefault();
      return;
    }
    const target = e.target;
    const isTyping = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    if (playerIsOpen && !isTyping && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      togglePlayerFullscreen();
      return;
    }
    if (e.key === 'Escape') {
      if (isProviderMenuOpen()) {
        e.preventDefault();
        closeProviderMenu(true);
      } else if (episodeMenuOpen) {
        e.preventDefault();
        closeEpPopover(true);
      } else if (_isPlayerFullscreen) {
        e.preventDefault();
        setPlayerFullscreen(false);
      } else if (playerOverlay && !playerOverlay.classList.contains('hidden')) {
        closePlayer();
      }
    }
  });
}

function getPlayerSrc(providerKey = _currentProviderKey, restart) {
  const p = playerState;
  if (providerKey === 'vidnest') return titanDubUrl(p, providerKey);
  let raw = p.type === 'movie'
    ? getProviderUrlFor(providerKey, 'movie', p.id)
    : getProviderUrlFor(providerKey, 'tv', p.id, p.season, p.episode);
  if (playerState.englishDub && providerKey === 'arsenal') raw = titanDubUrl(p) || raw;
  if (!p.snapEvent && !isTauri()) raw = withBrowserResume(raw, providerKey, getCurrentResumePoint().seconds);
  if (providerKey === 'arsenal') {
    const url = new URL(raw);
    url.searchParams.set('selectedLanguage', 'eng');
    if (restart) {
      // VidLink falls back to its own saved position for offsets <= 1.
      url.searchParams.set('startAt', String(Math.max(1.01, restart.seconds)));
    }
    // VidLink ties muted to lowercase autoplay. Only native frames can
    // unmute after autoplay. Browsers need a gesture inside the video.
    url.searchParams.set('autoplay', isTauri() ? 'true' : 'false');
    if (playerState.englishDub) url.searchParams.set('fallback', 'false');
    url.searchParams.set('primaryColor', 'f4f4f4');
    url.searchParams.set('secondaryColor', '444852');
    url.searchParams.set('iconColor', 'f4f4f4');
    url.searchParams.set('title', 'false');
    return url.toString();
  }
  if (providerKey === 'platinum') {
    const url = new URL(raw);
    if (p.snapEvent) {
      url.searchParams.set('t', String(getCurrentResumePoint().seconds));
      url.searchParams.set('continueprompt', 'false');
      url.searchParams.set('autoplay', 'false');
    }
    const server = preferredPlatinumServer(p);
    if (server) {
      url.searchParams.set('prioritize', 'true');
      url.searchParams.set('lastserver', server);
    }
    url.searchParams.set('controls', 'false');
    url.searchParams.set('color', '#f4f4f4');
    if (p.type === 'tv') url.searchParams.set('autonext', 'false');
    raw = url.toString();
  }
  if (!_autoplayNextEpisode) return raw;
  try {
    const url = new URL(raw);
    // Providers use both spellings. Unknown query parameters are ignored.
    url.searchParams.set('autoplay', '1');
    url.searchParams.set('autoPlay', 'true');
    return url.toString();
  } catch (_) { return raw; }
}

function preconnectProvider(url) {
  try {
    const origin = new URL(url).origin;
    if (_preconnectedProviderOrigins.has(origin)) return;
    _preconnectedProviderOrigins.add(origin);

    const dns = document.createElement('link');
    dns.rel = 'dns-prefetch';
    dns.href = origin;
    document.head.appendChild(dns);

    const connection = document.createElement('link');
    connection.rel = 'preconnect';
    connection.href = origin;
    connection.crossOrigin = 'anonymous';
    document.head.appendChild(connection);
  } catch (_) {}
}

function warmProviderConnections(providerKey) {
  if (providerKey === 'vidnest' || providerKey === 'febbox') return;
  const provider = PROVIDERS[providerKey];
  if (!provider) return;
  preconnectProvider(getProviderUrlFor(providerKey, 'movie', 0));
  (provider.connectionOrigins || []).forEach(preconnectProvider);
}

function loadPlayerIframe(restart) {
  if (!playerFrame) return;
  playerChrome?.reset();
  flushPlaybackCheckpoint();
  _lastPlaybackCheckpoint = null;
  _lastLocalCheckpointAt = 0;
  _playerFrameSessionToken += 1;
  const sessionToken = _playerFrameSessionToken;
  const providerKey = _currentProviderKey || (_providerCandidates[0] || getSettings().provider);
  _currentProviderKey = providerKey;
  _activePlaybackFrameId = null;
  _activePlaybackDuration = 0;
  _activePlaybackFrameSeenAt = 0;
  febbox?.stop();
  resetPlaybackMonitoring();
  refreshEpisodeMarkers();
  const desktopBridge = isTauri();
  platinumControls?.reset(['platinum', 'vsembed', 'arsenal', 'febbox'].includes(providerKey), {
    canTransport: true,
    canSetAudio: providerKey === 'febbox' || providerKey === 'platinum' || desktopBridge,
    hasProviderChrome: providerKey === 'arsenal' || providerKey === 'vsembed',
    needsGesture: providerKey === 'arsenal' && !desktopBridge
  });
  const resumePoint = restart || getCurrentResumePoint();
  _sessionResumePoint = {
    contextKey: playbackContextKey(),
    seconds: resumePoint.seconds,
    durationSeconds: resumePoint.durationSeconds,
    active: resumePoint.seconds > 0
  };
  clearHealthTimer();
  stopProviderHealthProbes();
  _attemptedProviders.add(providerKey);
  _frameLoadStartedAt = performance.now();
  _frameNavigationLoaded = false;
  _frameReady = false;
  _lastFrameScore = 1;
  setPlayerHealth('connecting', `Connecting to ${providerName(providerKey)}…`, false, 2);
  if (providerKey === 'febbox') {
    detachIframeLoadListener();
    const frame = document.createElement('iframe');
    frame.id = 'playerFrame';
    frame.hidden = true;
    playerFrame.replaceWith(frame);
    playerFrame = frame;
    playerOverlay.dataset.activeProvider = providerKey;
    playerFrameStatus.hidden = true;
    _frameReady = true;
    febbox.start({ ...currentPlaybackContext(), seconds: resumePoint.seconds });
    return;
  }
  showPlayerFrameLoading(providerKey);
  const playerSrc = getPlayerSrc(providerKey, restart);
  playerOverlay.dataset.activeProvider = providerKey;
  if (nativeFireTV) {
    delete playerOverlay.dataset.playbackTime;
    delete playerOverlay.dataset.playbackDuration;
    delete playerOverlay.dataset.playbackPaused;
  }
  warmProviderConnections(providerKey);
  preconnectProvider(playerSrc);
  if (getSettings().autoProviderFailover === true) {
    const nextProvider = _providerCandidates.find(key => key !== 'febbox' && key !== _currentProviderKey && !_attemptedProviders.has(key));
    if (nextProvider) preconnectProvider(getPlayerSrc(nextProvider));
  }
  const previousFrame = playerFrame;
  detachIframeLoadListener();
  const nextFrame = document.createElement('iframe');
  nextFrame.id = 'playerFrame';
  nextFrame.title = 'Open Cloud video player';
  nextFrame.loading = 'eager';
  nextFrame.referrerPolicy = 'origin';
  nextFrame.allowFullscreen = true;
  nextFrame.allow = 'fullscreen; autoplay; encrypted-media; picture-in-picture';
  nextFrame.setAttribute('fetchpriority', 'high');
  if (providerKey === 'platinum' && !nativeFireTV) {
    nextFrame.tabIndex = -1;
    nextFrame.addEventListener('load', () => {
      if (nextFrame === playerFrame && !_sessionResumePoint?.browserAwaitMetadata) platinumControls?.requestState();
    });
  }
  const providerPolicy = PROVIDERS[providerKey] || {};
  const direct = providerPolicy.requiresUnsandboxedFrame === true && requiresDirectFrame(providerKey, playerSrc);
  if (!nativeFireTV && !direct) {
    const crossOrigin = new URL(playerSrc, window.location.href).origin !== window.location.origin;
    const permissions = ['allow-scripts', 'allow-forms'];
    const requiresUnsandboxed = providerPolicy.requiresUnsandboxedFrame === true;
    if (requiresUnsandboxed && providerPolicy.requiresAllowSameOrigin !== false) permissions.push('allow-same-origin');
    else if (!requiresUnsandboxed && crossOrigin) permissions.push('allow-same-origin');
    if (requiresUnsandboxed) permissions.push('allow-popups');
    if (nextFrame.sandbox.supports('allow-presentation')) permissions.push('allow-presentation');
    nextFrame.setAttribute('sandbox', [...new Set(permissions)].join(' '));
  }
  nextFrame.src = playerSrc;
  playerFrame = nextFrame;
  attachIframeLoadListener();
  previousFrame.replaceWith(nextFrame);
  scheduleResumeAttempts();
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  // Embedded WebViews often need a cold DNS/TLS and player-script startup.
  // Match normal browser patience instead of declaring a healthy source dead
  // while its adaptive player is still initializing.
  const initialLoadTimeoutMs = stallThresholdsForConnection(connection).failoverAfterMs >= 45000 ? 45000 : 30000;
  _healthTimer = setTimeout(() => {
    handleProviderFailure(`${providerName(providerKey)} is taking too long`, providerKey, sessionToken);
  }, initialLoadTimeoutMs);
}

export function closePlayer() {
  if (!playerOverlay || playerOverlay.classList.contains('hidden') ||
      playerOverlay.classList.contains('closing')) return;
  playerChrome?.reset();
  _providerSwitchToken += 1;
  closeProviderMenu();
  closeEpPopover();
  _metadataRequestId += 1;
  if (_isPlayerFullscreen) setPlayerFullscreen(false);
  flushPlaybackCheckpoint();
  if (_currentProviderKey === 'febbox') febbox.stop();
  const finalCheckpoint = requestFreshPlaybackCheckpoint(145).catch(() => false);
  stopFrameMonitoring();
  clearHealthTimer();
  clearNextEpisodePrompt();
  stopProviderHealthProbes();
  recordCurrentSession();
  _sessionStart = 0;
  _sessionSeconds = 0;
  playerOverlay.classList.add('closing');
  const closingSession = _playerFrameSessionToken;
  setTimeout(async () => {
    await finalCheckpoint;
    // Opening another title during the close animation must not blank it.
    if (closingSession !== _playerFrameSessionToken) return;
    flushPlaybackCheckpoint();
    recordCurrentSession();
    _playerFrameSessionToken += 1;
    resetPlaybackMonitoring();
    platinumControls?.reset(false);
    playerOverlay.classList.add('hidden');
    playerOverlay.classList.remove('closing');
    document.body.classList.remove('player-active');
    window.dispatchEvent(new CustomEvent('opencloud:player-closed'));
    if (playerFrame) {
      playerFrame.classList.remove('is-ready');
      playerFrame.src = 'about:blank';
    }
    if (playerFrameStatus) playerFrameStatus.hidden = true;
    setPlayerHealth('idle', 'Player idle', false, 1);
    _providerCandidates = [];
    _attemptedProviders.clear();
    _currentProviderKey = null;
    _metadataFailed = false;
    _activePlaybackFrameId = null;
    _lastPlaybackCheckpoint = null;
    _sessionResumePoint = null;
    setPlayerState({ id: null, type: null, season: 1, episode: 1, tmdbData: null, epData: null, view: 'seasons' });
    unlockScroll();
  }, 150);
}

const catalogPlayerNames = {
  netflix: 'Netflix', disney: 'Disney+', prime: 'Prime Video', hbo: 'HBO Max', apple: 'Apple TV+'
};

export async function openPlayer(id, type, season, episode, app = '', audio = '', options = {}) {
  if (!playerOverlay || !playerFrame) return;
  // Opening another title must not discard its last unsaved media sample.
  flushPlaybackCheckpoint();
  recordCurrentSession();

  const openToken = ++_providerSwitchToken;
  closeProviderMenu();
  _autoplayNextEpisode = false;

  let startSeason = season ?? 1;
  let startEpisode = episode ?? 1;

  // Resume from saved progress for TV shows if no explicit episode provided
  if (type === 'tv' && season == null && episode == null) {
    try {
      const progress = getCurrentProgress();
      const saved = progress[String(id)];
      const selected = selectEpisodeCheckpoint(saved);
      if (selected) {
        startSeason = selected.season;
        startEpisode = selected.episode;
        const catalog = await fetchWithAuth(`${BASE_URL}/tv/${id}?language=en-US`);
        if (openToken !== _providerSwitchToken) return;
        const next = resolveUpNextEpisode(catalog, saved);
        startSeason = next.season;
        startEpisode = next.episode;
      }
    } catch (_) { /* Resume the saved episode if season metadata is unavailable. */ }
    if (openToken !== _providerSwitchToken) return;
  }

  _dismissedNextEpisodeKey = null;
  _episodeExplicitlySelected = false;
  _seriesResumeAnchor = type === 'tv'
    ? { season: Number(startSeason), episode: Number(startEpisode) } : null;
  const snapEvent = options.snapEvent === true && type === 'movie' && Number(id) === ENDGAME;
  setPlayerState({
    id,
    type,
    snapEvent,
    platinumServer: snapEvent ? 'nebula' : undefined,
    season: startSeason,
    episode: startEpisode,
    tmdbData: null,
    epData: null,
    view: 'seasons'
  });
  _activePlaybackFrameId = null;
  _activePlaybackDuration = 0;
  _activePlaybackFrameSeenAt = 0;
  _lastPlaybackCheckpoint = null;
  _lastCloudCheckpointAt = 0;
  _lastLocalCheckpointAt = 0;
  _resumeConfirmationKey = null;
  const englishDub = audio === 'english-dub' && !nativeFireTV && Boolean(titanDubUrl(playerState));
  resetProviderSession(type);
  if (englishDub && _providerCandidates.includes('arsenal')) {
    const sources = dubSources(!isTauri() && !nativeFireTV && !isElectron());
    _currentProviderKey = sources[0];
    _providerCandidates = [...new Set([...sources, 'platinum', ..._providerCandidates])];
    setPlayerState({ ...playerState, englishDub: true });
  } else if (audio === 'english-dub') {
    showToast('This special has no English dub listing. Choose a regular episode.', 'info');
  }
  _metadataFailed = false;

  _sessionStart = 0;
  _sessionSeconds = 0;
  if (Object.hasOwn(catalogPlayerNames, app)) {
    playerOverlay.dataset.catalogApp = app;
    playerOverlay.setAttribute('aria-label', `${catalogPlayerNames[app]} video player`);
  } else {
    delete playerOverlay.dataset.catalogApp;
    playerOverlay.setAttribute('aria-label', 'Video player');
  }
  document.body.classList.add('player-active');
  playerOverlay.classList.remove('hidden');
  playerOverlay.classList.remove('closing');
  window.dispatchEvent(new CustomEvent('opencloud:player-opened'));
  lockScroll();
  window.dispatchEvent(new CustomEvent('watchStarted', { detail: { id, type, season: startSeason, episode: startEpisode, snapEvent } }));
  startFrameMonitoring();
  updatePlayerTitle('Loading…', startSeason, startEpisode);
  loadPlayerIframe();
  initPlayerData();
}

function updatePlayerTitle(name, season, episode, episodeName = '') {
  const seriesText = playerState.type === 'tv'
    ? `${name || 'Series'} · S${season} E${episode}`
    : name;
  if (playerSeriesTitle) playerSeriesTitle.textContent = seriesText;
  else if (playerTitleText) playerTitleText.textContent = seriesText;
  if (playerEpisodeTitle) {
    playerEpisodeTitle.textContent = episodeName;
    playerEpisodeTitle.classList.toggle('hidden', !episodeName || playerState.type !== 'tv');
  }
}

async function initPlayerData() {
  const requestId = ++_metadataRequestId;
  const mediaId = playerState.id;
  const mediaType = playerState.type;
  try {
    _metadataFailed = false;
    if (mediaType === 'movie') {
      const url = `${BASE_URL}/movie/${mediaId}?language=en-US`;
      const data = await fetchWithAuth(url);
      if (requestId !== _metadataRequestId || playerState.id !== mediaId) return;
      setPlayerState({ ...playerState, title: data.title || data.original_title });
      updatePlayerTitle(data.title || data.original_title);
      if (playerNextBtn) playerNextBtn.style.display = 'none';
      if (playerEpBtn) {
        playerEpBtn.style.display = 'none';
        playerEpBtn.disabled = true;
      }
      addToUserHistory({ id: mediaId, media_type: mediaType, title: data.title || data.name, poster_path: data.poster_path, vote_average: data.vote_average, year: data.release_date?.slice(0, 4) }).catch(() => {});
    } else {
      const url = `${BASE_URL}/tv/${mediaId}?language=en-US`;
      const data = await fetchWithAuth(url);
      if (requestId !== _metadataRequestId || playerState.id !== mediaId) return;
      const newTmdbData = {
        backdrop_path: data.backdrop_path,
        title: data.name,
        poster_path: data.poster_path,
        vote_average: data.vote_average,
        year: data.first_air_date?.slice(0, 4),
        lastAired: data.last_episode_to_air,
        seasons: []
      };
      for (const season of data.seasons) {
        newTmdbData[season.season_number] = season.episode_count;
        if (season.season_number !== 0) newTmdbData.seasons.push(season.season_number);
      }
      setPlayerState({ ...playerState, tmdbData: newTmdbData, epData: playerState.epData || {} });
      updatePlayerTitle(data.name, playerState.season, playerState.episode);
      addToUserHistory({ id: mediaId, media_type: mediaType, title: data.name, poster_path: data.poster_path, vote_average: data.vote_average, year: data.first_air_date?.slice(0, 4), season: playerState.season, episode: playerState.episode }).catch(() => {});
      configureNextButton(newTmdbData);
      if (_lastPlaybackCheckpoint?.contextKey === playbackContextKey()) {
        updateNextEpisodePrompt(_lastPlaybackCheckpoint.detail);
      }
      if (playerEpBtn) {
        playerEpBtn.style.display = 'flex';
        playerEpBtn.disabled = true;
        playerEpBtn.innerHTML = '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i>';
        playerEpBtn.setAttribute('aria-label', 'Loading episodes');
        playerEpBtn.title = 'Loading episodes';
      }
      loadSeasonData(playerState.season).catch(handleSeasonLoadFailure);
    }
  } catch (err) {
    if (requestId !== _metadataRequestId || playerState.id !== mediaId) return;
    _metadataFailed = true;
    updatePlayerTitle('Video details unavailable', playerState.season, playerState.episode);
    playerRetryBtn?.classList.remove('hidden');
    showToast('Video details could not be loaded. Playback will keep trying.', 'error');
  }
}

function getNextEp(currentSeason, currentEpisode, data) {
  const s = parseInt(currentSeason);
  const e = parseInt(currentEpisode);
  const sameSeason = e < data[s];
  const season = sameSeason ? s : (data.seasons || []).map(Number)
    .filter(candidate => candidate > s && data[candidate] > 0).sort((a, b) => a - b)[0];
  const episode = sameSeason ? e + 1 : 1;
  const lastAired = data.lastAired;
  if (!season || (lastAired && (season > lastAired.season_number ||
      (season === lastAired.season_number && episode > lastAired.episode_number)))) return [null, null];
  return [season, episode];
}

function configureNextButton(tmdbData = playerState.tmdbData) {
  if (!playerNextBtn || !tmdbData) return;
  const [nextS, nextE] = getNextEp(playerState.season, playerState.episode, tmdbData);
  playerNextBtn.style.display = nextS === null ? 'none' : 'flex';
  playerNextBtn.disabled = nextS === null;
  const label = nextS === null ? 'No next episode' : `Next episode: season ${nextS}, episode ${nextE}`;
  playerNextBtn.title = label;
  playerNextBtn.setAttribute('aria-label', label);
  playerNextBtn.onclick = nextS === null ? null : () => switchEpisode(nextS, nextE);
}

function updateNextEpisodePrompt(detail) {
  const context = currentPlaybackContext();
  if (context?.type !== 'tv' || playerOverlay.classList.contains('closing')) return;
  if (detail.eventName === 'ended') {
    skipIntro.hidden = true;
    if (currentEpisodeCompleted()) showNextEpisodePrompt('ended');
    else if (_nextEpisodeTarget) showNextEpisodePrompt('near-end');
    return;
  }
  const { seconds, durationSeconds } = detail.sample;
  const { skipTo, credits } = cuesAt(activeMarkers, detail.sample);
  skipIntro.hidden = skipTo == null || (_currentProviderKey !== 'febbox' && !BROWSER_PLAYBACK[_currentProviderKey]) || _browserProgress.suspended === true;
  // Manual navigation is safe even when the user joined at the credits.
  // Autoplay still requires verified completion, never a seek alone.
  const lead = Math.max(18, Math.min(100, durationSeconds * .045));
  const nearEnd = seconds >= (credits ?? durationSeconds - lead);
  if (!nearEnd) {
    if (_nextEpisodeTarget) clearNextEpisodePrompt();
    if (_dismissedNextEpisodeKey === playbackContextKey()) _dismissedNextEpisodeKey = null;
    return;
  }
  if (credits != null) showNextEpisodePrompt('credits');
  else if (['playing', 'timeupdate'].includes(detail.eventName)) {
    showNextEpisodePrompt('near-end');
  }
}

function showNextEpisodePrompt(phase) {
  if (playerState.type !== 'tv' || !playerState.tmdbData) return false;
  const contextKey = playbackContextKey();
  if (_dismissedNextEpisodeKey === contextKey || _nextEpisodePhase === 'ended') return false;
  if (_nextEpisodePhase === phase) return true;
  const [season, episode] = getNextEp(playerState.season, playerState.episode, playerState.tmdbData);
  if (season === null) return false;

  _nextEpisodeTarget = { season, episode };
  _nextEpisodePhase = phase;
  const meta = document.getElementById('playerUpNextMeta');
  const art = document.getElementById('playerUpNextArt');
  const episodeLabel = `S${season} E${episode}`;
  const showId = playerState.id;
  if (playerUpNextTitle) playerUpNextTitle.textContent = `Episode ${episode}`;
  meta.textContent = episodeLabel;
  art.hidden = true;
  art.removeAttribute('src');
  const fetchSeason = playerState.epData?.[Number(season)] ? Promise.resolve(playerState.epData[Number(season)])
    : fetchWithAuth(`${BASE_URL}/tv/${showId}/season/${season}?language=en-US`);
  void fetchSeason.then(data => {
    if (contextKey !== playbackContextKey() || !_nextEpisodeTarget ||
        _nextEpisodeTarget.season !== season || _nextEpisodeTarget.episode !== episode) return;
    const next = data.episodes?.find(entry => Number(entry.episode_number) === episode);
    if (!next) return;
    if (next.name) playerUpNextTitle.textContent = next.name;
    const rating = Number(next.vote_average);
    if (rating > 0) meta.textContent = `${episodeLabel} · ★ ${rating.toFixed(1)}`;
    if (/^\/[\w-]+\.(?:jpe?g|png|webp)$/i.test(next.still_path || '')) {
      art.onload = () => { art.hidden = false; };
      art.onerror = () => { art.hidden = true; };
      art.src = IMG_BASE + 'w300' + next.still_path;
    }
  }).catch(() => {});
  const autoPlay = phase === 'ended' && getSettings().autoPlay !== false;
  if (playerUpNextStatus) {
    playerUpNextStatus.textContent = autoPlay ? 'Playing automatically in 5 seconds'
      : phase === 'ended' ? 'Episode finished' : phase === 'credits' ? 'Credits started' : 'Episode wrapping up';
  }
  playerUpNext?.classList.remove('hidden');
  if (autoPlay) {
    _nextEpisodeTimer = setTimeout(() => {
      const target = _nextEpisodeTarget;
      if (target && contextKey === playbackContextKey()) switchEpisode(target.season, target.episode, '', { autoplay: true });
    }, 5000);
  }
  return true;
}

function playPromptedNextEpisode() {
  const target = _nextEpisodeTarget;
  if (!target) return;
  switchEpisode(target.season, target.episode, '', { autoplay: true });
}

function finishEpisodeSession() {
  flushPlaybackCheckpoint();
  recordCurrentSession();
  _sessionStart = 0;
  _sessionSeconds = 0;
}

function isFollowingEpisode(from, to) {
  const [season, episode] = playerState.tmdbData ? getNextEp(from.season, from.episode, playerState.tmdbData)
    : [from.season, from.episode + 1];
  return to.season === season && to.episode === episode;
}

function saveNextEpisodeHandoff(from, to) {
  const progress = getCurrentProgress();
  const handoff = recordEpisodeHandoff(progress[from.id], from, to);
  if (!handoff) return false;
  _seriesResumeAnchor = to;
  setCurrentProgress({ ...progress, [from.id]: handoff });
  void syncWatchProgressCheckpoint(from.id, handoff).catch(error => console.warn('[episode handoff sync]', error));
  return true;
}

async function switchEpisode(season, episode, knownName = '', options = {}) {
  if (!playerState.id || playerState.type !== 'tv') return;
  const switchToken = ++_providerSwitchToken;
  clearNextEpisodePrompt();
  skipIntro.hidden = true;
  const contextKey = playbackContextKey();
  closeProviderMenu();
  const from = currentPlaybackContext();
  const to = { season: Number(season), episode: Number(episode) };
  if (playerState.englishDub && !titanDubUrl({ ...playerState, ...to })) {
    showToast('English audio is listed for regular episodes only.', 'info');
    return;
  }
  const isNext = isFollowingEpisode(from, to);
  // Persist a confirmed Next Episode action before asking the old embed for
  // a final observation. The user can close the player during that request.
  if (isNext) flushPlaybackCheckpoint();
  const handedOff = isNext && saveNextEpisodeHandoff(from, to);
  await requestFreshPlaybackCheckpoint(145);
  if (switchToken !== _providerSwitchToken || contextKey !== playbackContextKey()
    || playerOverlay?.classList.contains('hidden')) return;
  finishEpisodeSession();
  if (isNext && !handedOff) saveNextEpisodeHandoff(from, to);
  _episodeExplicitlySelected = options.explicit === true;
  setPlayerState({ ...playerState, ...to, platinumServer: undefined });
  if (playerState.englishDub) _attemptedProviders.clear();
  _lastPlaybackCheckpoint = null;
  _resumeConfirmationKey = null;
  updatePlayerTitle(playerState.tmdbData?.title || 'Series', season, episode, knownName);
  configureNextButton();
  _autoplayNextEpisode = options.autoplay === true;
  loadPlayerIframe();
  window.dispatchEvent(new CustomEvent('watchStarted', { detail: { id: playerState.id, type: 'tv', season: Number(season), episode: Number(episode) } }));
  loadSeasonData(season).catch(handleSeasonLoadFailure);

  const info = playerState.tmdbData;
  if (info) {
    addToUserHistory({ id: playerState.id, media_type: 'tv', title: info.title, poster_path: info.poster_path, vote_average: info.vote_average, year: info.year, season: Number(season), episode: Number(episode) }).catch(() => {});
  }
}

function seasonCacheKey(showId, season) {
  return `${showId}:${Number(season)}`;
}

async function loadSeasonData(season) {
  const showId = playerState.id;
  if (!showId || playerState.type !== 'tv') return null;
  const key = seasonCacheKey(showId, season);
  let seasonData = _seasonCache.get(key);
  if (!seasonData) {
    const data = await fetchWithAuth(`${BASE_URL}/tv/${showId}/season/${season}?language=en-US`);
    seasonData = {
      name: data.name,
      air_date: data.air_date,
      episodes: data.episodes.map(ep => ({
        name: ep.name,
        episode_number: ep.episode_number,
        season_number: ep.season_number,
        air_date: ep.air_date,
        runtime: ep.runtime,
        still_path: ep.still_path,
        vote_average: ep.vote_average
      }))
    };
    _seasonCache.set(key, seasonData);
  }
  if (playerState.id !== showId) return seasonData;
  setPlayerState({ ...playerState, epData: { ...(playerState.epData || {}), [Number(season)]: seasonData } });

  if (String(playerState.season) === String(season)) {
    const currentEp = seasonData.episodes.find(ep => String(ep.episode_number) === String(playerState.episode));
    updatePlayerTitle(playerState.tmdbData?.title || 'Series', playerState.season, playerState.episode, currentEp?.name || '');

  }
  if (playerEpBtn) {
    playerEpBtn.disabled = false;
    playerEpBtn.innerHTML = '<i class="fas fa-list" aria-hidden="true"></i>';
    playerEpBtn.setAttribute('aria-label', 'Episodes');
    playerEpBtn.title = 'Episodes';
    playerEpBtn.onclick = (event) => { event.stopPropagation(); openEpPopover(); };
  }
  return seasonData;
}

function handleSeasonLoadFailure(error) {
  console.error('[episode metadata]', error);
  if (playerEpBtn && !Object.keys(playerState.epData || {}).length) {
    playerEpBtn.disabled = false;
    playerEpBtn.innerHTML = '<i class="fas fa-rotate-right" aria-hidden="true"></i>';
    playerEpBtn.setAttribute('aria-label', 'Retry loading episodes');
    playerEpBtn.title = 'Retry loading episodes';
    playerEpBtn.onclick = () => loadSeasonData(playerState.season).catch(handleSeasonLoadFailure);
  }
}

let episodeMenuRequest = 0;

function openEpPopover() {
  if (!epPopoverOverlay) return;
  closeProviderMenu();
  if (!playerState.tmdbData) {
    showToast('Series details are still loading…', 'info');
    return;
  }
  epPopoverOverlay.classList.remove('hidden');
  epPopoverClose?.focus({ preventScroll: true });
  showSeasons(playerState.tmdbData.title);
}

function closeEpPopover(restoreFocus = false) {
  epPopoverOverlay?.classList.add('hidden');
  if (restoreFocus) playerEpBtn?.focus({ preventScroll: true });
}

function renderSeasonTabs(activeSeason) {
  if (!epPopoverTabs || !playerState.tmdbData) return;
  const focused = epPopoverTabs.contains(document.activeElement);
  epPopoverTabs.replaceChildren(...playerState.tmdbData.seasons.map(season => {
    const s = playerState.epData?.[season];
    const label = s?.name || `Season ${season}`;
    const isActive = String(season) === String(activeSeason);
    const tab = document.createElement('button');
    tab.className = 'ep-popover-tab' + (isActive ? ' active' : '');
    tab.dataset.season = season;
    tab.setAttribute('aria-pressed', String(isActive));
    tab.textContent = label;
    return tab;
  }));
  epPopoverTabs.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (focused) epPopoverTabs.querySelector('.active')?.focus({ preventScroll: true });
  epPopoverTabs.querySelectorAll('.ep-popover-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      showEpisodes(tab.getAttribute('data-season'));
    });
  });
}

function showSeasons(tvShowTitle) {
  setPlayerState({ ...playerState, view: 'seasons' });
  if (epPopoverTitle) epPopoverTitle.innerText = tvShowTitle;
  if (epPopoverBack) epPopoverBack.style.visibility = 'hidden';
  if (!epPopoverList || !playerState.tmdbData) return;
  renderSeasonTabs(playerState.season);
  showEpisodes(playerState.season);
}

async function showEpisodes(season) {
  const request = ++episodeMenuRequest;
  const titleId = playerState.id;
  setPlayerState({ ...playerState, view: 'episodes' });
  if (!epPopoverList) return;
  renderSeasonTabs(season);
  epPopoverList.innerHTML = '<li class="ep-popover-loading"><div class="item-name">Loading episodes…</div></li>';
  let s = playerState.epData?.[season];
  if (!s) {
    try {
      s = await loadSeasonData(season);
    } catch (error) {
      if (request !== episodeMenuRequest || playerState.id !== titleId || epPopoverOverlay?.classList.contains('hidden')) return;
      epPopoverList.innerHTML = '<li class="ep-popover-loading"><div class="item-name">Could not load this season. Select it to retry.</div></li>';
      handleSeasonLoadFailure(error);
      return;
    }
  }
  if (!s || request !== episodeMenuRequest || playerState.id !== titleId || epPopoverOverlay?.classList.contains('hidden')) return;
  if (epPopoverTitle) epPopoverTitle.innerText = playerState.tmdbData.title;
  if (epPopoverBack) epPopoverBack.style.visibility = 'visible';
  renderSeasonTabs(season);

  const saved = getCurrentProgress()[playerState.id];
  epPopoverList.replaceChildren(...s.episodes.map(ep => {
    const item = document.createElement('li');
    item.dataset.season = ep.season_number ?? season;
    item.dataset.episode = ep.episode_number;
    item.dataset.name = ep.name || '';
    if (String(item.dataset.season) === String(playerState.season) && String(ep.episode_number) === String(playerState.episode)) item.classList.add('current-ep');
    const name = document.createElement('div');
    name.className = 'item-name';
    name.textContent = `E${ep.episode_number} - ${ep.name}`;
    const details = document.createElement('div');
    details.className = 'item-details';
    const checkpoint = saved?.episodes?.[episodeProgressKey(item.dataset.season, ep.episode_number)];
    const watched = isEpisodeComplete(checkpoint);
    details.textContent = [ep.air_date || '', ep.runtime ? `${ep.runtime}m` : '', watched ? '✓ Watched' : '']
      .filter(Boolean).join(' · ');
    item.classList.toggle('episode-watched', watched);
    const preview = document.createElement('div');
    preview.className = 'episode-preview';
    const path = ep.still_path || playerState.tmdbData.backdrop_path;
    if (path && /^\/[\w.-]+$/.test(path)) {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.src = IMG_BASE + 'w500' + path;
      img.alt = '';
      img.onerror = () => img.remove();
      preview.append(img);
    }
    const play = document.createElement('i');
    play.className = 'fas fa-play';
    play.setAttribute('aria-hidden', 'true');
    preview.append(play);
    if (item.classList.contains('current-ep')) {
      item.setAttribute('aria-current', 'true');
      details.textContent = 'Playing now' + (ep.runtime ? ' · ' + ep.runtime + 'm' : '');
    }
    if (ep.air_date && Date.parse(ep.air_date) > Date.now()) {
      item.setAttribute('aria-disabled', 'true');
      details.textContent = 'Available ' + ep.air_date;
      play.remove();
    }
    item.append(preview, name, details);
    return item;
  }));

  const current = epPopoverList.querySelector('.current-ep');
  epPopoverList.scrollLeft = current ? current.offsetLeft - (epPopoverList.clientWidth - current.offsetWidth) / 2 : 0;
  epPopoverList.querySelectorAll('li').forEach(li => {
    li.addEventListener('click', () => {
      if (li.hasAttribute('aria-disabled')) return;
      const newSeason = li.getAttribute('data-season');
      const newEpisode = li.getAttribute('data-episode');
      closeEpPopover(true);
      switchEpisode(newSeason, newEpisode, li.dataset.name || '', { explicit: true });
    });
  });
}
