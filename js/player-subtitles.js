import { estimateSubtitleTiming, createCueIndex, parseSubtitles, SUBTITLE_FILE_LIMIT } from './subtitles.js';
import { BROWSER_PLAYBACK, cinesrcCommand, isTrustedProviderEvent, parseProviderEvent } from './provider-playback.js';
import { BASE_URL, getSettings } from './config.js';
import { fetchWithAuth } from './api.js';
import { findCatalogSubtitles, loadCatalogSubtitle } from './subtitle-catalog.js';
import { preferredSubtitleTrack, subtitleLanguage, subtitleLanguageName, subtitleTrackScore } from './subtitle-preferences.js';

const flagCountries = {
  ar: 'sa', bg: 'bg', bn: 'bd', ca: 'es', cs: 'cz', da: 'dk', de: 'de', el: 'gr',
  en: 'gb', es: 'es', 'es-419': 'mx', et: 'ee', fa: 'ir', fi: 'fi', fil: 'ph', fr: 'fr',
  he: 'il', hi: 'in', hr: 'hr', hu: 'hu', id: 'id', is: 'is', it: 'it', ja: 'jp', ko: 'kr',
  lt: 'lt', lv: 'lv', ms: 'my', nl: 'nl', no: 'no', pl: 'pl', pt: 'pt', 'pt-BR': 'br',
  ro: 'ro', ru: 'ru', sk: 'sk', sl: 'si', sr: 'rs', sv: 'se', ta: 'in', te: 'in', th: 'th',
  tr: 'tr', uk: 'ua', ur: 'pk', vi: 'vn', zh: 'cn', 'zh-Hans': 'cn', 'zh-Hant': 'tw'
};

function addFlag(button, language) {
  const region = String(language).match(/[-_]([a-z]{2})$/i)?.[1].toLowerCase();
  const country = region && (['us', 'au', 'ca'].includes(region) || Object.values(flagCountries).includes(region))
    ? region : flagCountries[subtitleLanguage(language, button.textContent)];
  if (button.dataset.flag === (country || '')) return;
  button.dataset.flag = country || '';
  button.querySelector('img')?.remove();
  if (!country) return;
  const img = document.createElement('img');
  img.alt = '';
  img.src = new URL(`./flags/${country}.svg`, import.meta.url).href;
  button.prepend(img);
}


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

export function initPlayerSubtitles({ overlay, getContext, isNative, isFireTV, sendControl }) {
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
  const offButton = document.getElementById('playerCaptionsOff');
  const defaultButton = document.getElementById('playerCaptionsDefault');
  const findButton = document.getElementById('playerCaptionsFind');
  const onlinePanel = document.getElementById('playerCaptionsOnline');
  const languageSelect = document.getElementById('playerCaptionsLanguage');
  const searchStatus = document.getElementById('playerCaptionsSearchStatus');
  const versions = document.getElementById('playerCaptionsVersions');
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
  let trackRequest = 0;
  let syncRequest = 0;
  let syncTimer = null;
  let syncTracks = [];
  let probeTimer = null;
  let webClockTimer = null;
  let animation = null;
  let importId = 0;
  let referenceFileId = 0;
  let referenceTrack = null;
  let preference = getSettings();
  let manualChoice = '';
  let appliedDefault = false;
  let nextProbeAt = 0;
  let trackMisses = 0;
  let catalog = null;
  let lookup = null;
  let selection = null;
  let selectedCatalogTrack = null;
  let fireMediaId = '';
  let fireFrame = null;

  const isOpen = () => !panel.classList.contains('hidden');
  const hasTrackControl = () => isNative() || isFireTV;
  const supportsFile = () => Boolean(context && (hasTrackControl() || context.provider === 'febbox' || BROWSER_PLAYBACK[context.provider]));
  const compact = !hasTrackControl();
  panel.classList.toggle('language-only', compact);
  let languageRequest = 0;
  const requestNative = (type, payload) => {
    if (!context?.targetFrameId || !context.mediaId) return false;
    sendControl(context, type, payload);
    return true;
  };

  function message(value) {
    status.textContent = value;
    if (compact) status.hidden = !/could not|unavailable|not share|source’s CC menu for this video/i.test(value);
  }

  function updateControls() {
    fileControls.classList.toggle('hidden', !imported);
    fileName.textContent = imported?.name || '';
    if (document.activeElement !== adjust) adjust.value = timing.offset.toFixed(2);
    auto.disabled = !imported || !isNative() || !tracks.length || Boolean(syncRequest);
    button.classList.toggle('captions-active', enabled || tracks.some(track => track.showing));
    offButton.disabled = !hasTrackControl() && !enabled && !selection && !lookup && preference.subtitleLanguage === 'source';
    offButton.setAttribute('aria-pressed', String(manualChoice === 'off'));
    defaultButton.hidden = !manualChoice;
    if (compact) {
      for (const item of versions.children) {
        const active = enabled ? selectedCatalogTrack?.language : 'off';
        item.setAttribute('aria-pressed', String(item.dataset.language === active));
        item.classList.toggle('pending', Boolean(selection && item.dataset.language === languageSelect.value));
      }
    }
    const supported = supportsFile();
    findButton.disabled = !supported;
    fileButton.disabled = !supported;
    clockStatus.textContent = imported ? (isNative()
      ? (tracks.length ? 'Auto-sync matches dialogue to a provider track.' : 'Auto-sync needs a readable provider track.')
      : (BROWSER_PLAYBACK[context?.provider] ? 'Uses timing reported by this source.' : 'This source does not share playback timing on the web.'))
      : '';
  }

  function renderTracks() {
    const focusedTrack = tracksList.contains(document.activeElement) ? document.activeElement.dataset.track : null;
    const existing = new Map([...tracksList.children].map(entry => [entry.dataset.track, entry]));
    const controls = tracks.map((track, position) => {
      const key = String(track.index);
      const entry = existing.get(key) || document.createElement('button');
      existing.delete(key);
      entry.type = 'button';
      entry.className = 'player-caption-track';
      entry.dataset.track = key;
      entry.setAttribute('aria-pressed', String(track.showing && !enabled));
      const label = track.label || (track.language && subtitleLanguageName(subtitleLanguage(track.language))) ||
        `Track ${track.index + 1}`;
      if (entry.textContent !== label) {
        entry.textContent = label;
        delete entry.dataset.flag;
      }
      addFlag(entry, track.language);
      if (tracksList.children[position] !== entry) tracksList.insertBefore(entry, tracksList.children[position] || null);
      return entry;
    });
    existing.forEach(entry => entry.remove());
    tracksList.hidden = !controls.length;
    if (focusedTrack && !controls.some(entry => entry.dataset.track === focusedTrack)) defaultButton.hidden ? offButton.focus() : defaultButton.focus();
    if (isFireTV) overlay.dataset.subtitleTracks = JSON.stringify(tracks);
    updateControls();
  }

  function clearCaption() {
    if (caption.hidden) return;
    caption.hidden = true;
    caption.textContent = '';
  }

  function draw(now) {
    animation = null;
    if (!enabled || !imported || !context || isFireTV) return;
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
    clearInterval(webClockTimer);
    webClockTimer = null;
    tracks = [];
    referenceTrack = null;
    clock = null;
    browserSample = {};
    mediaKey = '';
    subscribed = '';
    trackRequest = 0;
    nextProbeAt = 0;
    trackMisses = 0;
    appliedDefault = false;
    stopSync();
    referenceFileId++;
    clearCaption();
  }

  function checkContext() {
    let next = getContext();
    if (isFireTV) {
      if (next?.frame !== fireFrame) {
        fireMediaId = '';
        fireFrame = next?.frame;
      }
      if (next && fireMediaId) next = { ...next, targetFrameId: 'fire-tv', mediaId: fireMediaId };
    }
    if (next?.key !== context?.key || next?.epoch !== context?.epoch) {
      const sameTitle = next && context?.key === next.key;
      resetTrackState();
      timing = { offset: 0, scale: 1 };
      languageRequest++;
      if (!sameTitle) {
        searchStatus.textContent = '';
        message('');
        lookup?.abort();
        lookup = null;
        catalog = null;
        selectedCatalogTrack = null;
        manualChoice = '';
        preference = getSettings();
        onlinePanel.hidden = true;
        delete overlay.dataset.subtitleCatalog;
        findButton.setAttribute('aria-expanded', 'false');
        renderCatalog();
        imported = null;
        enabled = false;
        importId++;
      } else if (manualChoice === 'provider') {
        manualChoice = '';
      }
      selection?.abort();
      selection = null;
      context = next;
      renderTracks();
      if (context && isOpen() && supportsFile()) showCatalog();
      if (context && !isNative() && !isFireTV) void applyDefault();
      if (context && enabled) startBrowserClock();
    } else context = next;
    if (!context) return;
    const identity = context.targetFrameId && context.mediaId ? `${context.targetFrameId}:${context.mediaId}` : '';
    if (identity && identity !== mediaKey) {
      if (mediaKey) {
        resetTrackState();
        timing = { offset: 0, scale: 1 };
        if (manualChoice === 'provider') manualChoice = '';
        renderTracks();
      }
      mediaKey = identity;
      if (isOpen() || isFireTV || preference.subtitleLanguage !== 'source' || manualChoice === 'off') probe();
      if (isFireTV && enabled) sendFireCues();
    }
    if (enabled && caption.hidden) renderCaption();
    if (isNative() && enabled && identity && subscribed !== identity && requestNative('subtitle-subscribe', { enabled: true })) {
      subscribed = identity;
    }
  }

  function probe() {
    if (hasTrackControl()) {
      nextProbeAt = performance.now() + 1500;
      if (requestNative('subtitle-probe', { requestId: ++requestId })) {
        trackRequest = requestId;
        if (!tracks.length) message('Checking for provider captions…');
      } else if (!enabled) message('Start playback to check for provider captions.');
    } else if (!enabled) {
      message(supportsFile() ? 'Find or import subtitles here. Built-in tracks are in the source’s CC menu.'
        : 'Use the source’s CC menu for this video.');
    }
  }

  function setOpen(open, restoreFocus = false) {
    if (open === isOpen()) return;
    panel.classList.toggle('hidden', !open);
    button.setAttribute('aria-expanded', String(open));
    clearInterval(probeTimer);
    if (open) {
      checkContext();
      if (compact && !versions.children.length) renderVersions();
      probe();
      if (supportsFile()) showCatalog();
      if (hasTrackControl()) probeTimer = setInterval(probe, 1800);
      panel.querySelector('button')?.focus();
    } else if (restoreFocus) button.focus();
  }

  function requestBrowserClock() {
    if (!context || context.provider !== 'platinum' || isNative() || isFireTV) return;
    const target = context.frame.contentWindow;
    for (const command of ['getDuration', 'getPaused', 'getCurrentTime']) {
      target?.postMessage(cinesrcCommand(command), BROWSER_PLAYBACK.platinum.origins[0]);
    }
  }

  function startBrowserClock() {
    clearInterval(webClockTimer);
    webClockTimer = null;
    if (!enabled || !context || context.provider !== 'platinum' || isNative() || isFireTV) return;
    requestBrowserClock();
    webClockTimer = setInterval(requestBrowserClock, 1000);
  }

  function turnOffFile() {
    clearInterval(webClockTimer);
    webClockTimer = null;
    stopSync();
    if (isFireTV && enabled) requestNative('subtitle-clear-file');
    if (isNative() && enabled) requestNative('subtitle-subscribe', { enabled: false });
    enabled = false;
    subscribed = '';
    clearCaption();
    for (const entry of versions.children) entry.setAttribute('aria-pressed', 'false');
    updateControls();
  }

  function enableFile() {
    if (!imported) return;
    referenceTrack ??= tracks.find(track => track.showing)?.index ?? tracks[0]?.index ?? null;
    enabled = true;
    if (isFireTV) sendFireCues();
    else selectProviderTrack(-1);
    checkContext();
    startBrowserClock();
    renderCaption();
    updateControls();
  }

  function selectProviderTrack(track) {
    if (requestNative('subtitle-select', { track, requestId: ++requestId })) trackRequest = requestId;
  }

  function sendFireCues() {
    if (!imported) return;
    requestNative('subtitle-cues', {
      cues: imported.cues, offset: timing.offset, scale: timing.scale,
      size: getSettings().subtitleSize
    });
  }

  async function chooseLanguage(language) {
    const ticket = ++languageRequest;
    if (language === 'off') return setOff();
    languageSelect.value = language;
    manualChoice = 'file';
    const candidates = (catalog || []).filter(track => track.language === language && !track.forced)
      .sort((a, b) => subtitleTrackScore(b, language, preference.subtitleSDH) -
        subtitleTrackScore(a, language, preference.subtitleSDH));
    for (const candidate of candidates.slice(0, 3)) {
      if (await useCatalogTrack(candidate, true)) return;
      if (ticket !== languageRequest) return;
    }
    message('Could not load this language. Try another.');
  }

  function renderVersions() {
    if (compact) {
      const options = [['off', 'Off'], ...Array.from(languageSelect.options, option => [option.value, option.text])];
      versions.replaceChildren(...options.map(([language, label]) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'player-caption-track';
        item.dataset.language = language;
        item.textContent = label;
        addFlag(item, language);
        item.addEventListener('click', () => void chooseLanguage(language));
        return item;
      }));
      updateControls();
      return;
    }
    const language = languageSelect.value;
    const matching = (catalog || []).filter(track => (track.language || 'und') === language)
      .sort((a, b) => subtitleTrackScore(b, language, preference.subtitleSDH) -
        subtitleTrackScore(a, language, preference.subtitleSDH));
    versions.replaceChildren(...matching.map((track, index) => {
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.className = 'player-caption-track';
      entry.textContent = [track.name || `Version ${index + 1}`, track.sdh && 'SDH', track.forced && 'Forced']
        .filter(Boolean).join(' · ');
      addFlag(entry, language);
      entry.dataset.subtitleFile = track.file;
      entry.setAttribute('aria-pressed', String(track === selectedCatalogTrack && enabled));
      entry.addEventListener('click', () => void useCatalogTrack(track));
      return entry;
    }));
  }

  function renderCatalog() {
    const labels = new Map((catalog || []).filter(t => !compact || (t.language && !t.forced)).map(track => [track.language || 'und', track.label]));
    const previous = languageSelect.value;
    const preferred = preferredSubtitleTrack(catalog || [], preference.subtitleLanguage, preference.subtitleSDH);
    languageSelect.replaceChildren(...[...labels].sort((a, b) => Number(b[0] === 'en') - Number(a[0] === 'en') || a[1].localeCompare(b[1]))
      .map(([code, name]) => new Option(name, code)));
    if (labels.has(previous)) languageSelect.value = previous;
    else if (preferred) languageSelect.value = preferred.language;
    else if (labels.has('en')) languageSelect.value = 'en';
    languageSelect.disabled = !labels.size;
    renderVersions();
  }

  function showCatalog() {
    onlinePanel.hidden = false;
    findButton.setAttribute('aria-expanded', 'true');
    void loadCatalog();
  }

  async function loadCatalog() {
    if (catalog) return catalog;
    if (lookup) return lookup.promise;
    if (!supportsFile()) return [];
    const request = new AbortController();
    lookup = request;
    const playback = context.playback;
    const { type, id } = playback;
    const timeout = setTimeout(() => request.abort(), 12000);
    searchStatus.textContent = 'Loading languages…';
    request.promise = fetchWithAuth(`${BASE_URL}/${type}/${encodeURIComponent(id)}/external_ids`, { signal: request.signal })
      .then(metadata => findCatalogSubtitles(metadata.imdb_id, playback, request.signal))
      .then(results => {
        if (lookup !== request) return [];
        catalog = results;
        renderCatalog();
        searchStatus.textContent = results.length ? 'Choose a language and version. Source CC tracks may also be available in the player.'
          : 'No catalog tracks for this title. Try importing a subtitle file.';
        if (compact) searchStatus.textContent = languageSelect.options.length ? '' : 'No subtitles found.';
        return results;
      }).catch(() => {
        if (lookup === request) searchStatus.textContent = 'Subtitles unavailable. Reopen to retry.';
        return [];
      }).finally(() => {
        clearTimeout(timeout);
        if (lookup === request) lookup = null;
        updateControls();
      });
    updateControls();
    return request.promise;
  }

  function cancelSelection() {
    selection?.abort();
    selection = null;
  }

  async function useCatalogTrack(track, automatic = false) {
    if (!automatic) manualChoice = 'file';
    importId++;
    cancelSelection();
    const request = new AbortController();
    selection = request;
    const timeout = setTimeout(() => request.abort(), 12000);
    if (!automatic || isOpen()) message(`Loading ${track.label} subtitles…`);
    updateControls();
    try {
      const cues = await loadCatalogSubtitle(track, request.signal);
      if (selection !== request) return false;
      imported = { name: [track.label, track.name].filter(Boolean).join(' · '), cues, lookup: createCueIndex(cues) };
      selectedCatalogTrack = track;
      timing = { offset: 0, scale: 1 };
      enableFile();
      if (!compact) for (const entry of versions.children) entry.setAttribute('aria-pressed', String(entry.dataset.subtitleFile === track.file));
      message(`${track.label} subtitles selected.`);
      return true;
    } catch (_) {
      if (selection === request && !automatic) message('Could not load this version. Choose another version or import a file.');
      return false;
    } finally {
      clearTimeout(timeout);
      if (selection === request) selection = null;
      updateControls();
    }
  }

  async function applyDefault() {
    if (!context || appliedDefault || manualChoice || enabled) return;
    const language = preference.subtitleLanguage;
    if (language === 'source') return;
    if (language === 'off') {
      if (tracks.some(track => track.showing)) selectProviderTrack(-1);
      return;
    }
    const best = preferredSubtitleTrack(tracks, language, preference.subtitleSDH);
    if (best) {
      appliedDefault = true;
      if (!best.showing) selectProviderTrack(best.index);
      return;
    }
    if (hasTrackControl() && trackMisses < 3) return;
    if (!supportsFile()) return;
    appliedDefault = true;
    const session = context;
    const results = await loadCatalog();
    if (context?.key !== session.key || context?.epoch !== session.epoch || manualChoice || enabled) return;
    // If native tracks appeared during lookup, favor the one synchronized to the video.
    const builtIn = preferredSubtitleTrack(tracks, language, preference.subtitleSDH);
    if (builtIn) {
      if (!builtIn.showing) selectProviderTrack(builtIn.index);
      return;
    }
    const candidates = results.filter(track => subtitleTrackScore(track, language, preference.subtitleSDH) > 0)
      .sort((a, b) => subtitleTrackScore(b, language, preference.subtitleSDH) -
        subtitleTrackScore(a, language, preference.subtitleSDH));
    for (const track of candidates.slice(0, 3)) {
      if (await useCatalogTrack(track, true)) return;
      if (context?.key !== session.key || context?.epoch !== session.epoch || manualChoice || enabled) return;
    }
    if (isOpen()) message(`No ${subtitleLanguageName(language)} subtitles could be loaded. Try another language or import a file.`);
  }

  function onNative(event) {
    if (!hasTrackControl()) return;
    checkContext();
    const detail = event.detail;
    if (!context || detail?.rootFrameCurrent !== true ||
        detail.sessionKey !== context.key || detail.frameId !== context.targetFrameId) return;
    if (detail.type === 'playback-progress' && detail.sample?.mediaId === context.mediaId &&
        !appliedDefault && performance.now() >= nextProbeAt &&
        (isOpen() || preference.subtitleLanguage !== 'source' || manualChoice === 'off')) probe();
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
    if (detail.type === 'subtitle-tracks' && detail.requestId === trackRequest && Array.isArray(detail.tracks)) {
      const next = detail.tracks.slice(0, 80).filter(track => Number.isInteger(track?.index) && track.index >= 0 &&
        typeof track.label === 'string' && typeof track.language === 'string');
      if (JSON.stringify(next) !== JSON.stringify(tracks)) {
        tracks = next;
        renderTracks();
      }
      if (!enabled) message(tracks.length ? 'Choose a provider track or import a file.' : 'The provider hasn’t exposed a readable caption track.');
      trackMisses++;
      void applyDefault();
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
    if (isFireTV && event.data?.channel === 'opencloud:fire-subtitles' && isTrustedProviderEvent(event, options)) {
      const { type, mediaId, requestId: replyId, tracks: replyTracks } = event.data;
      if (typeof mediaId !== 'string' || !/^\d{1,30}$/.test(mediaId)) return;
      if (type === 'ready' || type === 'tick') {
        if (fireMediaId && fireMediaId !== mediaId && type !== 'ready') return;
        fireMediaId = mediaId;
        checkContext();
        if (!appliedDefault && performance.now() >= nextProbeAt &&
            (preference.subtitleLanguage !== 'source' || manualChoice === 'off')) probe();
      } else if (type === 'tracks') {
        onNative({ detail: { type: 'subtitle-tracks', rootFrameCurrent: true, sessionKey: context.key,
          frameId: 'fire-tv', mediaId, requestId: replyId, tracks: replyTracks } });
      }
      return;
    }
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
    if (context.provider === 'platinum' && isTrustedProviderEvent(event, options) &&
        event.data?.type === 'cinesrc:response' && event.data.command === 'getPaused' &&
        typeof event.data.result === 'boolean') {
      browserSample.paused = event.data.result;
      // A pause reply alone cannot establish a new playback position.
      if (clock && clock.running === browserSample.paused && performance.now() - clock.at < WEB_CLOCK_LIMIT_MS) {
        const now = performance.now();
        if (clock.running) clock.seconds += (now - clock.at) * clock.rate / 1000;
        clock.at = now;
        clock.running = !browserSample.paused;
        if (enabled) renderCaption();
      }
      return;
    }
    const parsed = parseProviderEvent(event, options, browserSample);
    if (!parsed) return;
    if (parsed.kind === 'metadata') {
      browserSample.durationSeconds = parsed.durationSeconds;
    } else if (parsed.kind === 'progress') {
      const { sample, eventName } = parsed;
      const advanced = sample.seconds !== browserSample.seconds;
      browserSample = { ...browserSample, ...sample };
      if (eventName === 'pause' || eventName === 'ended') browserSample.paused = true;
      if (eventName === 'playing' || (eventName === 'timeupdate' && advanced)) browserSample.paused = false;
      if (eventName === 'checkpoint' && advanced && browserSample.paused == null) browserSample.paused = false;
      const stalled = !advanced && (eventName === 'checkpoint' || eventName === 'timeupdate');
      clock = {
        seconds: sample.seconds, at: performance.now(), rate: browserSample.rate || 1,
        seeking: eventName === 'seeking' || eventName === 'ended',
        running: eventName === 'playing' || (!stalled && (eventName === 'timeupdate' || eventName === 'checkpoint' || eventName === 'seeked') && browserSample.paused === false)
      };
      if (enabled) renderCaption();
    }
  }

  button.addEventListener('click', () => setOpen(!isOpen(), isOpen()));
  document.getElementById('playerCaptionsClose').addEventListener('click', () => setOpen(false, true));
  function setOff() {
    languageRequest++;
    manualChoice = 'off';
    importId++;
    cancelSelection();
    turnOffFile();
    selectProviderTrack(-1);
    updateControls();
    message(hasTrackControl() ? 'Captions off.' : 'OpenCloud subtitles off. Use the source’s CC menu for built-in captions.');
  }
  offButton.addEventListener('click', setOff);
  function useDefault() {
    manualChoice = '';
    importId++;
    cancelSelection();
    turnOffFile();
    preference = getSettings();
    appliedDefault = false;
    if (preference.subtitleLanguage === 'source') {
      if (requestNative('subtitle-default', { requestId: ++requestId })) trackRequest = requestId;
      else probe();
    } else void applyDefault();
    updateControls();
  }
  defaultButton.addEventListener('click', useDefault);
  findButton.addEventListener('click', () => {
    onlinePanel.hidden = !onlinePanel.hidden;
    findButton.setAttribute('aria-expanded', String(!onlinePanel.hidden));
    if (!onlinePanel.hidden) void loadCatalog();
  });
  languageSelect.addEventListener('change', renderVersions);
  document.addEventListener('pointerdown', event => {
    if (isOpen() && !panel.contains(event.target) && !button.contains(event.target)) setOpen(false);
  });
  tracksList.addEventListener('click', event => {
    const track = event.target.closest('[data-track]');
    if (!track) return;
    chooseProviderTrack(Number(track.dataset.track));
  });
  function chooseProviderTrack(index) {
    manualChoice = 'provider';
    importId++;
    cancelSelection();
    turnOffFile();
    referenceTrack = index;
    selectProviderTrack(index);
  }
  fileButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    manualChoice = 'file';
    cancelSelection();
    const id = ++importId;
    try {
      const cues = await readSubtitleFile(file);
      if (id !== importId || !getContext()) return;
      stopSync();
      selectedCatalogTrack = null;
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
  document.getElementById('playerCaptionsUseFile').addEventListener('click', () => {
    manualChoice = 'file';
    cancelSelection();
    enableFile();
  });
  fileControls.addEventListener('click', event => {
    const step = event.target.closest('[data-caption-shift]')?.dataset.captionShift;
    if (step == null) return;
    stopSync();
    timing = step === 'reset' ? { offset: 0, scale: 1 }
      : { ...timing, offset: Math.max(-1200, Math.min(1200, timing.offset + Number(step))) };
    renderCaption();
    if (isFireTV && enabled) sendFireCues();
    updateControls();
  });
  adjust.addEventListener('change', () => {
    stopSync();
    if (Number.isFinite(adjust.valueAsNumber)) {
      timing.offset = Math.max(-1200, Math.min(1200, adjust.valueAsNumber));
    }
    adjust.value = timing.offset.toFixed(2);
    renderCaption();
    if (isFireTV && enabled) sendFireCues();
    updateControls();
  });
  auto.addEventListener('click', () => {
    const language = selectedCatalogTrack?.language || preference.subtitleLanguage;
    const matching = tracks.filter(track => subtitleTrackScore(track, language) > 0);
    syncTracks = [...new Set([...matching.map(track => track.index), referenceTrack,
      tracks.find(track => track.showing)?.index, ...tracks.map(track => track.index)].filter(index => index != null))].slice(0, 4);
    message('Matching subtitle dialogue…');
    trySyncTrack();
  });

  const observer = new MutationObserver(checkContext);
  observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });
  observer.observe(overlay.querySelector('.player-frame-wrap'), { childList: true });
  window.addEventListener('message', onBrowser);
  window.addEventListener('opencloud:player-frame-input', onNative);
  if (isFireTV) overlay.addEventListener('opencloud:fire-subtitles', event => {
    checkContext();
    if (!context) return;
    if (event.detail === 'off') setOff();
    else if (event.detail === 'default') useDefault();
    else if (event.detail === 'catalog') {
      const { key, epoch } = context;
      void loadCatalog().then(results => {
        if (context?.key !== key || context?.epoch !== epoch) return;
        overlay.dataset.subtitleCatalog = catalog ? JSON.stringify(results.map(track => ({
          label: track.label, name: [track.name, track.sdh && 'SDH', track.forced && 'Forced'].filter(Boolean).join(' · ')
        }))) : 'error';
      });
    } else if (Number.isInteger(event.detail?.catalogIndex) && catalog?.[event.detail.catalogIndex]) {
      void useCatalogTrack(catalog[event.detail.catalogIndex]);
    } else if (Number.isInteger(event.detail) && tracks.some(track => track.index === event.detail)) {
      chooseProviderTrack(event.detail);
    } else probe();
  });
  window.addEventListener('opencloud:player-closed', () => {
    setOpen(false);
    checkContext();
  });
  function directClock(eventName, sample) {
    checkContext();
    if (context?.provider !== 'febbox') return;
    clock = { seconds: sample.seconds, at: performance.now(), rate: sample.rate || 1,
      seeking: sample.seeking || eventName === 'ended', running: !sample.paused && eventName !== 'waiting' };
    if (enabled) renderCaption();
  }
  return { close: setOpen, isOpen, directClock };
}
