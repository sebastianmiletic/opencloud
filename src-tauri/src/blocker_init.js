(() => {
  const CHANNEL = '__opencloud_blocker_v1__';
  const PLAYER_INPUT_CHANNEL = '__opencloud_player_input_v1__';
  const PLAYER_CONTROL_CHANNEL = '__opencloud_player_control_v1__';
  const MIN_CONTENT_DURATION_SECONDS = 180;
  const VIXSRC_EMBED_REFERRER = 'https://github.com/';
  if (window.__openCloudNativeBlockerInstalled) return;
  window.__openCloudNativeBlockerInstalled = true;

  // WKWebView strips custom-scheme parents from document.referrer even when
  // the embedding iframe uses referrerpolicy="origin". VixSrc rejects that
  // empty value before loading its player. Restore a stable HTTPS origin only
  // inside VixSrc and only when WebKit removed the real referrer.
  try {
    if (window.location.hostname === 'vixsrc.to' && !document.referrer) {
      Object.defineProperty(document, 'referrer', {
        configurable: true,
        get: () => VIXSRC_EMBED_REFERRER
      });
    }
  } catch (_) {}

  let policy = {
    enabled: true,
    blockAllTabs: true,
    blockAllWindows: true,
    allowSelfPages: false,
    allowExtensionPages: false
  };

  const currentUrl = () => {
    try { return window.location.href; } catch (_) { return ''; }
  };

  const isSameOrigin = (url) => {
    try { return new URL(url, currentUrl()).origin === window.location.origin; } catch (_) { return false; }
  };

  const shouldBlock = (url, kind) => {
    if (!policy.enabled) return false;
    const normalized = String(url || 'about:blank');
    if (policy.allowSelfPages && isSameOrigin(normalized)) return false;
    if (policy.allowExtensionPages && /^(tauri|ipc):/i.test(normalized)) return false;
    return kind === 'tab' ? policy.blockAllTabs : policy.blockAllWindows;
  };

  const report = (url, reason) => {
    const payload = {
      channel: CHANNEL,
      type: 'blocked',
      entry: {
        url: String(url || 'about:blank').slice(0, 4096),
        sourceUrl: currentUrl().slice(0, 4096),
        reason: String(reason || 'blocked').slice(0, 200),
        time: new Date().toISOString()
      }
    };
    try {
      if (window.top === window) {
        window.dispatchEvent(new CustomEvent('opencloud:blocker-event', { detail: payload.entry }));
      } else {
        window.top.postMessage(payload, '*');
      }
    } catch (_) {}
  };

  const broadcastPolicy = () => {
    try {
      document.querySelectorAll('iframe').forEach((frame) => {
        try { frame.contentWindow?.postMessage({ channel: CHANNEL, type: 'policy', policy }, '*'); } catch (_) {}
      });
    } catch (_) {}
  };

  const frameId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const instrumentedVideos = new WeakSet();
  const trackedVideos = new Set();
  const lastVideoReportAt = new WeakMap();
  const VIDEO_REPORT_INTERVAL_MS = 5000;
  let videoProgressTimer = null;
  const appliedResumeTargets = new WeakMap();
  const mediaIdentities = new WeakMap();
  let nextMediaId = 0;
  let pendingResume = { seconds: 0, durationSeconds: 0, sessionKey: '' };

  const forwardPlayerInput = (type, payload = {}) => {
    if (window.top === window) return;
    try { window.parent.postMessage({ channel: PLAYER_INPUT_CHANNEL, type, frameId, ...payload }, '*'); } catch (_) {}
  };

  let frameReadinessReported = false;
  const reportFrameReadiness = () => {
    if (window.top === window || frameReadinessReported) return;
    try {
      const body = document.body;
      if (!body) return;
      const textLength = String(body.innerText || body.textContent || '').trim().length;
      const playerElements = body.querySelectorAll?.(
        'video, iframe, canvas, button, input, select, [role="button"], [class*="player"], [id*="player"]'
      ).length || 0;
      const meaningful = body.childElementCount > 0
        && (playerElements > 0 || textLength >= 12 || body.childElementCount >= 3);
      if (!meaningful) return;
      frameReadinessReported = true;
      forwardPlayerInput('frame-ready', {
        documentReady: true,
        playerElements,
        textLength: Math.min(textLength, 10000)
      });
    } catch (_) {}
  };

  const endCreditsStart = (video) => {
    let start;
    for (const track of Array.from(video.textTracks || [])) {
      if (track.kind !== 'chapters') continue;
      if (track.mode === 'disabled') track.mode = 'hidden';
      for (const cue of Array.from(track.cues || [])) {
        const title = String(cue.text || cue.value?.title || '').trim();
        if (!/^(?:end|closing|outro)[\s_-]+credits$|^credits$/i.test(title)) continue;
        if (Number.isFinite(cue.startTime) && cue.startTime >= video.duration * (2 / 3) &&
            cue.startTime < video.duration - 2 && (start == null || cue.startTime < start)) start = cue.startTime;
      }
    }
    return start;
  };

  const videoSample = (video) => {
    const rect = video.getBoundingClientRect?.();
    const currentTime = Number(video.currentTime);
    let bufferedAheadSeconds = 0;
    try {
      for (let index = 0; index < video.buffered.length; index += 1) {
        const start = Number(video.buffered.start(index));
        const end = Number(video.buffered.end(index));
        if (currentTime >= start - 0.25 && currentTime <= end + 0.25) {
          bufferedAheadSeconds = Math.max(0, end - currentTime);
          break;
        }
      }
    } catch (_) {}
    const playedRanges = [];
    for (let index = 0; index < video.played?.length; index += 1) {
      playedRanges.push([video.played.start(index), video.played.end(index)]);
    }
    let identity = mediaIdentities.get(video);
    const source = video.currentSrc || '';
    if (!identity || identity.source !== source) {
      identity = { id: ++nextMediaId, source };
      mediaIdentities.set(video, identity);
    }
    return {
      mediaId: identity.id,
      seconds: currentTime,
      playedRanges,
      creditsStartSeconds: endCreditsStart(video),
      durationSeconds: Number(video.duration),
      paused: !!video.paused,
      muted: !!video.muted,
      volume: video.volume,
      ended: !!video.ended,
      readyState: Number(video.readyState) || 0,
      networkState: Number(video.networkState) || 0,
      bufferedAheadSeconds,
      mediaErrorCode: Number(video.error?.code) || 0,
      width: Number(video.videoWidth) || 0,
      height: Number(video.videoHeight) || 0,
      area: Math.max(0, Number(rect?.width) || 0) * Math.max(0, Number(rect?.height) || 0)
    };
  };

  const reportVideoProgress = (video, eventName, force = false) => {
    if (window.top === window) return;
    const now = Date.now();
    if (!force && now - (lastVideoReportAt.get(video) || 0) < VIDEO_REPORT_INTERVAL_MS) return;
    const sample = videoSample(video);
    if (!Number.isFinite(sample.seconds) || !Number.isFinite(sample.durationSeconds)) {
      // A failed manifest often leaves duration as NaN forever. Report startup
      // state separately so it is visible without saving a bogus checkpoint.
      lastVideoReportAt.set(video, now);
      forwardPlayerInput('media-startup', {
        eventName,
        sample: { ...sample, seconds: 0, durationSeconds: 0 },
        sessionKey: pendingResume.sessionKey
      });
      return;
    }
    lastVideoReportAt.set(video, now);
    forwardPlayerInput('playback-progress', { eventName, sample, sessionKey: pendingResume.sessionKey });
  };

  const applyPendingResume = (video) => {
    const duration = Number(video.duration);
    const resumeSeconds = Number(pendingResume.seconds);
    const expectedDuration = Number(pendingResume.durationSeconds);
    if (!Number.isFinite(resumeSeconds) || resumeSeconds <= 0) return;
    if (!Number.isFinite(duration) || duration < MIN_CONTENT_DURATION_SECONDS) return;
    if (Number.isFinite(expectedDuration) && expectedDuration >= MIN_CONTENT_DURATION_SECONDS) {
      const allowedDifference = Math.max(30, expectedDuration * 0.08);
      if (Math.abs(duration - expectedDuration) > allowedDifference) return;
    } else if (duration < Math.max(600, resumeSeconds + 60)) {
      // Old checkpoints may lack a duration. Be conservative so a
      // pre-roll video cannot consume the resume seek before the feature starts.
      return;
    }
    if (resumeSeconds > duration + 2) return;
    const target = Math.min(resumeSeconds, duration);
    if (target < 1 || appliedResumeTargets.get(video) === target) return;
    // loadedmetadata/durationchange do not mean HLS has attached its buffers.
    // Seeking then can abort the initial segment before the provider is ready.
    // Wait for actual media data and a seekable range covering the checkpoint.
    if (Number(video.readyState) < 2 || video.seeking) return;
    let canSeek = false;
    try {
      for (let i = 0; i < video.seekable.length; i += 1) {
        if (target >= video.seekable.start(i) && target <= video.seekable.end(i)) {
          canSeek = true;
          break;
        }
      }
    } catch (_) {}
    if (!canSeek) return;
    try {
      video.currentTime = target;
      appliedResumeTargets.set(video, target);
      forwardPlayerInput('resume-applied', { seconds: target, durationSeconds: duration, sessionKey: pendingResume.sessionKey });
    } catch (_) {}
  };

  const startVideoProgressSampling = () => {
    if (videoProgressTimer || typeof setInterval !== 'function') return;
    videoProgressTimer = setInterval(() => {
      try {
        trackedVideos.forEach((video) => {
          if (!video.isConnected) {
            trackedVideos.delete(video);
          } else if (!video.ended && (!video.paused || video.readyState < 2)) {
            reportVideoProgress(video, 'progress-sample');
          }
        });
        if (trackedVideos.size === 0) {
          clearInterval(videoProgressTimer);
          videoProgressTimer = null;
        }
      } catch (_) {}
    }, 10000);
  };

  let subtitleVideo = null;
  let subtitleSession = '';
  let lastSubtitleClockAt = 0;
  const captionTracks = video => Array.from(video.textTracks || []).filter(track =>
    track.kind === 'subtitles' || track.kind === 'captions').slice(0, 80);

  const reportSubtitleClock = (video, eventName, force = false) => {
    if (video !== subtitleVideo || subtitleSession !== pendingResume.sessionKey) return;
    const now = Date.now();
    if (!force && now - lastSubtitleClockAt < 90) return;
    lastSubtitleClockAt = now;
    forwardPlayerInput('subtitle-clock', {
      eventName,
      sessionKey: subtitleSession,
      sample: {
        seconds: video.currentTime, durationSeconds: video.duration, rate: video.playbackRate,
        paused: video.paused, seeking: video.seeking, readyState: video.readyState, ended: video.ended,
        mediaId: mediaIdentities.get(video)?.id
      }
    });
  };

  const handleSubtitleControl = (data) => {
    if (!data.sessionKey || data.sessionKey !== pendingResume.sessionKey || data.targetFrameId !== frameId) return;
    const video = [...trackedVideos].find(candidate =>
      candidate.isConnected && mediaIdentities.get(candidate)?.id === data.mediaId);
    if (!video || !Number.isFinite(video.duration) || video.duration < MIN_CONTENT_DURATION_SECONDS) return;
    if (data.type === 'subtitle-subscribe') {
      subtitleVideo = data.enabled === true ? video : null;
      subtitleSession = data.sessionKey;
      if (subtitleVideo) reportSubtitleClock(video, 'checkpoint', true);
      return;
    }
    const tracks = captionTracks(video);
    if (data.type === 'subtitle-select') {
      const index = Number(data.track);
      if (!Number.isInteger(index) || index < -1 || index >= tracks.length) return;
      tracks.forEach((track, position) => { track.mode = index === position ? 'showing' : 'disabled'; });
    }
    const send = (type, payload) => forwardPlayerInput(type, {
      ...payload, sessionKey: data.sessionKey, requestId: data.requestId, mediaId: data.mediaId
    });
    if (data.type !== 'subtitle-reference') {
      send('subtitle-tracks', { tracks: tracks.map((track, index) => ({
        index, language: String(track.language || '').slice(0, 25),
        label: String(track.label || '').slice(0, 80), showing: track.mode === 'showing'
      })) });
      return;
    }
    const index = Number(data.track);
    const track = Number.isInteger(index) && index >= 0 ? tracks[index] : null;
    if (!track) { send('subtitle-reference', { cues: [] }); return; }
    const previousMode = track.mode;
    if (previousMode === 'disabled') track.mode = 'hidden';
    const collect = (attempt = 0) => {
      const source = Array.from(track.cues || []);
      if (!source.length && attempt < 12 && track.mode !== 'disabled') {
        setTimeout(() => collect(attempt + 1), 250);
        return;
      }
      if (previousMode === 'disabled' && track.mode === 'hidden') track.mode = 'disabled';
      if (pendingResume.sessionKey !== data.sessionKey || mediaIdentities.get(video)?.id !== data.mediaId) return;
      const stride = Math.max(1, Math.ceil(source.length / 3000));
      const cues = source.flatMap((cue, index) => index % stride === 0 && typeof cue.text === 'string' &&
        Number.isFinite(cue.startTime) ? [{ start: cue.startTime, text: cue.text.slice(0, 300) }] : []);
      send('subtitle-reference', { cues });
    };
    collect();
  };

  const instrumentVideo = (video) => {
    if (!video || instrumentedVideos.has(video)) return;
    instrumentedVideos.add(video);
    trackedVideos.add(video);
    startVideoProgressSampling();
    // Observe the provider's media element without changing its preload or
    // adaptive-streaming decisions. The provider remains in full control of
    // buffering and quality, just as it is in a normal browser tab.
    ['loadedmetadata', 'durationchange', 'loadeddata', 'canplay'].forEach((eventName) => {
      video.addEventListener(eventName, () => {
        applyPendingResume(video);
        reportVideoProgress(video, eventName, true);
      }, true);
    });
    video.addEventListener('progress', () => applyPendingResume(video), true);
    video.addEventListener('timeupdate', () => {
      reportVideoProgress(video, 'timeupdate');
      reportSubtitleClock(video, 'timeupdate');
    }, true);
    for (const eventName of ['playing', 'pause', 'seeking', 'seeked', 'ratechange', 'waiting', 'ended', 'emptied']) {
      video.addEventListener(eventName, () => reportSubtitleClock(video, eventName, true), true);
    }
    ['playing', 'pause', 'seeked', 'ended', 'volumechange'].forEach((eventName) => {
      video.addEventListener(eventName, () => {
        if (eventName === 'playing') applyPendingResume(video);
        reportVideoProgress(video, eventName, true);
      }, true);
    });
    ['waiting', 'stalled', 'error', 'abort'].forEach((eventName) => {
      video.addEventListener(eventName, () => reportVideoProgress(video, eventName, true), true);
    });
    video.addEventListener('emptied', () => {
      appliedResumeTargets.delete(video);
      mediaIdentities.delete(video);
    }, true);
    applyPendingResume(video);
  };

  const recoverVideo = (video) => {
    if (!video || video.ended || Number(video.duration) < MIN_CONTENT_DURATION_SECONDS) return;
    // Do not call load(), play(), or seek here. Those operations flush native
    // buffers and fight HLS/DASH players' own recovery logic. A browser tab
    // lets the provider recover its stream, so OpenCloud now does the same.
    reportVideoProgress(video, 'recovery-observed', true);
  };

  const scanForVideos = (root = document) => {
    try {
      if (root?.tagName === 'VIDEO') instrumentVideo(root);
      root?.querySelectorAll?.('video').forEach(instrumentVideo);
    } catch (_) {}
  };

  // Some providers create their media inside a closed shadow root. Those
  // elements cannot be found by querySelectorAll, but every played element
  // still passes through HTMLMediaElement.play().
  if (typeof HTMLMediaElement !== 'undefined' && typeof HTMLMediaElement.prototype?.play === 'function') {
    const originalMediaPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      if (this?.tagName === 'VIDEO') instrumentVideo(this);
      return originalMediaPlay.apply(this, args);
    };
  }

  const flushVideoProgress = () => {
    try { trackedVideos.forEach(video => reportVideoProgress(video, 'pagehide', true)); } catch (_) {}
  };

  const broadcastPlayerControl = (type = 'resume') => {
    if (!pendingResume.sessionKey) return;
    try {
      document.querySelectorAll('iframe').forEach((frame) => {
        try {
          frame.contentWindow?.postMessage({
            channel: PLAYER_CONTROL_CHANNEL,
            type,
            seconds: pendingResume.seconds,
            durationSeconds: pendingResume.durationSeconds,
            sessionKey: pendingResume.sessionKey
          }, '*');
        } catch (_) {}
      });
    } catch (_) {}
  };

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data) return;

    if (data.channel === PLAYER_CONTROL_CHANNEL && event.source === window.parent) {
      if (data.type === 'transport') {
        if (!data.sessionKey || data.sessionKey !== pendingResume.sessionKey) return;
        if (data.targetFrameId !== frameId) {
          document.querySelectorAll('iframe').forEach(frame => {
            try { frame.contentWindow?.postMessage(data, '*'); } catch (_) {}
          });
          return;
        }
        const video = [...trackedVideos].find(video => video.isConnected &&
          mediaIdentities.get(video)?.id === data.mediaId && Number.isFinite(video.duration) &&
          video.duration >= MIN_CONTENT_DURATION_SECONDS);
        if (!video) return;
        const value = data.args?.[0];
        try {
          switch (data.command) {
            case 'play': video.play()?.catch(() => {}); break;
            case 'pause': video.pause(); break;
            case 'seek':
              if (typeof value === 'number' && Number.isFinite(value)) video.currentTime = Math.max(0, Math.min(video.duration, value));
              break;
            case 'setMuted':
              if (typeof value === 'boolean') video.muted = value;
              break;
            case 'setVolume':
              if (typeof value === 'number' && Number.isFinite(value)) video.volume = Math.max(0, Math.min(1, value));
              break;
          }
        } catch (_) {}
        if (data.command !== 'seek') reportVideoProgress(video, 'transport', true);
        return;
      }
      if (['subtitle-probe', 'subtitle-select', 'subtitle-reference', 'subtitle-subscribe'].includes(data.type)) {
        if (data.targetFrameId === frameId) handleSubtitleControl(data);
        else document.querySelectorAll('iframe').forEach(frame => {
          try { frame.contentWindow?.postMessage(data, '*'); } catch (_) {}
        });
        return;
      }
      if (data.type === 'resume') {
        const seconds = Number(data.seconds);
        const durationSeconds = Number(data.durationSeconds);
        pendingResume = {
          seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 0,
          durationSeconds: Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 0,
          sessionKey: String(data.sessionKey || '').slice(0, 160)
        };
        scanForVideos();
        try { document.querySelectorAll('video').forEach(applyPendingResume); } catch (_) {}
        broadcastPlayerControl();
      } else if (data.type === 'checkpoint') {
        pendingResume.sessionKey = String(data.sessionKey || pendingResume.sessionKey || '').slice(0, 160);
        scanForVideos();
        flushVideoProgress();
        broadcastPlayerControl('checkpoint');
      } else if (data.type === 'recover') {
        pendingResume.sessionKey = String(data.sessionKey || pendingResume.sessionKey || '').slice(0, 160);
        scanForVideos();
        try { trackedVideos.forEach(recoverVideo); } catch (_) {}
        broadcastPlayerControl('recover');
      } else if (data.type === 'play') {
        pendingResume.sessionKey = String(data.sessionKey || pendingResume.sessionKey || '').slice(0, 160);
        scanForVideos();
        try {
          trackedVideos.forEach(video => {
            if (!video.ended && Number(video.duration) >= MIN_CONTENT_DURATION_SECONDS) {
              video.play?.().catch?.(() => {});
            }
          });
        } catch (_) {}
        broadcastPlayerControl('play');
      }
      return;
    }

    if (data.channel === PLAYER_INPUT_CHANNEL && event.source !== window) {
      const detail = {
        type: data.type,
        frameId: String(data.frameId || '').slice(0, 100),
        eventName: String(data.eventName || '').slice(0, 40),
        sample: data.sample,
        seconds: data.seconds,
        durationSeconds: data.durationSeconds,
        sessionKey: String(data.sessionKey || '').slice(0, 160),
        documentReady: data.documentReady === true,
        requestId: Number(data.requestId) || 0,
        mediaId: Number(data.mediaId) || 0,
        tracks: data.tracks,
        cues: data.cues
      };
      if (window.top === window) {
        const currentPlayerFrame = document.getElementById?.('playerFrame');
        detail.rootFrameCurrent = Boolean(currentPlayerFrame?.contentWindow === event.source);
        window.dispatchEvent(new CustomEvent('opencloud:player-frame-input', {
          detail
        }));
      } else if (event.source !== window.parent) {
        try { window.parent.postMessage({ channel: PLAYER_INPUT_CHANNEL, ...detail }, '*'); } catch (_) {}
      }
      return;
    }

    if (data.channel !== CHANNEL) return;

    if (data.type === 'policy') {
      const fromTrustedParent = window.top === window ? event.source === window : event.source === window.parent;
      if (!fromTrustedParent || !data.policy || typeof data.policy !== 'object') return;
      policy = { ...policy, ...data.policy };
      broadcastPolicy();
      return;
    }

    if (data.type === 'blocked' && window.top === window && event.source !== window) {
      const entry = data.entry || {};
      window.dispatchEvent(new CustomEvent('opencloud:blocker-event', {
        detail: {
          url: String(entry.url || 'unknown').slice(0, 4096),
          sourceUrl: String(entry.sourceUrl || 'child-frame').slice(0, 4096),
          reason: String(entry.reason || 'child-frame popup blocked').slice(0, 200),
          time: entry.time || new Date().toISOString()
        }
      }));
    }
  }, true);

  const originalOpen = window.open;
  window.open = function(url, target) {
    const kind = target === '_blank' || target === '_new' || target === 'popup' || !target ? 'window' : 'tab';
    if (shouldBlock(url, kind)) {
      report(url, 'window.open blocked');
      return null;
    }
    return originalOpen.apply(window, arguments);
  };

  document.addEventListener('click', (event) => {
    if (!policy.enabled) return;
    const target = event.target;
    const link = target?.closest?.('a,area');
    const form = target?.closest?.('form');
    const element = link || form;
    if (!element) return;
    const url = link?.href || form?.action || '';
    const targetName = element.getAttribute('target') || '';
    const popupTarget = targetName === '_blank' || targetName === '_new' || targetName === 'popup';
    // Providers use javascript:void(0) links for Play and server selection.
    // Do not cancel their handlers. Popup attempts remain blocked by window.open
    // interception and the native new-window policy.
    if (popupTarget && shouldBlock(url, 'tab')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      report(url, 'new-tab click blocked');
    }
  }, true);

  const originalClick = HTMLElement.prototype.click;
  HTMLElement.prototype.click = function() {
    const tag = this.tagName;
    const url = tag === 'FORM' ? this.action : this.href || this.getAttribute?.('href') || '';
    const target = this.getAttribute?.('target') || '';
    const popupTarget = target === '_blank' || target === '_new' || target === 'popup';
    if ((tag === 'A' || tag === 'AREA' || tag === 'FORM') && popupTarget && shouldBlock(url, 'tab')) {
      report(url, 'programmatic popup click blocked');
      return;
    }
    return originalClick.apply(this, arguments);
  };

  // Install first and stop later provider traps without creating an unload
  // confirmation of our own. The app's own save handler is installed on the
  // top frame after this listener and does not attempt to cancel unloading.
  window.addEventListener('beforeunload', (event) => {
    flushVideoProgress();
    if (!policy.enabled || window.top === window) return;
    event.stopImmediatePropagation();
  }, true);

  document.addEventListener('DOMContentLoaded', () => {
    scanForVideos();
    forwardPlayerInput('bridge-ready');
    reportFrameReadiness();
    if (typeof setTimeout === 'function') {
      [250, 1000, 2500].forEach(delay => setTimeout(reportFrameReadiness, delay));
    }
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          scanForVideos(node);
          reportFrameReadiness();
          const frames = [];
          if (node?.tagName === 'IFRAME') frames.push(node);
          try { node?.querySelectorAll?.('iframe').forEach(frame => frames.push(frame)); } catch (_) {}
          frames.forEach((frame) => {
            frame.addEventListener('load', () => {
              try { frame.contentWindow?.postMessage({ channel: CHANNEL, type: 'policy', policy }, '*'); } catch (_) {}
              broadcastPlayerControl();
            });
          });
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    broadcastPolicy();
  }, { once: true });
  window.addEventListener('pagehide', flushVideoProgress, true);
})();
