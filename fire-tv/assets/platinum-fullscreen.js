(() => {
  if (window === window.top || !/^\/embed\/(movie|tv)\/\d+\/?$/.test(location.pathname)) return;
  let video;
  let button;

  function showFullscreenAction() {
    if (!video || document.fullscreenElement || !document.body) return;
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Watch fullscreen';
      button.style.cssText = 'position:fixed;inset:0;margin:auto;width:max-content;height:max-content;' +
        'z-index:2147483647;padding:18px 30px;border:0;border-radius:40px;font:600 21px sans-serif;' +
        'background:#f2f6fc;color:#10151d;outline:3px solid #a8d9ff;outline-offset:5px';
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
    }
  }, true);

  document.addEventListener('play', event => {
    if (event.target === video && !document.fullscreenElement) video.pause();
  }, true);

  document.addEventListener('fullscreenchange', () => {
    if (button) button.hidden = Boolean(document.fullscreenElement);
  });
})();
