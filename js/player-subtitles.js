import { estimateSubtitleTiming, createCueIndex, parseSubtitles, SUBTITLE_FILE_LIMIT } from './subtitles.js';
import { BROWSER_PLAYBACK, isTrustedProviderEvent, parseProviderEvent } from './provider-playback.js';

const WEB_CLOCK_LIMIT_MS = 5000;
const NATIVE_CLOCK_LIMIT_MS = 850;

async function readSubtitleFile(file) {
  if (file.size > SUBTITLE_FILE_LIMIT) throw new Error('Choose a subtitle file smaller than 2 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes);
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes);
  else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { text = new TextDecoder('windows-1252').decode(bytes); }
  }
  return parseSubtitles(text);
}

export function initPlayerSubtitles({ overlay, getContext, isNative, sendControl }) {
  const button = document.getElementById('playerCaptionsBtn');
  const panel = document.getElementById('playerCaptionsPanel');
  if (!button || !panel) return;
  const status = document.getElementById('playerCaptionsStatus');
  const clockStatus = document.getElementById('playerCaptionsClockStatus');
  const tracksList = document.getElementById('playerCaptionsTracks');
  const fileInput = document.getElementById('playerCaptionsFile');
  const referenceInput = document.getElementById('playerCaptionsReference');
  const fileButton = document.getElementById('playerCaptionsImport');
  const fileControls = document.getElementById('playerCaptionsFileControls');
  const fileName = document.getElementById('playerCaptionsFilename');
  const adjust = document.getElementById('playerCaptionsOffset');
  const auto = document.getElementById('playerCaptionsAuto');
  const caption = document.getElementById('playerCaptionText');
  let context = null;
  let imported = null;
  let enabled = false;
  let tracks = [];
  let clock = null;
  let browserSample = {};
  let mediaKey = '';
  let subscribed = '';
  let timing = { offset: 0, scale: 1 };
  let requestId = 0;
  let syncRequest = 0;
  let syncTimer = null;
  let syncTracks = [];
  let probeTimer = null;
  let animation = null;
  let importId = 0;
  let referenceFileId = 0;
  let referenceTrack = null;

  const isOpen = () => !panel.classList.contains('hidden');
  const requestNative = (type, payload) => {
    if (!context?.targetFrameId || !context.mediaId) return false;
    sendControl(context, type, payload);
    return true;
  };

  function message(value) {
    status.textContent = value;
  }

  function updateControls() {
    fileControls.classList.toggle('hidden', !imported);
    fileName.textContent = imported?.name || '';
    if (document.activeElement !== adjust) adjust.value = timing.offset.toFixed(2);
    auto.disabled = !imported || !isNative() || !tracks.length || Boolean(syncRequest);
    button.classList.toggle('captions-active', enabled || tracks.some(track => track.showing));
    document.getElementById('playerCaptionsOff').disabled = !enabled && !tracks.some(track => track.showing);
    clockStatus.textContent = imported ? (isNative()
      ? (tracks.length ? 'Auto-sync matches dialogue to a provider track.' : 'Auto-sync needs a readable provider track.')
      : (BROWSER_PLAYBACK[context?.provider] ? 'Uses timing reported by this source.' : 'This source does not share playback timing on the web.'))
      : '';
  }

  function renderTracks() {
    const controls = tracks.map(track => {
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.className = 'player-caption-track';
      entry.dataset.track = String(track.index);
      entry.setAttribute('aria-pressed', String(track.showing && !enabled));
      entry.textContent = track.label || track.language || `Track ${track.index + 1}`;
      return entry;
    });
    tracksList.replaceChildren(...controls);
    tracksList.hidden = !controls.length;
    updateControls();
  }

  function clearCaption() {
    if (caption.hidden) return;
    caption.hidden = true;
    caption.textContent = '';
  }

  function draw(now) {
    animation = null;
    if (!enabled || !imported || !context) return;
    const elapsed = clock ? now - clock.at : Infinity;
    const stale = !clock || (clock.running && elapsed > (isNative() ? NATIVE_CLOCK_LIMIT_MS : WEB_CLOCK_LIMIT_MS));
    if (stale || clock.seeking) clearCaption();
    else {
      const current = clock.seconds + (clock.running ? Math.max(0, elapsed) * clock.rate / 1000 : 0);
      const line = imported.lookup((current - timing.offset) / timing.scale);
      if (line !== caption.textContent) caption.textContent = line;
      caption.hidden = !line;
    }
    if (clock?.running && !stale) animation = requestAnimationFrame(draw);
  }

  function renderCaption() {
    if (animation == null) animation = requestAnimationFrame(draw);
  }

  function clearSyncRequest() {
    clearTimeout(syncTimer);
    syncTimer = null;
    syncRequest = 0;
  }

  function stopSync() {
    clearSyncRequest();
    syncTracks = [];
  }

  function trySyncTrack() {
    clearSyncRequest();
    const track = syncTracks.shift();
    if (track == null) {
      message('Could not verify a match. Choose a matching track or adjust the timing.');
      updateControls();
      return;
    }
    syncRequest = ++requestId;
    if (!requestNative('subtitle-reference', { track, requestId: syncRequest })) {
      stopSync();
      message('Start the video before syncing subtitles.');
      updateControls();
      return;
    }
    syncTimer = setTimeout(trySyncTrack, 3900);
    updateControls();
  }

  function resetTrackState() {
    tracks = [];
    referenceTrack = null;
    clock = null;
    browserSample = {};
    mediaKey = '';
    subscribed = '';
    stopSync();
    referenceFileId++;
    clearCaption();
  }

  function checkContext() {
    const next = getContext();
    if (next?.key !== context?.key || next?.epoch !== context?.epoch) {
      const sameTitle = next && context?.key === next.key;
      resetTrackState();
      timing = { offset: 0, scale: 1 };
      if (!sameTitle) {
        imported = null;
        enabled = false;
        importId++;
      }
      context = next;
      renderTracks();
      if (isOpen()) probe();
    } else context = next;
    if (!context) return;
    const identity = context.targetFrameId && context.mediaId ? `${context.targetFrameId}:${context.mediaId}` : '';
    if (identity && identity !== mediaKey) {
      if (mediaKey) {
        resetTrackState();
        timing = { offset: 0, scale: 1 };
        renderTracks();
      }
      mediaKey = identity;
      if (isOpen()) probe();
    }
    if (enabled && caption.hidden) renderCaption();
    if (isNative() && enabled && identity && subscribed !== identity && requestNative('subtitle-subscribe', { enabled: true })) {
      subscribed = identity;
    }
  }

  function probe() {
    if (isNative()) {
      if (requestNative('subtitle-probe', { requestId: ++requestId })) {
        if (!tracks.length) message('Checking for provider captions…');
      } else if (!enabled) message('Start playback to check for provider captions.');
    } else if (!enabled) message('Use the source’s CC controls for built-in captions.');
  }

  function setOpen(open, restoreFocus = false) {
    if (open === isOpen()) return;
    panel.classList.toggle('hidden', !open);
    button.setAttribute('aria-expanded', String(open));
    overlay.classList.toggle('captions-menu-open', open);
    clearInterval(probeTimer);
    if (open) {
      checkContext();
      probe();
      if (isNative()) probeTimer = setInterval(probe, 1800);
      panel.querySelector('button')?.focus();
    } else if (restoreFocus) button.focus();
  }

  function turnOffFile() {
    stopSync();
    requestNative('subtitle-subscribe', { enabled: false });
    enabled = false;
    subscribed = '';
    clearCaption();
    updateControls();
  }

  function enableFile() {
    if (!imported) return;
    referenceTrack ??= tracks.find(track => track.showing)?.index ?? tracks[0]?.index ?? null;
    enabled = true;
    requestNative('subtitle-select', { track: -1, requestId: ++requestId });
    checkContext();
    renderCaption();
    updateControls();
  }

  function onNative(event) {
    if (!isNative()) return;
    checkContext();
    const detail = event.detail;
    if (!context || detail?.rootFrameCurrent !== true ||
        detail.sessionKey !== context.key || detail.frameId !== context.targetFrameId) return;
    if (detail.type === 'subtitle-clock' && detail.sample?.mediaId === context.mediaId) {
      const sample = detail.sample;
      if (!Number.isFinite(sample.seconds) || !Number.isFinite(sample.durationSeconds)) {
        clock = null;
        clearCaption();
        return;
      }
      clock = {
        seconds: sample.seconds, at: performance.now(), rate: sample.rate > 0 ? sample.rate : 1,
        seeking: sample.seeking || sample.ended,
        running: !sample.paused && !sample.seeking && sample.readyState >= 3 && detail.eventName !== 'waiting'
      };
      renderCaption();
    }
    if (detail.mediaId !== context.mediaId) return;
    if (detail.type === 'subtitle-tracks' && detail.requestId === requestId && Array.isArray(detail.tracks)) {
      const next = detail.tracks.slice(0, 80).filter(track => Number.isInteger(track?.index) && track.index >= 0 &&
        typeof track.label === 'string' && typeof track.language === 'string');
      if (JSON.stringify(next) !== JSON.stringify(tracks)) {
        tracks = next;
        renderTracks();
      }
      if (!enabled) message(tracks.length ? 'Choose a provider track or import a file.' : 'The provider hasn’t exposed a readable caption track.');
    }
    if (detail.type === 'subtitle-reference' && syncRequest && detail.requestId === syncRequest) {
      const reference = Array.isArray(detail.cues) ? detail.cues.slice(0, 3000).filter(cue =>
        Number.isFinite(cue?.start) && typeof cue.text === 'string' && cue.text.length <= 300) : [];
      const result = imported && estimateSubtitleTiming(imported.cues, reference);
      if (result) applySync(result);
      else trySyncTrack();
      updateControls();
    }
  }

  function onBrowser(event) {
    if (isNative()) return;
    checkContext();
    if (!context) return;
    const options = { providerKey: context.provider, frameWindow: context.frame.contentWindow, context: context.playback };
    if (context.provider === 'platinum' && event.data?.type === 'cinesrc:ratechange' &&
        isTrustedProviderEvent(event, options) && Number.isFinite(event.data.playbackRate) && event.data.playbackRate > 0) {
      browserSample.rate = event.data.playbackRate;
      if (clock) {
        const now = performance.now();
        const elapsed = now - clock.at;
        if (clock.running && elapsed < WEB_CLOCK_LIMIT_MS) clock.seconds += elapsed * clock.rate / 1000;
        if (elapsed < WEB_CLOCK_LIMIT_MS) clock.at = now;
        clock.rate = browserSample.rate;
      }
      return;
    }
    const parsed = parseProviderEvent(event, options, browserSample);
    if (!parsed) return;
    if (parsed.kind === 'metadata') {
      browserSample.durationSeconds = parsed.durationSeconds;
    } else if (parsed.kind === 'progress' && parsed.eventName !== 'checkpoint') {
      const { sample, eventName } = parsed;
      const advanced = sample.seconds !== browserSample.seconds;
      browserSample = { ...browserSample, ...sample };
      clock = {
        seconds: sample.seconds, at: performance.now(), rate: browserSample.rate || 1,
        seeking: eventName === 'seeking' || eventName === 'ended',
        running: eventName === 'playing' || (eventName === 'timeupdate' && advanced)
      };
      if (enabled) renderCaption();
    }
  }

  button.addEventListener('click', () => setOpen(!isOpen(), isOpen()));
  document.getElementById('playerCaptionsClose').addEventListener('click', () => setOpen(false, true));
  document.getElementById('playerCaptionsOff').addEventListener('click', () => {
    turnOffFile();
    requestNative('subtitle-select', { track: -1, requestId: ++requestId });
    message('Captions off.');
  });
  document.addEventListener('pointerdown', event => {
    if (isOpen() && !panel.contains(event.target) && !button.contains(event.target)) setOpen(false);
  });
  tracksList.addEventListener('click', event => {
    const track = event.target.closest('[data-track]');
    if (!track) return;
    turnOffFile();
    referenceTrack = Number(track.dataset.track);
    requestNative('subtitle-select', { track: referenceTrack, requestId: ++requestId });
  });
  fileButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    const id = ++importId;
    try {
      const cues = await readSubtitleFile(file);
      if (id !== importId || !getContext()) return;
      stopSync();
      imported = { name: file.name, cues, lookup: createCueIndex(cues) };
      timing = { offset: 0, scale: 1 };
      enableFile();
      message('Subtitle file selected.');
    } catch (error) {
      if (id === importId) message(error.message || 'Could not read the file.');
    }
  });
  function applySync(result) {
    stopSync();
    timing = result;
    enableFile();
    message(`Synced using ${result.matched} cues · ${Math.round(result.p95 * 1000)} ms match error`);
  }

  document.getElementById('playerCaptionsReferenceBtn').addEventListener('click', () => referenceInput.click());
  referenceInput.addEventListener('change', async () => {
    const file = referenceInput.files?.[0];
    referenceInput.value = '';
    if (!file || !imported) return;
    const targetFile = imported;
    const id = ++referenceFileId;
    stopSync();
    try {
      const reference = await readSubtitleFile(file);
      if (id !== referenceFileId || targetFile !== imported) return;
      const result = estimateSubtitleTiming(imported.cues, reference);
      if (result) applySync(result);
      else message('Could not verify a match with the reference file.');
    } catch (error) {
      if (id === referenceFileId) message(error.message || 'Could not read the reference file.');
    }
  });
  document.getElementById('playerCaptionsUseFile').addEventListener('click', enableFile);
  fileControls.addEventListener('click', event => {
    const step = event.target.closest('[data-caption-shift]')?.dataset.captionShift;
    if (step == null) return;
    stopSync();
    timing = step === 'reset' ? { offset: 0, scale: 1 }
      : { ...timing, offset: Math.max(-1200, Math.min(1200, timing.offset + Number(step))) };
    renderCaption();
    updateControls();
  });
  adjust.addEventListener('change', () => {
    stopSync();
    if (Number.isFinite(adjust.valueAsNumber)) {
      timing.offset = Math.max(-1200, Math.min(1200, adjust.valueAsNumber));
    }
    adjust.value = timing.offset.toFixed(2);
    renderCaption();
    updateControls();
  });
  auto.addEventListener('click', () => {
    const english = tracks.filter(track => /^en(?:-|$)/i.test(track.language) || /english/i.test(track.label));
    syncTracks = [...new Set([referenceTrack, tracks.find(track => track.showing)?.index,
      ...english.map(track => track.index), ...tracks.map(track => track.index)].filter(index => index != null))].slice(0, 4);
    message('Matching subtitle dialogue…');
    trySyncTrack();
  });

  const observer = new MutationObserver(checkContext);
  observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });
  observer.observe(overlay.querySelector('.player-frame-wrap'), { childList: true });
  window.addEventListener('message', onBrowser);
  window.addEventListener('opencloud:player-frame-input', onNative);
  window.addEventListener('opencloud:player-closed', () => {
    setOpen(false);
    checkContext();
  });
  return { close: setOpen, isOpen };
}
