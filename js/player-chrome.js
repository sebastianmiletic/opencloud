import { muos } from './muos-mode.js';

const IDLE_DELAY = 3500;
const HANDHELD_IDLE_DELAY = 8000;
const revealKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Tab'];

export function bindPlayerChrome(root, selector, { menuOpen = () => false, onReveal = () => {} } = {}) {
  const controls = [...root.querySelectorAll(selector)];
  let playing = false;
  let timer;
  let previousFocus;
  root.tabIndex = -1;

  function arm() {
    clearTimeout(timer);
    if (playing && !root.classList.contains('hidden')) timer = setTimeout(hide, muos ? HANDHELD_IDLE_DELAY : IDLE_DELAY);
  }

  function hide() {
    if (menuOpen() || (muos && document.activeElement?.hasAttribute('data-muos-adjusting'))) { arm(); return; }
    const focused = document.activeElement;
    previousFocus = controls.some(control => control.contains(focused)) ? focused : null;
    root.setAttribute('data-controls-idle', '');
    if (previousFocus) root.focus({ preventScroll: true });
    for (const control of controls) control.inert = true;
  }

  function reveal(restoreFocus = false) {
    if (root.hasAttribute('data-controls-idle')) {
      for (const control of controls) control.inert = false;
      root.removeAttribute('data-controls-idle');
      onReveal();
      if (restoreFocus && document.activeElement === root) {
        const focused = previousFocus;
        requestAnimationFrame(() => {
          if (document.activeElement !== root || root.hasAttribute('data-controls-idle')) return;
          const preferred = muos && root.querySelector('#platinumPlay:not(:disabled), #sportsPause:not(:disabled), #sportsPlay:not(:disabled)');
          const available = element => element && !element.disabled && !element.closest('[hidden], .hidden, [inert]') &&
            element.getClientRects().length;
          const target = available(focused) ? focused : available(preferred) ? preferred : root.querySelector('[data-chrome-focus]');
          target?.focus({ preventScroll: true });
        });
      }
      previousFocus = null;
    }
    arm();
  }

  root.addEventListener('pointermove', () => reveal(), { passive: true });
  root.addEventListener('pointerdown', () => reveal(), { passive: true });
  root.addEventListener('keydown', event => {
    if (root.hasAttribute('data-controls-idle') && revealKeys.includes(event.key)) {
      reveal(true);
      if (event.key !== 'Tab') {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    } else reveal();
  }, true);

  return {
    setPlaying(active) {
      if (playing === active) return;
      playing = active;
      if (playing) arm();
      else reveal();
    },
    reset() { playing = false; reveal(); }
  };
}
