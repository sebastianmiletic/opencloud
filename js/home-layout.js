import { getCurrentAuthUser, getSupabaseClient } from './auth.js';

const FIELD = 'opencloud_home_layout';
const defaults = () => ({ order: {}, hidden: {}, updatedAt: 0 });
const valid = state => state && state.order && state.hidden && typeof state.updatedAt === 'number';

export function initHomeLayout(navigateHome) {
  const home = document.getElementById('homeView');
  const resume = document.getElementById('continueWatchingRow');
  const catalog = document.getElementById('providerView');
  const catalogResume = document.getElementById('providerResumeRow');
  const catalogGroup = () => `resume:${catalog.dataset.watchApp}`;
  const apps = home.querySelector('.watch-apps-row');
  const defaultApps = [...apps.children];
  const shelves = [...home.querySelectorAll(':scope > .category-section')];
  const app = document.getElementById('appContainer');
  let editingRoot;
  const editing = () => Boolean(editingRoot);
  const parent = { shelves: home, apps, resume };
  const parentFor = group => parent[group] || catalogResume;
  let account;
  let prefs;
  let hold;
  let pointer;
  let drag;
  let grabbed;
  let scrollFrame;
  let ignoreClick = false;
  let syncRun = Promise.resolve();
  const removals = new Set();

  function sync(snapshot, userId) {
    if (!userId) return;
    syncRun = syncRun.catch(() => {}).then(async () => {
      if (getCurrentAuthUser()?.id !== userId) return;
      const client = getSupabaseClient();
      if (!client) return;
      const { error } = await client.auth.updateUser({ data: { [FIELD]: snapshot } });
      if (error) console.warn('[Home layout] Account sync will retry when online.', error.message);
    }).catch(error => console.warn('[Home layout] Account sync failed:', error));
  }

  function settings() {
    const user = getCurrentAuthUser();
    if (prefs && account === user?.id) return prefs;
    account = user?.id;
    let local;
    try { local = JSON.parse(localStorage.getItem('opencloud.layout.' + (account || 'local'))); }
    catch { /* Use account settings if local storage is unavailable. */ }
    if (local?.order && local?.hidden && !valid(local)) local.updatedAt = 1;
    const remote = user?.user_metadata?.[FIELD];
    prefs = valid(remote) && (!valid(local) || remote.updatedAt >= local.updatedAt) ? remote
      : valid(local) ? local : defaults();
    return prefs;
  }

  function entries(group) {
    if (group === 'shelves') return shelves.map(node => ({ id: node.id || node.querySelector('.category-row').id, node }));
    const nodes = group === 'apps' ? defaultApps : [...parentFor(group).children]
      .sort((a, b) => Number(a.dataset.defaultOrder) - Number(b.dataset.defaultOrder));
    return nodes.map(node => ({ id: group === 'apps' ? node.dataset.watchApp : `${node.dataset.type}:${node.dataset.id}`, node }));
  }

  function apply() {
    if (drag?.started) return;
    const state = settings();
    for (const group of ['shelves', 'apps', 'resume', catalogGroup()]) {
      const order = [...(state.order[group] || [])];
      // Layouts saved before the rankings existed should keep their other rows in place.
      if (group === 'shelves' && order.includes('recommendationsSection') && !order.includes('topTenSection')) {
        order.splice(order.indexOf('recommendationsSection') + 1, 0, 'topTenSection');
      }
      const rank = id => order.includes(id) ? order.indexOf(id) : Infinity;
      const list = entries(group).sort((a, b) => rank(a.id) - rank(b.id));
      let next = parentFor(group).children[parentFor(group).children.length - list.length];
      for (const { node, id } of list) {
        node.toggleAttribute('data-layout-hidden', !removals.has(node) && state.hidden[group]?.includes(id) === true);
        if (node === next) next = next.nextElementSibling;
        else parentFor(group).insertBefore(node, next || null);
      }
    }
    syncResumeControls();
  }

  function save(next) {
    prefs = { ...next, updatedAt: Math.max(Date.now(), (settings().updatedAt || 0) + 1) };
    try { localStorage.setItem('opencloud.layout.' + (account || 'local'), JSON.stringify(prefs)); }
    catch { /* Keep this session's settings and still sync to the account. */ }
    sync(prefs, account);
    apply();
  }

  function locate(target, includeRow = false) {
    const resumeCard = target.closest('.home-resume-item');
    if (resumeCard) return { group: catalogResume.contains(resumeCard) ? catalogGroup() : 'resume', node: resumeCard };
    const appCard = target.closest('.watch-app-card');
    if (appCard) return { group: 'apps', node: appCard };
    const shelf = target.closest('.category-header')?.parentElement ||
      (includeRow ? target.closest('#homeView > .category-section') : null);
    if (shelves.includes(shelf)) return { group: 'shelves', node: shelf };
    return null;
  }

  const shifts = new WeakMap();

  function animateShift(peers, change) {
    const animate = !matchMedia('(prefers-reduced-motion: reduce)').matches && typeof Element.prototype.animate === 'function';
    const bounds = animate ? peers.map(item => item.getBoundingClientRect()) : [];
    change();
    if (!animate) return;
    peers.forEach((item, index) => {
      shifts.get(item)?.cancel();
      const rect = item.getBoundingClientRect();
      const dx = bounds[index].left - rect.left;
      const dy = bounds[index].top - rect.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      shifts.set(item, item.animate([
        { transform: `translate(${dx}px, ${dy}px)` },
        { transform: 'translate(0, 0)' }
      ], { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' }));
    });
  }

  function persistOrder(group) {
    const lookup = new Map(entries(group).map(item => [item.node, item.id]));
    const order = [...parentFor(group).children].filter(node => lookup.has(node)).map(node => lookup.get(node));
    const state = settings();
    save({ ...state, order: { ...state.order, [group]: order } });
  }

  function reorder(group, node, before) {
    if (node.nextElementSibling === before || before === node) return false;
    const peers = entries(group).map(item => item.node).filter(item => item !== node && item.getClientRects().length);
    animateShift(peers, () => parentFor(group).insertBefore(node, before));
    return true;
  }

  function clearDrag(commit = false) {
    if (!drag) return;
    const { node, group, started, changed } = drag;
    const top = started && group === 'shelves' && commit ? node.getBoundingClientRect().top : null;
    node.classList.remove('layout-dragging');
    node.style.removeProperty('--edit-x');
    node.style.removeProperty('--edit-y');
    drag = null;
    cancelAnimationFrame(scrollFrame);
    scrollFrame = undefined;
    if (!started) return;
    ignoreClick = true;
    if (changed && commit && node.parentElement === parentFor(group)) persistOrder(group);
    else apply();
    const offset = top === null ? 0 : top - node.getBoundingClientRect().top;
    if (Math.abs(offset) > 1 && node.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      shifts.get(node)?.cancel();
      shifts.set(node, node.animate([{ transform: `translateY(${offset}px)` }, { transform: 'translateY(0)' }],
        { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' }));
    }
  }

  function moveShelf(y) {
    const { node, origin } = drag;
    const visible = [...home.children].filter(item => shelves.includes(item) && item.getClientRects().length && !removals.has(item));
    const index = visible.indexOf(node);
    const top = home.getBoundingClientRect().top;
    const headerY = item => top + item.offsetTop + Math.min(32, item.offsetHeight / 4);
    const following = visible.slice(index + 1).filter(item => y > headerY(item)).at(-1);
    const preceding = visible.slice(0, index).find(item => y < headerY(item));
    if (following) drag.changed = reorder('shelves', node, following.nextElementSibling) || drag.changed;
    else if (preceding) drag.changed = reorder('shelves', node, preceding) || drag.changed;
    drag.offsetY = y - drag.y + origin.top - (home.getBoundingClientRect().top + node.offsetTop);
    node.style.setProperty('--edit-y', `${drag.offsetY}px`);
  }

  function autoScrollShelf() {
    scrollFrame = undefined;
    if (!drag?.started || drag.group !== 'shelves') return;
    const edge = 90;
    const y = drag.lastY;
    const speed = y < edge ? -Math.ceil((edge - y) / 7)
      : y > innerHeight - edge ? Math.ceil((y - innerHeight + edge) / 7) : 0;
    if (!speed) return;
    const before = window.scrollY;
    window.scrollBy({ top: speed, behavior: 'instant' });
    if (window.scrollY !== before) {
      moveShelf(y);
      scrollFrame = requestAnimationFrame(autoScrollShelf);
    }
  }

  function moveDuringDrag(x, y) {
    const { node, group, origin } = drag;
    if (!node.isConnected || node.parentElement !== parentFor(group)) { clearDrag(); return; }
    if (group === 'shelves') {
      drag.lastY = y;
      moveShelf(y);
      scrollFrame ??= requestAnimationFrame(autoScrollShelf);
      return;
    }
    const peers = [...parentFor(group).children]
      .filter(item => item !== node && item.getClientRects().length);
    // The hovered row or tile keeps its slot until the pointer moves past it.
    const beneath = document.elementFromPoint(x, y);
    const target = beneath && locate(beneath)?.node;
    if (target && target !== node && target.parentElement === parentFor(group) &&
        target !== drag.lastTarget && peers.includes(target)) {
      const following = Boolean(node.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING);
      const bounds = target.getBoundingClientRect();
      const passedMidpoint = (x > bounds.left + bounds.width / 2) === following;
      if (passedMidpoint && reorder(group, node, following ? target.nextElementSibling : target)) {
        drag.lastTarget = target;
        drag.changed = true;
      }
    } else if (!target) drag.lastTarget = null;
    const rect = node.getBoundingClientRect();
    const left = rect.left - drag.offsetX;
    const top = rect.top - drag.offsetY;
    drag.offsetX = x - drag.x + origin.left - left;
    drag.offsetY = y - drag.y + origin.top - top;
    node.style.setProperty('--edit-x', `${drag.offsetX}px`);
    node.style.setProperty('--edit-y', `${drag.offsetY}px`);
  }

  function setGrabbed(heading) {
    grabbed?.removeAttribute('data-layout-grabbed');
    grabbed = heading;
    grabbed?.setAttribute('data-layout-grabbed', '');
  }

  function adjacentShelf(shelf, direction) {
    let next = shelf[direction];
    while (next && (!shelves.includes(next) || !next.getClientRects().length || removals.has(next))) next = next[direction];
    return next;
  }

  function announce(message) {
    document.getElementById('appAnnouncements').textContent = message;
  }

  function removeShelf(shelf, title) {
    if (removals.has(shelf)) return;
    const { id } = entries('shelves').find(entry => entry.node === shelf);
    const focusTarget = adjacentShelf(shelf, 'nextElementSibling') || adjacentShelf(shelf, 'previousElementSibling');
    const shouldAnimate = !matchMedia('(prefers-reduced-motion: reduce)').matches && typeof shelf.animate === 'function';
    const state = settings();
    if (shouldAnimate) removals.add(shelf);
    save({ ...state, hidden: { ...state.hidden, shelves: [...new Set([...(state.hidden.shelves || []), id])] } });
    setGrabbed(null);
    (focusTarget?.querySelector('.category-header h3') || document.getElementById('mainContent')).focus({ preventScroll: true });
    announce(`${title} removed from Home.`);
    if (!shouldAnimate) return;
    shelf.inert = true;
    const animation = shelf.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-.5rem)' }],
      { duration: 155, easing: 'ease-out' });
    animation.finished.catch(() => {}).then(() => {
      removals.delete(shelf);
      shelf.inert = false;
      animateShift(shelves.filter(item => item !== shelf && item.getClientRects().length), () => {
        shelf.toggleAttribute('data-layout-hidden', settings().hidden.shelves?.includes(id) === true);
      });
    });
  }

  function syncResumeControls() {
    for (const row of [resume, catalogResume]) {
      for (const button of row.querySelectorAll('.resume-remove')) button.hidden = !editingRoot?.contains(row);
      const section = row.closest('#providerResume, #continueWatchingSection');
      if (section) section.classList.toggle('layout-resume-empty',
        row.childElementCount > 0 && [...row.children].every(child => child.hasAttribute('data-layout-hidden')));
    }
  }

  const rowControls = shelves.map(shelf => {
    const heading = shelf.querySelector('.category-header h3');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'shelf-remove';
    remove.hidden = true;
    remove.setAttribute('aria-label', `Remove ${heading.textContent.trim()} row`);
    heading.after(remove);
    return { heading, remove };
  });
  const headings = rowControls.map(({ heading }) => heading);

  function showEditingControls(visible) {
    for (const { heading, remove } of rowControls) {
      remove.hidden = !visible || editingRoot !== home;
      if (visible && editingRoot === home) heading.tabIndex = 0;
      else heading.removeAttribute('tabindex');
    }
    syncResumeControls();
  }

  function edit(event, root = home) {
    if (root === home) navigateHome();
    editingRoot = root;
    editingRoot.classList.add('layout-editing');
    apply();
    showEditingControls(true);
    if (event?.detail === 0 && root === home) {
      headings.find(heading => heading.getClientRects().length)?.focus();
    }
  }

  function stop() {
    if (!editingRoot) return;
    const catalogEdit = editingRoot === catalog;
    const returnFocus = headings.includes(document.activeElement) ||
      document.activeElement?.matches('.shelf-remove, .resume-remove');
    setGrabbed(null);
    editingRoot.classList.remove('layout-editing');
    editingRoot = null;
    showEditingControls(false);
    clearDrag();
    if (returnFocus) (catalogEdit ? document.getElementById('providerBack')
      : document.querySelector('.nav-btn[data-tab="home"]'))?.focus({ preventScroll: true });
  }

  document.getElementById('editHomeLayout').onclick = edit;
  document.getElementById('restoreHomeLayout').onclick = () => {
    stop();
    save(defaults());
    document.getElementById('layoutSettingsStatus').textContent = 'Default home layout restored.';
  };

  app.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    ignoreClick = false;
    if (editing()) {
      const item = locate(event.target, event.pointerType === 'mouse');
      if (item && !event.target.closest('.resume-remove, .shelf-remove, .see-all-btn')) {
        drag = { ...item, id: event.pointerId, x: event.clientX, y: event.clientY,
          origin: item.node.getBoundingClientRect(), offsetX: 0, offsetY: 0 };
        if (event.pointerType === 'mouse') event.preventDefault();
      }
      return;
    }
    const root = !catalog.classList.contains('hidden') && catalog.hasAttribute('data-personalized') &&
      catalog.contains(event.target) && catalogResume.childElementCount ? catalog
      : !home.classList.contains('hidden') && event.target.closest('#homeView, .main-header') ? home : null;
    if (!root || event.target.closest('button, a, input, select, dialog, .hero-info')) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    hold = setTimeout(() => { ignoreClick = true; edit(null, root); }, 550);
  });

  window.addEventListener('pointermove', event => {
    if (pointer?.id === event.pointerId && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 10) clearTimeout(hold);
    if (drag?.id !== event.pointerId) return;
    if (!drag.started) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
      drag.started = true;
      shifts.get(drag.node)?.cancel();
      drag.node.classList.add('layout-dragging');
    }
    moveDuringDrag(event.clientX, event.clientY);
  }, { passive: true });

  function finish(event) {
    clearTimeout(hold);
    pointer = null;
    if (drag?.id === event.pointerId) clearDrag(event.type === 'pointerup');
  }

  window.addEventListener('pointerup', finish, { passive: true });
  window.addEventListener('pointercancel', finish, { passive: true });
  window.addEventListener('scroll', () => {
    clearTimeout(hold);
    if (drag?.started && drag.group === 'shelves' && scrollFrame === undefined) moveShelf(drag.lastY);
  }, { passive: true });
  window.addEventListener('online', () => sync(settings(), account));

  app.addEventListener('click', event => {
    if (!editing() && (!ignoreClick || event.detail === 0)) return;
    if (ignoreClick && event.detail !== 0) ignoreClick = false;
    else if (editing() && event.target.closest('.shelf-remove')) {
      const shelf = locate(event.target).node;
      removeShelf(shelf, shelf.querySelector('.category-header h3').textContent.trim());
    } else if (editing() && event.target.closest('.resume-remove')) {
      const { node, group } = locate(event.target);
      const state = settings();
      const hidden = state.hidden[group] || [];
      save({ ...state, hidden: { ...state.hidden, [group]: [...new Set([...hidden, `${node.dataset.type}:${node.dataset.id}`])] } });
      node.nextElementSibling?.querySelector('.up-next-card')?.focus();
    } else if (event.target.closest('.main-nav, .provider-navigation, #searchToggle, #accountBtn')) {
      stop();
      return;
    } else if (!locate(event.target, true)) stop();
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  document.addEventListener('keydown', event => {
    if (!editing()) return;
    if (event.key === 'Escape') {
      if (grabbed) setGrabbed(null);
      else stop();
      event.stopImmediatePropagation();
      return;
    }
    const item = locate(event.target);
    if (headings.includes(event.target) && ['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      if (event.repeat) return;
      setGrabbed(grabbed === event.target ? null : event.target);
      if (grabbed) announce('Use Up and Down to move this row. Press Select again when done.');
      return;
    }
    if (item?.group === 'shelves' && grabbed === event.target && /^Arrow(Up|Down)$/.test(event.key)) {
      const down = event.key === 'ArrowDown';
      const next = adjacentShelf(item.node, down ? 'nextElementSibling' : 'previousElementSibling');
      if (next && reorder('shelves', item.node, down ? next.nextElementSibling : next)) {
        persistOrder('shelves');
        grabbed.focus({ preventScroll: true });
        grabbed.scrollIntoView({ block: 'nearest' });
      }
      event.preventDefault();
      return;
    }
    if (item && event.altKey && /^Arrow(Left|Right|Up|Down)$/.test(event.key)) {
      const direction = /Left|Up/.test(event.key) ? 'previousElementSibling' : 'nextElementSibling';
      const target = item.node[direction];
      if (target && entries(item.group).some(entry => entry.node === target) &&
          reorder(item.group, item.node, direction === 'nextElementSibling' ? target.nextElementSibling : target)) persistOrder(item.group);
      event.target.focus({ preventScroll: true });
      event.preventDefault();
    }
  }, true);

  const observer = new MutationObserver(apply);
  observer.observe(resume, { childList: true });
  observer.observe(catalogResume, { childList: true });
  new MutationObserver(() => {
    if (editingRoot === catalog && (catalog.classList.contains('hidden') || !catalog.hasAttribute('data-personalized'))) stop();
  }).observe(catalog, { attributes: true, attributeFilter: ['class', 'data-personalized'] });
  apply();
  const signedIn = account;
  if (signedIn) void getSupabaseClient()?.auth.getUser?.().then(({ data, error }) => {
    if (error || getCurrentAuthUser()?.id !== signedIn || data?.user?.id !== signedIn) return;
    const remote = data.user.user_metadata?.[FIELD];
    const local = settings();
    if (valid(remote) && remote.updatedAt > local.updatedAt) {
      prefs = remote;
      try { localStorage.setItem('opencloud.layout.' + signedIn, JSON.stringify(remote)); }
      catch { /* Keep the remote preferences in memory. */ }
      apply();
    } else if (local.updatedAt > (remote?.updatedAt || 0)) sync(local, signedIn);
  }).catch(() => {});

}
