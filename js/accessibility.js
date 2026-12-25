import { fireTV, fireRemoteAction } from './fire-tv.js';
import { initMuOSKeyboard, muos } from './muos-mode.js';

const INTERACTIVE_SELECTOR = [
  '.category-card', '.grid-item', '.collection-card',
  '.collection-tile', '.franchise-tile', '.provider-card', '.avatar-preset', '#logoHome',
  '.ep-popover-list li'
].join(',');

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])', 'a[href]', 'input:not([disabled])', 'select:not([disabled])',
  'textarea:not([disabled])', 'summary', '[role="button"]', '[tabindex]:not([tabindex="-1"])'
].join(',');

function visibleRect(element) {
  if (!element || element.closest('.hidden,[hidden],[aria-hidden="true"],[inert]')) return null;
  if (muos && element.checkVisibility?.({ visibilityProperty: true }) === false) return null;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? rect : null;
}

const isVisible = element => Boolean(visibleRect(element));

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

const tvRail = '.category-row, .watch-apps-row, .provider-strip, .sports-sport-row';
const tvNavigation = '.main-header, .provider-navigation, .espn-nav';
const tvTiles = '.category-card, .up-next-card, .watch-app-card, .grid-item, .collection-card, .collection-tile, .franchise-tile, .provider-title-card, .match-tile, .game-search-card, #espnView .espn-game-card, #espnView .oc-team-card';
let shelfCenterFrame;

function focusScrollBehavior() {
  return muos || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}

function centerFireTarget(rect, behavior) {
  const offset = (rect.top + rect.bottom - window.innerHeight) / 2;
  if (Math.abs(offset) > 2) window.scrollTo({ top: window.scrollY + offset, behavior });
}

function centerFireShelf(element, rail, behavior) {
  cancelAnimationFrame(shelfCenterFrame);
  const center = () => {
    const active = document.activeElement;
    if (active !== element && (!rail || !rail.contains(active))) return;
    centerFireTarget((rail || element).getBoundingClientRect(), behavior);
  };
  if (behavior === 'instant') center();
  else shelfCenterFrame = requestAnimationFrame(center);
}

function scrollFireTile(element, previous, behavior) {
  const rail = element.closest(tvRail);
  const rect = element.getBoundingClientRect();
  if (rail) {
    const bounds = rail.getBoundingClientRect();
    const gutter = 10;
    const left = Math.min(0, rect.left - bounds.left - gutter);
    const right = Math.max(0, rect.right - bounds.right + gutter);
    if (left || right) rail.scrollBy({ left: left || right, behavior });
  }
  const sameRow = previous?.matches(tvTiles) && (rail
    ? previous.closest(tvRail) === rail
    : Math.abs(previous.getBoundingClientRect().top - rect.top) < 12);
  if (!sameRow || rect.top < 0 || rect.bottom > window.innerHeight) {
    centerFireShelf(element, rail, behavior);
  }
}

function focusSpatialTarget(element, tv, previous) {
  const behavior = focusScrollBehavior();
  element.focus({ preventScroll: true });
  if (tv && element.closest(tvNavigation)) return;
  if (fireTV && element.closest('#heroSection .hero-actions')) return;
  if (fireTV && element.matches(tvTiles) && element.closest('main')) {
    scrollFireTile(element, previous, behavior);
    return;
  }
  element.scrollIntoView({
    block: 'nearest', inline: 'nearest',
    behavior: tv && !fireTV ? 'instant' : behavior
  });
  if (tv && !fireTV && element.closest('main')) {
    const header = document.querySelector('.main-header');
    if (isVisible(header)) {
      const clearance = header.getBoundingClientRect().bottom + 16;
      const rect = element.getBoundingClientRect();
      const heading = element.closest(tvRail)?.previousElementSibling;
      const headingTop = heading?.matches('.category-header,h3') ? heading.getBoundingClientRect().top : rect.top;
      const targetTop = rect.bottom - headingTop < window.innerHeight - clearance ? headingTop : rect.top;
      const overlap = clearance - targetTop;
      if (overlap > 0) window.scrollBy({ top: -Math.ceil(overlap), behavior: 'instant' });
    }
  }
}

function adjacentFireShelf(rail, direction, originX) {
  const shelf = rail.closest('.category-section, .provider-shelf');
  if (!shelf) return null;
  for (let section = shelf[direction]; section; section = section[direction]) {
    if (!section.matches('.category-section, .provider-shelf')) break;
    const nextRail = section.querySelector(tvRail);
    const bounds = visibleRect(nextRail);
    if (!bounds) continue;
    let nearest = null;
    let distance = Infinity;
    let fullyVisible = false;
    for (const tile of nextRail.querySelectorAll(tvTiles)) {
      const rect = visibleRect(tile);
      if (!rect || rect.right <= bounds.left + 4 || rect.left >= bounds.right - 4) continue;
      const contained = rect.left >= bounds.left + 7 && rect.right <= bounds.right - 7;
      if (fullyVisible && !contained) continue;
      const offset = Math.abs((rect.left + rect.right) / 2 - originX);
      if ((contained && !fullyVisible) || offset < distance) {
        nearest = tile;
        distance = offset;
        fullyVisible = contained;
      }
    }
    if (nearest) return nearest;
  }
  return null;
}

function moveSpatially(current, key, tv) {
  const currentRect = current.getBoundingClientRect();
  const originX = currentRect.left + currentRect.width / 2;
  const originY = currentRect.top + currentRect.height / 2;
  const menu = document.getElementById('playerProviderMenu');
  const dropdown = document.getElementById('recommendationOptions');
  const folder = document.getElementById('modalFolderDropdown');
  const account = document.getElementById('accountDropdown');
  const layer = [menu, dropdown, folder, account].find(panel => isVisible(panel) && panel.contains(current)) || activeDialog();
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const forward = key === 'ArrowRight' || key === 'ArrowDown';
  const rail = tv && current.closest(tvRail);
  const nav = tv && !layer && current.closest(tvNavigation);
  const top = window.scrollY < 5;
  if (tv && !layer && key === 'ArrowDown' && (nav || current === document.body || current.id === 'mainContent')) {
    const featuredAction = document.getElementById('sportsFeaturedAction');
    if (featuredAction && !featuredAction.disabled && isVisible(featuredAction)) {
      focusSpatialTarget(featuredAction, tv, current);
      return true;
    }
  }
  if (fireTV && !layer && !horizontal && rail && current.matches(tvTiles)
      && !current.closest('.layout-editing')) {
    const next = adjacentFireShelf(rail, forward ? 'nextElementSibling' : 'previousElementSibling', originX);
    if (next) {
      focusSpatialTarget(next, tv, current);
      return true;
    }
  }
  const root = layer || (tv && horizontal && (rail || nav)) || document;
  const candidates = root.querySelectorAll(FOCUSABLE_SELECTOR);

  if (tv && !layer && (current === document.body || current.id === 'mainContent')) {
    const contentTop = Math.max(0, document.querySelector('.main-header')?.getBoundingClientRect().bottom || 0);
    for (const element of candidates) {
      if (!element.closest('main') || element.matches(tvRail)) continue;
      const rect = visibleRect(element);
      if (rect && rect.top >= contentTop && rect.top < window.innerHeight) {
        focusSpatialTarget(element, tv, current);
        break;
      }
    }
    return;
  }

  let best = null;
  let bestScore = Infinity;
  const railBounds = new Map();
  for (const candidate of candidates) {
    if (candidate === current || (tv && (candidate.matches(tvRail)
        || candidate.parentElement?.closest('.grid-item[role="button"]')))) continue;
    const candidateNav = tv && !layer && candidate.closest(tvNavigation);
    if (tv && candidateNav && candidateNav !== nav && (nav || !top || key !== 'ArrowUp')) continue;
    if (nav && (horizontal || key === 'ArrowUp') && candidateNav !== nav) continue;
    if (tv && horizontal && rail && candidate.closest(tvRail) !== rail) continue;
    const rect = visibleRect(candidate);
    if (!rect) continue;
    if (tv && !horizontal) {
      const candidateRail = candidate.closest(tvRail);
      if (candidateRail) {
        if (!railBounds.has(candidateRail)) railBounds.set(candidateRail, candidateRail.getBoundingClientRect());
        const clip = railBounds.get(candidateRail);
        if (rect.right <= clip.left + 4 || rect.left >= clip.right - 4) continue;
      }
      if (rail && candidateRail === rail && current !== rail) continue;
    }
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const dx = x - originX;
    const dy = y - originY;
    const inDirection = (key === 'ArrowLeft' && dx < -4) || (key === 'ArrowRight' && dx > 4) ||
      (key === 'ArrowUp' && dy < -4) || (key === 'ArrowDown' && dy > 4);
    if (!inDirection) continue;
    if (tv && horizontal && (rect.bottom <= currentRect.top + 4 || rect.top >= currentRect.bottom - 4)) continue;
    if (tv && !horizontal && (forward ? rect.top < currentRect.bottom - 8 : rect.bottom > currentRect.top + 8)) continue;
    const primary = horizontal ? Math.abs(dx) : Math.abs(dy);
    const secondary = horizontal ? Math.abs(dy) : Math.abs(dx);
    const score = tv ? primary * 3 + secondary : primary + secondary * 2.2;
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  if (best) focusSpatialTarget(best, tv, current);
  else if (tv && !layer && !top && key === 'ArrowUp') {
    const behavior = fireTV && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant';
    window.scrollTo({ top: 0, behavior });
  }
  return Boolean(best);
}

function tvBackControl() {
  return [
    document.querySelector('#playerOverlay:not(.hidden) #epPopoverOverlay:not(.hidden) #epPopoverClose'),
    document.querySelector('#playerOverlay:not(.hidden) #playerCaptionsBtn[aria-expanded="true"]'),
    document.querySelector('#playerOverlay:not(.hidden) #playerHealth[aria-expanded="true"]'),
    document.querySelector('body.player-fullscreen #platinumFullscreen'),
    document.querySelector('body.player-fullscreen #playerFullscreenBtn')
  ].find(isVisible);
}

function handleFireRemote(event) {
  const action = fireRemoteAction(event.key, event.keyCode);
  if (!action) return false;
  if (action === 'back') {
    const dismiss = [
      tvBackControl(),
      document.querySelector('#homeView.layout-editing, #providerView.layout-editing'),
      document.querySelector('#recommendationSeed[aria-expanded="true"]'),
      document.querySelector('#searchToggle[aria-expanded="true"]'),
      muos && document.querySelector('#providerView:not(.hidden) #providerSearch[aria-expanded="true"]'),
      document.querySelector('#sportsTeamView:not(.hidden) #sportsTeamBack'),
      document.querySelector('#providerLaunch:not([hidden])'),
      document.querySelector('#providerView:not(.hidden) #providerBack'),
      document.querySelector('#espnView:not(.hidden) #espnSearch[aria-expanded="true"]'),
      document.querySelector('#espnView:not(.hidden) #espnBack')
    ].find(isVisible);
    if (dismiss?.id === 'providerLaunch') {
      dismiss.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    } else if (dismiss?.matches('.layout-editing')) {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    } else if (dismiss && !activeDialog()) dismiss.click();
    else if (dismiss && ['platinumFullscreen', 'playerFullscreenBtn', 'playerCaptionsBtn', 'playerHealth', 'epPopoverClose'].includes(dismiss.id)) dismiss.click();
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

function handheldRangeNavigation(event, target) {
  if (!muos || !target.matches('#platinumSeek, #platinumVolume, #sportsSeek')) return false;
  const adjusting = target.hasAttribute('data-muos-adjusting');
  const back = event.key === 'Escape' || fireRemoteAction(event.key, event.keyCode) === 'back';
  if (event.key === 'Enter' || (back && adjusting)) {
    if (!event.repeat) target.toggleAttribute('data-muos-adjusting', event.key === 'Enter' && !adjusting);
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') target.removeAttribute('data-muos-adjusting');
  return false;
}

function handleKeydown(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.closest('#bookReader') && (event.key.startsWith('Arrow') ||
      (event.key === 'Escape' && document.querySelector('#readerOptions:not([hidden])')))) return;
  if (handheldRangeNavigation(event, target)) return;
  if (fireTV && handleFireRemote(event)) return;
  if (target.hasAttribute('data-layout-grabbed') && /^Arrow(Up|Down)$/.test(event.key)) return;
  if (target.closest('#playerHealth, #playerProviderMenu') && ['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  const tv = document.body.classList.contains('device-tv');
  if (tv && !fireTV && (['BrowserBack', 'GoBack', 'Back', 'Return'].includes(event.key) || [461, 10009].includes(event.keyCode))) {
    event.preventDefault();
    const playerControl = tvBackControl();
    if (playerControl) {
      playerControl.click();
      return;
    }
    if (!closeTopLayer()) {
      const closeSearch = document.querySelector('#searchToggle[aria-expanded="true"]');
      const intro = document.querySelector('#providerLaunch:not([hidden])');
      if (!closeSearch && isVisible(intro)) {
        intro.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      } else {
        const catalogBack = document.querySelector('#providerView:not(.hidden) #providerBack');
        const home = document.querySelector('#homeView.hidden') && document.querySelector('.nav-btn[data-tab="home"]');
        const espnBack = document.querySelector('#espnView:not(.hidden) #espnSearch[aria-expanded="true"]') ||
          document.querySelector('#espnView:not(.hidden) #espnBack');
        const teamBack = document.querySelector('#sportsTeamView:not(.hidden) #sportsTeamBack');
        (closeSearch || teamBack || catalogBack || espnBack || home)?.click();
      }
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
  if (target.closest('[data-controls-idle]')) return;
  if (target.id === 'accountBtn' && event.key === 'ArrowDown') return;
  const playerRangeVertical = tv && ['platinumSeek', 'platinumVolume', 'sportsSeek'].includes(target.id) &&
    ['ArrowUp', 'ArrowDown'].includes(event.key);
  const muosTextVertical = muos && target.matches('input:not([type="range"]):not([type="date"]),textarea') &&
    ['ArrowUp', 'ArrowDown'].includes(event.key);
  const muosRangeNavigation = muos && target.matches('#platinumSeek, #platinumVolume, #sportsSeek') &&
    !target.hasAttribute('data-muos-adjusting');
  if ((!playerRangeVertical && !muosTextVertical && !muosRangeNavigation &&
      target.matches('input,textarea,select')) || target.closest('iframe')) return;
  if (!tv && target.matches('.category-row')) return;
  const useSpatialNavigation = tv || target.matches(INTERACTIVE_SELECTOR);
  if (useSpatialNavigation) {
    const moved = moveSpatially(target, event.key, tv);
    if (tv || moved) event.preventDefault();
    if (muosRangeNavigation) event.stopImmediatePropagation();
  }
}

function observeDialogs() {
  const dialogOrigins = new WeakMap();
  const observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.type === 'childList') mutation.addedNodes.forEach(enhanceElement);
      if (mutation.type !== 'attributes') continue;
      const element = mutation.target;
      if (!(element instanceof HTMLElement) || element.hasAttribute('data-manual-focus') ||
          !element.matches('.modal,.ep-popover-overlay,.player-overlay')) continue;
      if (!element.classList.contains('hidden') && !dialogOrigins.has(element)) {
        dialogOrigins.set(element, document.activeElement);
        requestAnimationFrame(() => {
          if (!isVisible(element) || element.contains(document.activeElement)) return;
          const watch = fireTV && element.id === 'itemModal' && element.querySelector('#modalWatchBtn:not([disabled])');
          (watch || element.querySelector(FOCUSABLE_SELECTOR))?.focus();
        });
      } else if (element.classList.contains('hidden') && dialogOrigins.has(element)) {
        const origin = dialogOrigins.get(element);
        dialogOrigins.delete(element);
        requestAnimationFrame(() => {
          if (origin instanceof HTMLElement && origin.isConnected && isVisible(origin)) origin.focus();
        });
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
  initMuOSKeyboard();
  if (muos) document.addEventListener('focusout', ({ target }) => target.removeAttribute?.('data-muos-adjusting'));
  document.addEventListener('keydown', handleKeydown, true);
  if (fireTV) {
    document.getElementById('heroSection')?.addEventListener('focusin', event => {
      const actions = event.target.closest('.hero-actions');
      if (actions) centerFireTarget(actions.getBoundingClientRect(), focusScrollBehavior());
    });
  }

  const iconLabels = {
    clearSearch: 'Clear search', settingsClose: 'Close settings', updateModalClose: 'Close update',
    playerFullscreenBtn: 'Enter fullscreen'
  };
  Object.entries(iconLabels).forEach(([id, label]) => document.getElementById(id)?.setAttribute('aria-label', label));
}
