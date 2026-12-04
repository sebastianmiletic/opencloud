(() => {
  if (window === window.top || !/^\/embed\/(movie|tv)\/\d+\/?$/.test(location.pathname)) return;
  let video;
  let button;

  function showFullscreenAction() {
    if (!video || document.fullscreenElement || !document.body) return;
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', 'Start playback');
      button.style.cssText = 'position:fixed;left:50%;top:50%;width:2px;height:2px;opacity:0;pointer-events:none';
      button.addEventListener('click', async () => {
        try {
          await video.requestFullscreen();
          await video.play();
        } catch {
          if (!document.fullscreenElement) button.focus({ preventScroll: true });
        }
      });
      document.body.append(button);
    }
    button.hidden = false;
    button.focus({ preventScroll: true });
  }

  document.addEventListener('loadeddata', event => {
    const media = event.target;
    if (!(media instanceof HTMLVideoElement) || !media.videoWidth || !(media.duration >= 180)) return;
    if (video === media) return;
    video = media;
    if (!document.fullscreenElement) {
      video.pause();
      showFullscreenAction();
      window.parent.postMessage('opencloud:fire-video-ready', 'https://opencloud-web.onrender.com');
    }
  }, true);

  document.addEventListener('play', event => {
    if (event.target === video && !document.fullscreenElement) video.pause();
  }, true);

  document.addEventListener('fullscreenchange', () => {
    const fullscreen = document.fullscreenElement;
    if (button) button.hidden = Boolean(fullscreen);
    if (fullscreen !== video || document.getElementById('opencloud-tv-controls-style')) return;
    const style = document.createElement('style');
    style.id = 'opencloud-tv-controls-style';
    style.textContent = 'video:fullscreen::-webkit-media-controls { display:none !important; }';
    document.head.append(style);
    video.controls = false;
  });
})();
