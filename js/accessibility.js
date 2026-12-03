import { fireTV, fireRemoteAction } from './fire-tv.js';

const INTERACTIVE_SELECTOR = [
  '.category-card', '.grid-item', '.collection-card',
  '.collection-tile', '.franchise-tile', '.provider-card', '.avatar-preset', '#logoHome',
  '.ep-popover-list li'
].join(',');

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])', 'a[href]', 'input:not([disabled])', 'select:not([disabled])',
  'textarea:not([disabled])', 'summary', '[role="button"]', '[tabindex]:not([tabindex="-1"])'
].join(',');

let lastFocusedBeforeDialog = null;

function isVisible(element) {
  if (!element || element.closest('.hidden,[hidden],[aria-hidden="true"],[inert]')) return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function accessibleName(element) {
  const imageAlt = element.querySelector?.('img[alt]')?.alt;
  return element.getAttribute('aria-label') || element.getAttribute('title') ||
    element.querySelector?.('.card-title,.item-title,.collection-card-name,.provider-card-name,.item-name')?.textContent?.trim() ||
    imageAlt || element.textContent?.trim().replace(/\s+/g, ' ').slice(0, 120) || 'Open item';
}

function enhanceElement(element) {
  if (!(element instanceof HTMLElement)) return;
  if (element.matches(INTERACTIVE_SELECTOR) && !element.matches('button,a,input,select,textarea')) {
    element.setAttribute('role', 'button');
    if (!element.hasAttribute('tabindex')) element.tabIndex = 0;
    if (!element.hasAttribute('aria-label')) element.setAttribute('aria-label', accessibleName(element));
  }
  if (element.matches('.modal,.ep-popover-overlay')) {
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-modal', 'true');
  }
  element.querySelectorAll?.(INTERACTIVE_SELECTOR).forEach(enhanceElement);
  element.querySelectorAll?.('.modal,.ep-popover-overlay').forEach(enhanceElement);
}

function activeDialog() {
  return [...document.querySelectorAll('dialog[open]')].filter(isVisible).at(-1) ||
    [...document.querySelectorAll('.modal:not(.hidden),.ep-popover-overlay:not(.hidden),.player-overlay:not(.hidden)')].filter(isVisible).at(-1) || null;
}

export function setDisclosure(trigger, panel, open, { activeClass, restoreFocus = false } = {}) {
  if (!trigger || !panel) return;
  panel.classList.toggle('hidden', !open);
  trigger.setAttribute('aria-expanded', String(open));
  if (activeClass) trigger.classList.toggle(activeClass, open);
  if (restoreFocus) trigger.focus();
}

export function setAccountMenu(open, restoreFocus = false) {
  setDisclosure(document.getElementById('accountBtn'), document.getElementById('accountDropdown'), open,
    { activeClass: 'open', restoreFocus });
}

function closeTopLayer() {
  // The player owns Escape while its provider menu or fullscreen is active.
  if (document.body.classList.contains('player-fullscreen') || document.fullscreenElement ||
      isVisible(document.getElementById('playerProviderMenu'))) return false;
  const dialog = activeDialog();
  const folderDropdown = document.getElementById('modalFolderDropdown');
  if (dialog?.contains(folderDropdown) && isVisible(folderDropdown)) {
    setDisclosure(document.getElementById('modalCollectionBtn'), folderDropdown, false, { restoreFocus: true });
    return true;
  }
  if (dialog instanceof HTMLDialogElement) { dialog.close(); return true; }
  if (dialog) {
    const close = dialog.querySelector('#epPopoverClose,#playerBackBtn,.modal-close,[data-dialog-close]');
    if (close) {
      close.click();
      return true;
    }
  }
  if (isVisible(document.getElementById('accountDropdown'))) {
    setAccountMenu(false, true);
    return true;
  }
  const filters = document.getElementById('searchFiltersDropdown');
  if (isVisible(filters)) {
    setDisclosure(document.getElementById('searchFiltersToggle'), filters, false,
      { activeClass: 'active', restoreFocus: true });
    return true;
  }
  return false;
}

function moveSpatially(current, key) {
  const currentRect = current.getBoundingClientRect();
  const originX = currentRect.left + currentRect.width / 2;
  const originY = currentRect.top + currentRect.height / 2;
  const menu = document.getElementById('playerProviderMenu');
  const dropdown = document.getElementById('recommendationOptions');
  const root = [menu, dropdown].find(panel => isVisible(panel) && panel.contains(current)) || activeDialog() || document;
  const candidates = [...root.querySelectorAll(FOCUSABLE_SELECTOR)]
    .filter(element => element !== current && isVisible(element));

  let best = null;
  let bestScore = Infinity;
  for (const candidate of candidates) {
    const rect = candidate.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const dx = x - originX;
    const dy = y - originY;
    const inDirection = (key === 'ArrowLeft' && dx < -4) || (key === 'ArrowRight' && dx > 4) ||
      (key === 'ArrowUp' && dy < -4) || (key === 'ArrowDown' && dy > 4);
    if (!inDirection) continue;
    const primary = key === 'ArrowLeft' || key === 'ArrowRight' ? Math.abs(dx) : Math.abs(dy);
    const secondary = key === 'ArrowLeft' || key === 'ArrowRight' ? Math.abs(dy) : Math.abs(dx);
    const score = primary + secondary * 2.2;
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  best?.focus({ preventScroll: true });
  best?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: fireTV || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  return Boolean(best);
}

function handleFireRemote(event) {
  const action = fireRemoteAction(event.key, event.keyCode);
  if (!action) return false;
  if (action === 'back') {
    const dismiss = [
      document.querySelector('body.player-fullscreen #playerFullscreenBtn'),
      document.querySelector('#playerCaptionsBtn[aria-expanded="true"]'),
      document.querySelector('#playerHealth[aria-expanded="true"]'),
      document.querySelector('#homeView.layout-editing'),
      document.querySelector('#recommendationSeed[aria-expanded="true"]'),
      document.querySelector('#searchToggle[aria-expanded="true"]'),
      document.querySelector('#sportsTeamView:not(.hidden) #sportsTeamBack'),
      document.querySelector('#providerView:not(.hidden) #providerBack')
    ].find(isVisible);
    if (dismiss?.id === 'homeView') {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    } else if (dismiss && !activeDialog()) dismiss.click();
    else if (dismiss && ['playerFullscreenBtn', 'playerCaptionsBtn', 'playerHealth'].includes(dismiss.id)) dismiss.click();
    else if (!closeTopLayer()) {
      if (activeDialog()) return false;
      const home = document.querySelector('.nav-btn[data-tab="home"]');
      if (!isVisible(home) || isVisible(document.getElementById('homeView'))) return false;
      home.click();
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  }
  if (event.repeat && ['toggle', 'play', 'pause'].includes(action)) return false;
  const dialog = activeDialog();
  const video = dialog?.querySelector('video');
  if (!isVisible(video) || !video.currentSrc) return false;
  if (action === 'rewind' || action === 'forward') {
    const ranges = video.seekable;
    const index = ranges.length - 1;
    if (index < 0) return false;
    const position = video.currentTime + (action === 'forward' ? 10 : -10);
    if (video.id === 'sportsVideo') {
      const seek = document.getElementById('sportsSeek');
      if (!seek || seek.disabled) return false;
      seek.value = String(position);
      seek.dispatchEvent(new Event('input', { bubbles: true }));
      seek.dispatchEvent(new Event('change', { bubbles: true }));
    } else video.currentTime = Math.min(ranges.end(index), Math.max(ranges.start(index), position));
  } else {
    const pause = action === 'pause' || (action === 'toggle' && !video.paused);
    const playButton = document.getElementById('sportsPlay');
    const sportsControl = video.id === 'sportsVideo' && (pause || !isVisible(playButton)
      ? document.getElementById('sportsPause') : playButton);
    if (sportsControl && !sportsControl.disabled) {
      if ((pause && !video.paused) || (!pause && video.paused)) sportsControl.click();
    } else if (pause) video.pause();
    else void video.play().catch(() => {});
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  return true;
}

function handleKeydown(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (fireTV && handleFireRemote(event)) return;
  if (target.hasAttribute('data-layout-grabbed') && /^Arrow(Up|Down)$/.test(event.key)) return;
  if (fireTV && target.closest('#playerHealth, #playerProviderMenu') && ['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  const tv = document.body.classList.contains('device-tv');
  if (tv && !fireTV && (['BrowserBack', 'GoBack', 'Back', 'Return'].includes(event.key) || [461, 10009].includes(event.keyCode))) {
    event.preventDefault();
    if (isVisible(document.getElementById('playerProviderMenu'))) {
      document.getElementById('playerHealth')?.click();
      return;
    }
    if (!closeTopLayer()) {
      const closeSearch = document.querySelector('#searchToggle[aria-expanded="true"]');
      (closeSearch || document.querySelector('#homeView.hidden') && document.querySelector('.nav-btn[data-tab="home"]'))?.click();
    }
    return;
  }
  if (tv && !fireTV && ['MediaPlayPause', 'MediaPlay', 'MediaPause'].includes(event.key)) {
    const video = [...document.querySelectorAll('video')].find(isVisible);
    if (!video) return;
    event.preventDefault();
    if (event.key === 'MediaPause' || (!video.paused && event.key === 'MediaPlayPause')) video.pause();
    else void video.play().catch(() => {});
    return;
  }

  if (target.closest('[data-sports-picker][data-open]') &&
      ['Escape', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  if (event.key === 'Escape') {
    const captions = document.querySelector('#playerCaptionsBtn[aria-expanded="true"]');
    if (isVisible(captions)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      captions.click();
      return;
    }
  }
  if (event.key === 'Escape' && closeTopLayer()) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }

  if ((event.key === 'Enter' || event.key === ' ') && target.matches('[role="button"]') && !target.matches('button,a')) {
    event.preventDefault();
    target.click();
    return;
  }

  if (event.key === 'Tab') {
    const dialog = activeDialog();
    if (!dialog) return;
    const focusable = [...dialog.querySelectorAll(FOCUSABLE_SELECTOR)].filter(isVisible);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && target === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && target === last) { event.preventDefault(); first.focus(); }
    return;
  }

  if (!event.key.startsWith('Arrow')) return;
  if (target.id === 'accountBtn' && event.key === 'ArrowDown') return;
  if (target.matches('input,textarea,select') || target.closest('iframe')) return;
  if (target.matches('.category-row') && (!tv || ['ArrowLeft', 'ArrowRight'].includes(event.key))) return;
  const useSpatialNavigation = tv || target.matches(INTERACTIVE_SELECTOR);
  if (useSpatialNavigation && moveSpatially(target, event.key)) event.preventDefault();
}

function observeDialogs() {
  const knownVisible = new WeakSet();
  const observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.type === 'childList') mutation.addedNodes.forEach(enhanceElement);
      if (mutation.type !== 'attributes') continue;
      const element = mutation.target;
      if (!(element instanceof HTMLElement) || element.hasAttribute('data-manual-focus') ||
          !element.matches('.modal,.ep-popover-overlay,.player-overlay')) continue;
      if (!element.classList.contains('hidden') && !knownVisible.has(element)) {
        lastFocusedBeforeDialog = document.activeElement;
        knownVisible.add(element);
        requestAnimationFrame(() => {
          if (isVisible(element) && !element.contains(document.activeElement)) element.querySelector(FOCUSABLE_SELECTOR)?.focus();
        });
      } else if (element.classList.contains('hidden') && knownVisible.has(element)) {
        knownVisible.delete(element);
        if (lastFocusedBeforeDialog instanceof HTMLElement && document.contains(lastFocusedBeforeDialog)) {
          requestAnimationFrame(() => lastFocusedBeforeDialog.focus());
        }
      }
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
}

export function announce(message) {
  const region = document.getElementById('appAnnouncements');
  if (!region) return;
  region.textContent = '';
  requestAnimationFrame(() => { region.textContent = message; });
}

export function initAccessibility() {
  enhanceElement(document.body);
  observeDialogs();
  document.addEventListener('keydown', handleKeydown, true);

  const iconLabels = {
    clearSearch: 'Clear search', settingsClose: 'Close settings', updateModalClose: 'Close update',
    playerFullscreenBtn: 'Enter fullscreen'
  };
  Object.entries(iconLabels).forEach(([id, label]) => document.getElementById(id)?.setAttribute('aria-label', label));
}
