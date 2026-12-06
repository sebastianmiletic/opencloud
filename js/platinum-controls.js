import { formatPlaybackTime } from './playback-progress.js';

export function initPlatinumControls({ overlay, send, onFullscreen, onSourceControls }) {
  const dock = overlay.querySelector('#platinumControls');
  const find = id => overlay.querySelector(`#${id}`);
  const timeline = find('platinumSeek');
  const elapsed = find('platinumElapsed');
  const durationLabel = find('platinumDuration');
  const play = find('platinumPlay');
  const rewind = find('platinumBackTen');
  const forward = find('platinumForwardTen');
  const volumeSlider = find('platinumVolume');
  const mute = find('platinumMute');
  const fullscreen = find('platinumFullscreen');
  const fallback = find('platinumSourceControls');
  const feedback = find('platinumFeedback');
  let mode = 'off';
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
    const seekable = state.position != null && state.duration > 0;
    timeline.disabled = rewind.disabled = forward.disabled = !seekable;
    timeline.max = max;
    timeline.value = shown;
    elapsed.textContent = formatPlaybackTime(shown);
    durationLabel.textContent = state.duration ? formatPlaybackTime(state.duration) : '–:––';
    if (seekable) timeline.setAttribute('aria-valuetext', `${elapsed.textContent} of ${durationLabel.textContent}`);
    else timeline.removeAttribute('aria-valuetext');
    setTrack(timeline, shown / max * 100);
    play.disabled = state.paused == null && !state.ready;
    label(play, state.paused === false ? 'Pause' : 'Play', state.paused === false ? 'pause' : 'play');
    const volume = previewVolume ?? state.volume ?? 1;
    volumeSlider.disabled = state.volume == null;
    volumeSlider.value = volume * 100;
    setTrack(volumeSlider, volume * 100);
    mute.disabled = state.muted == null;
    label(mute, state.muted ? 'Unmute' : 'Mute', state.muted ? 'volume-xmark' : 'volume-high');
  }

  function requestState() {
    for (const command of ['getPaused', 'getDuration', 'getCurrentTime', 'getVolume', 'getMuted']) send(command);
  }

  function reset(next = mode, { newEpisode = false } = {}) {
    clearTimeout(pendingSeek?.timer);
    clearTimeout(pendingPlay?.timer);
    clearTimeout(pendingVolume);
    clearTimeout(hydrateTimer);
    mode = next;
    state = {};
    previewTime = previewVolume = pendingSeek = pendingPlay = undefined;
    hydrating = false;
    awaitMetadata = newEpisode;
    dock.hidden = mode !== 'custom';
    fallback.hidden = mode === 'off';
    fallback.setAttribute('aria-pressed', String(mode === 'source'));
    label(fallback, mode === 'source' ? 'Use OpenCloud controls' : 'Use source controls');
    if (mode === 'off') delete overlay.dataset.platinumUi;
    else overlay.dataset.platinumUi = mode;
    feedback.textContent = '';
    render();
  }

  function observe(signal) {
    if (mode === 'off' || !signal) return;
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
      if (signal.seeked || Math.abs(signal.position - pendingSeek.time) <= 2) {
        clearTimeout(pendingSeek.timer);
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
    if (mode === 'custom') render();
  }

  function seek(position) {
    if (mode !== 'custom' || timeline.disabled || !Number.isFinite(position)) return false;
    const time = Math.max(0, Math.min(state.duration, position));
    clearTimeout(pendingSeek?.timer);
    previewTime = undefined;
    feedback.textContent = '';
    pendingSeek = { time, timer: setTimeout(() => {
      pendingSeek = undefined;
      send('getCurrentTime');
      render();
      feedback.textContent = 'Seek could not be confirmed. Source controls are available.';
    }, 2200) };
    send('seek', [time]);
    render();
    return true;
  }

  function skip(amount) {
    return seek((pendingSeek?.time ?? state.position) + amount);
  }

  function togglePlayback() {
    if (mode !== 'custom' || play.disabled || pendingPlay) return false;
    const paused = state.paused === false;
    feedback.textContent = '';
    pendingPlay = { paused, timer: setTimeout(() => {
      pendingPlay = undefined;
      feedback.textContent = 'Playback change could not be confirmed. Source controls are available.';
    }, 2200) };
    send(paused ? 'pause' : 'play');
    send('getPaused');
    return true;
  }

  function toggleMute() {
    if (mode !== 'custom' || mute.disabled) return false;
    send('setMuted', [!state.muted]);
    send('getMuted');
    return true;
  }

  play.onclick = togglePlayback;
  rewind.onclick = () => skip(-10);
  forward.onclick = () => skip(10);
  mute.onclick = toggleMute;
  fullscreen.onclick = onFullscreen;
  fallback.onclick = () => onSourceControls(mode !== 'source', state.position, state.duration);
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
    handleKey(event) {
      if (mode !== 'custom' || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return false;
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
