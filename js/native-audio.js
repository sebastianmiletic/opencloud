// Installed in provider frames by the desktop and Fire TV shells.
(() => {
  if (window === window.top) return;
  const selected = new WeakMap();
  const isEnglish = track => /^(en|eng)([-_]|$)/i.test(track.lang || track.language || '') ||
    /\b(English|ENG)\b/i.test(track.name || track.label || '');

  function preferEnglish(video) {
    if (!(video instanceof HTMLVideoElement) || !(video.duration >= 180)) return;
    try {
      // CineSrc uses hls.js on Chromium, where video.audioTracks may be empty.
      const hls = window.__cinesrcHls;
      if (hls && (hls.media === video || window.__cinesrcVideo === video)) {
        if (selected.get(video) === hls) return;
        const index = hls.audioTracks?.findIndex(isEnglish);
        if (index >= 0) {
          if (hls.audioTrack !== index) hls.audioTrack = index;
          selected.set(video, hls);
          return;
        }
      }
      const tracks = Array.from(video.audioTracks || []);
      const english = tracks.find(isEnglish);
      if (!english || selected.get(video) === english) return;
      english.enabled = true;
      if (!english.enabled) return;
      for (const track of tracks) if (track !== english) track.enabled = false;
      selected.set(video, english);
    } catch (_) { /* A source may be detaching or have read-only tracks. */ }
  }

  // Retry late track discovery but leave later manual language changes alone.
  for (const event of ['loadedmetadata', 'canplay', 'playing', 'timeupdate']) {
    document.addEventListener(event, e => preferEnglish(e.target), true);
  }
  document.addEventListener('emptied', e => selected.delete(e.target), true);
  document.querySelectorAll('video').forEach(preferEnglish);
})();
