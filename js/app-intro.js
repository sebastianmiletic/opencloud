let active;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

export function createAppIntro() {
  const launch = document.getElementById('providerLaunch');
  const video = document.getElementById('providerIntroVideo');
  let session;

  function stop(restoreFocus = true) {
    if (!session) return;
    const { controller, timer, onStop } = session;
    controller.abort();
    clearTimeout(timer);
    session = null;
    active = null;
    launch.hidden = true;
    video.pause();
    video.removeAttribute('src');
    video.load();
    onStop?.(restoreFocus);
  }

  return {
    stop,
    play({ app, label, src, fallback, startupTimeout = 2500, onStart, onStop }) {
      if (!src || reducedMotion.matches) return false;
      active?.(false);
      const controller = new AbortController();
      const current = session = { controller, onStop };
      active = stop;
      const { signal } = controller;
      let source;
      let started = false;
      let position = 0;
      const finish = () => { if (session === current) stop(); };
      const deadline = (handler, wait) => {
        clearTimeout(current.timer);
        current.timer = setTimeout(handler, wait);
      };
      const fail = () => {
        if (session !== current) return;
        if (!started && fallback && source !== fallback) playClip(fallback);
        else finish();
      };
      function playClip(url) {
        source = url;
        deadline(fail, startupTimeout);
        video.src = url;
        void video.play().catch(() => { if (source === url) fail(); });
      }
      video.addEventListener('ended', finish, { signal, once: true });
      video.addEventListener('error', fail, { signal });
      video.addEventListener('playing', () => {
        started = true;
        deadline(finish, 8500);
      }, { signal });
      video.addEventListener('timeupdate', () => {
        if (!started || video.currentTime <= position) return;
        position = video.currentTime;
        deadline(finish, 8500);
      }, { signal });
      launch.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        stop();
      }, { signal });
      reducedMotion.addEventListener('change', event => { if (event.matches) stop(); }, { signal });
      launch.dataset.introApp = app;
      launch.setAttribute('aria-label', `${label} intro`);
      launch.hidden = false;
      video.muted = false;
      onStart?.();
      playClip(src);
      return true;
    }
  };
}
