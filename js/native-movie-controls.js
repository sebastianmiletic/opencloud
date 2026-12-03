// Installed by the desktop shells in their own webviews.
(() => {
  const isPlatinumMovie = () => location.origin === 'https://cinesrc.st' &&
    /^\/embed\/movie\/\d+\/?$/.test(location.pathname);
  if (window.top === window || !isPlatinumMovie()) return;

  const selector = 'button[aria-label="Skip intro" i]';
  function hide(node) {
    node.style.setProperty('display', 'none', 'important');
  }

  function scan(node) {
    if (node.matches?.(selector)) hide(node);
    node.querySelectorAll?.(selector).forEach(hide);
  }

  function start() {
    scan(document);
    new MutationObserver(mutations => {
      if (!isPlatinumMovie()) return;
      for (const mutation of mutations) {
        if (mutation.type === 'attributes') scan(mutation.target);
        else mutation.addedNodes.forEach(scan);
      }
    }).observe(document.documentElement, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label']
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
