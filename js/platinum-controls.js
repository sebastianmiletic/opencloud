import { formatPlaybackTime } from './playback-progress.js';
import { fireRemoteAction } from './fire-tv.js';

export function initPlatinumControls({ overlay, send, onFullscreen }) {
  const dock = overlay.querySelector('#platinumControls');
  const find = id => overlay.querySelector(`#${id}`);
  const timeline = find('platinumSeek');
  const elapsed = find('platinumElapsed');
  const durationLabel = find('platinumDuration');
  const play = find('platinumPlay');
  const volumeSlider = find('platinumVolume');
  const mute = find('platinumMute');
  const fullscreen = find('platinumFullscreen');
  const sourceControls = find('playerSourceControls');
  const feedback = find('platinumFeedback');
  let enabled = false;
  let transport = true;
  let audio = true;
  let providerChrome = false;
  let showingSource = false;
  let waitingForGesture = false;
  let state = {};
  let previewTime;
  let previewVolume;
  let pendingSeek;
  let pendingPlay;
  let pendingVolume;
  let hydrateTimer;
  let hydrating = false;
  let awaitMetadata = false;

  function label(button, text, icon) {
    if (button.getAttribute('aria-label') === text) return;
    button.title = text;
    button.setAttribute('aria-label', text);
    if (icon) button.querySelector('i').className = `fas fa-${icon}`;
  }

  function setTrack(input, amount) {
    input.style.setProperty('--range-progress', `${Math.min(100, Math.max(0, amount))}%`);
  }

  function render() {
    const seconds = previewTime ?? pendingSeek?.time ?? state.position ?? 0;
    const max = state.duration || 1;
    const shown = Math.max(0, Math.min(seconds, max));
    const hasPosition = state.position != null && state.duration > 0;
    dock.hidden = !enabled || showingSource;
    overlay.toggleAttribute('data-player-dock-visible', !dock.hidden);
    // Keep hover events out of the embedded player once playback starts.
    // The initial play gesture and explicit source mode still reach the frame.
    overlay.toggleAttribute('data-direct-playback', enabled && providerChrome && !showingSource &&
      !waitingForGesture && state.paused != null && hasPosition);
    timeline.disabled = !hasPosition || !transport;
    timeline.toggleAttribute('data-readonly', hasPosition && !transport);
    timeline.max = max;
    timeline.value = shown;
    elapsed.textContent = formatPlaybackTime(shown);
    durationLabel.textContent = state.duration ? formatPlaybackTime(state.duration) : '–:––';
    if (hasPosition) timeline.setAttribute('aria-valuetext', `${elapsed.textContent} of ${durationLabel.textContent}`);
    else timeline.removeAttribute('aria-valuetext');
    setTrack(timeline, shown / max * 100);
    play.hidden = !transport;
    play.disabled = !transport || (state.paused == null && !state.ready);
    label(play, state.paused === false ? 'Pause' : 'Play', state.paused === false ? 'pause' : 'play');
    const volume = previewVolume ?? state.volume ?? 1;
    volumeSlider.hidden = mute.hidden = !audio;
    volumeSlider.disabled = !audio || state.volume == null;
    volumeSlider.value = volume * 100;
    setTrack(volumeSlider, volume * 100);
    mute.disabled = !audio || state.muted == null;
    label(mute, state.muted ? 'Unmute' : 'Mute', state.muted ? 'volume-xmark' : 'volume-high');
  }

  function requestState() {
    for (const command of ['getPaused', 'getDuration', 'getCurrentTime', 'getVolume', 'getMuted']) send(command);
  }

  function reset(active = enabled, {
    needsGesture = false, newEpisode = false, canTransport = transport, canSetAudio = audio, hasProviderChrome = providerChrome
  } = {}) {
    clearTimeout(pendingSeek?.timer);
    clearTimeout(pendingSeek?.check);
    clearTimeout(pendingPlay?.timer);
    clearTimeout(pendingVolume);
    clearTimeout(hydrateTimer);
    enabled = active;
    transport = canTransport;
    audio = canSetAudio;
    providerChrome = hasProviderChrome;
    state = {};
    previewTime = previewVolume = pendingSeek = pendingPlay = undefined;
    hydrating = false;
    awaitMetadata = newEpisode;
    overlay.toggleAttribute('data-provider-chrome', enabled && providerChrome);
    if (enabled) overlay.dataset.platinumUi = 'custom';
    else delete overlay.dataset.platinumUi;
    waitingForGesture = needsGesture;
    feedback.textContent = needsGesture ? 'Press play in the video to start with sound.' : '';
    sourceControls.classList.toggle('hidden', !enabled || !providerChrome);
    showSourceControls(false);
  }

  function showSourceControls(active) {
    showingSource = active;
    overlay.toggleAttribute('data-source-controls', active);
    sourceControls.setAttribute('aria-pressed', String(active));
    label(sourceControls, active ? 'Show OpenCloud controls' : 'Show source controls', active ? 'rotate-left' : 'sliders');
    render();
  }

  sourceControls.onclick = () => showSourceControls(!showingSource);

  function observe(signal) {
    if (!enabled || !signal) return;
    if (waitingForGesture && signal.paused === false) {
      waitingForGesture = false;
      feedback.textContent = '';
    }
    if (signal.ready && !awaitMetadata) {
      state.ready = true;
      requestState();
    }
    if (awaitMetadata) {
      if (!signal.mediaLoaded) return;
      awaitMetadata = false;
    }
    if (signal.mediaLoaded && !hydrating) {
      hydrating = true;
      hydrateTimer = setTimeout(requestState, 120);
    }
    if (signal.paused != null && pendingPlay?.paused === signal.paused) {
      clearTimeout(pendingPlay.timer);
      pendingPlay = undefined;
      feedback.textContent = '';
    }
    if (signal.position != null && pendingSeek) {
      if (Math.abs(signal.position - pendingSeek.time) <= 2) {
        clearTimeout(pendingSeek.timer);
        clearTimeout(pendingSeek.check);
        pendingSeek = undefined;
        feedback.textContent = '';
      } else {
        const { position, ...other } = signal;
        signal = other;
      }
    }
    const { paused, duration, position, muted, volume } = signal;
    if (paused != null) state.paused = paused;
    if (duration > 0) state.duration = duration;
    if (position != null) state.position = position;
    if (muted != null) state.muted = muted;
    if (volume != null) state.volume = volume;
    render();
  }

  function seek(position) {
    if (!enabled || timeline.disabled || !Number.isFinite(position)) return false;
    const time = Math.max(0, Math.min(state.duration, position));
    clearTimeout(pendingSeek?.timer);
    clearTimeout(pendingSeek?.check);
    previewTime = undefined;
    feedback.textContent = '';
    pendingSeek = { time, timer: setTimeout(() => {
      pendingSeek = undefined;
      send('getCurrentTime');
      render();
      feedback.textContent = 'The player did not confirm the seek. Try again.';
    }, providerChrome ? 6500 : 2200) };
    pendingSeek.check = setTimeout(() => send('getCurrentTime'), 300);
    send('seek', [time]);
    render();
    return true;
  }

  function skip(amount) {
    return seek((pendingSeek?.time ?? state.position) + amount);
  }

  function setPaused(paused) {
    if (!enabled || play.disabled || pendingPlay) return false;
    if (state.paused === paused) return true;
    feedback.textContent = '';
    pendingPlay = { paused, timer: setTimeout(() => {
      pendingPlay = undefined;
      feedback.textContent = 'The player did not confirm the change. Try again.';
      send('getPaused');
    }, providerChrome ? 6500 : 2200) };
    send(paused ? 'pause' : 'play');
    send('getPaused');
    return true;
  }

  function togglePlayback() {
    return setPaused(state.paused === false);
  }

  function toggleMute() {
    if (!enabled || mute.disabled) return false;
    send('setMuted', [!state.muted]);
    send('getMuted');
    return true;
  }

  overlay.querySelector('.player-frame-wrap').addEventListener('click', event => {
    if (event.target !== event.currentTarget || !overlay.hasAttribute('data-direct-playback')) return;
    togglePlayback();
  });
  play.onclick = togglePlayback;
  mute.onclick = toggleMute;
  fullscreen.onclick = onFullscreen;
  timeline.oninput = () => {
    previewTime = Number(timeline.value);
    render();
  };
  timeline.onchange = () => seek(Number(timeline.value));
  timeline.onblur = () => { previewTime = undefined; render(); };
  volumeSlider.oninput = () => {
    previewVolume = Number(volumeSlider.value) / 100;
    setTrack(volumeSlider, previewVolume * 100);
  };
  volumeSlider.onchange = () => {
    const volume = Number(volumeSlider.value) / 100;
    send('setVolume', [volume]);
    if (volume > 0 && state.muted) send('setMuted', [false]);
    clearTimeout(pendingVolume);
    pendingVolume = setTimeout(() => {
      previewVolume = undefined;
      send('getVolume');
      send('getMuted');
      render();
    }, 160);
  };

  return {
    reset, observe, requestState,
    fullscreen(active) {
      fullscreen.setAttribute('aria-pressed', String(active));
      label(fullscreen, active ? 'Exit fullscreen' : 'Enter fullscreen', active ? 'compress' : 'expand');
    },
    handleKey(event, tv = false) {
      if (!enabled || showingSource || event.altKey || event.ctrlKey || event.metaKey) return false;
      const remote = fireRemoteAction(event.key, event.keyCode);
      switch (remote) {
        case 'toggle': return event.repeat || togglePlayback();
        case 'play': return setPaused(false);
        case 'pause': return setPaused(true);
        case 'rewind': return skip(-10);
        case 'forward': return skip(10);
      }
      if (tv && event.target === timeline) {
        if (event.key === 'ArrowLeft') return skip(-10);
        if (event.key === 'ArrowRight') return skip(10);
      }
      if (event.repeat) return false;
      const key = event.key.toLowerCase();
      if (event.target?.closest?.('input, textarea, select, [contenteditable]')) return false;
      if ([' ', 'arrowleft', 'arrowright'].includes(key) && event.target?.closest?.('button, a')) return false;
      switch (key) {
        case ' ': case 'k': return togglePlayback();
        case 'arrowleft': case 'j': return skip(-10);
        case 'arrowright': case 'l': return skip(10);
        case 'm': return toggleMute();
        default: return false;
      }
    }
  };
}
