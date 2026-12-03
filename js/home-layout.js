import { getCurrentAuthUser, getSupabaseClient } from './auth.js';

const FIELD = 'opencloud_home_layout';
const defaults = () => ({ order: {}, hidden: {}, updatedAt: 0 });
const valid = state => state && state.order && state.hidden && typeof state.updatedAt === 'number';

export function initHomeLayout(navigateHome) {
  const home = document.getElementById('homeView');
  const resume = document.getElementById('continueWatchingRow');
  const apps = home.querySelector('.watch-apps-row');
  const defaultApps = [...apps.children];
  const shelves = [...home.querySelectorAll(':scope > .category-section')];
  const app = document.getElementById('appContainer');
  const editing = () => home.classList.contains('layout-editing');
  const parent = { shelves: home, apps, resume };
  let account;
  let prefs;
  let hold;
  let pointer;
  let drag;
  let ignoreClick = false;
  let syncRun = Promise.resolve();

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
    const nodes = group === 'apps' ? defaultApps : [...resume.children]
      .sort((a, b) => Number(a.dataset.defaultOrder) - Number(b.dataset.defaultOrder));
    return nodes.map(node => ({ id: group === 'apps' ? node.dataset.watchApp : `${node.dataset.type}:${node.dataset.id}`, node }));
  }

  function apply() {
    if (drag?.started) return;
    const state = settings();
    for (const group of ['shelves', 'apps', 'resume']) {
      const order = state.order[group] || [];
      const rank = id => order.includes(id) ? order.indexOf(id) : Infinity;
      const list = entries(group).sort((a, b) => rank(a.id) - rank(b.id));
      let next = parent[group].children[parent[group].children.length - list.length];
      for (const { node, id } of list) {
        node.toggleAttribute('data-layout-hidden', state.hidden[group]?.includes(id) === true);
        if (node === next) next = next.nextElementSibling;
        else parent[group].insertBefore(node, next || null);
      }
    }
  }

  function save(next) {
    prefs = { ...next, updatedAt: Math.max(Date.now(), (settings().updatedAt || 0) + 1) };
    try { localStorage.setItem('opencloud.layout.' + (account || 'local'), JSON.stringify(prefs)); }
    catch { /* Keep this session's settings and still sync to the account. */ }
    sync(prefs, account);
    apply();
  }

  function locate(target) {
    const resumeCard = target.closest('.home-resume-item');
    if (resumeCard) return { group: 'resume', node: resumeCard };
    const appCard = target.closest('.watch-app-card');
    if (appCard) return { group: 'apps', node: appCard };
    const shelf = target.closest('.category-header')?.parentElement;
    if (shelves.includes(shelf)) return { group: 'shelves', node: shelf };
    return null;
  }

  const shifts = new WeakMap();

  function persistOrder(group) {
    const lookup = new Map(entries(group).map(item => [item.node, item.id]));
    const order = [...parent[group].children].filter(node => lookup.has(node)).map(node => lookup.get(node));
    const state = settings();
    save({ ...state, order: { ...state.order, [group]: order } });
  }

  function reorder(group, node, before) {
    if (node.nextElementSibling === before || before === node) return false;
    const peers = entries(group).map(item => item.node).filter(item => item !== node && item.getClientRects().length);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const bounds = reduced ? [] : peers.map(item => item.getBoundingClientRect());
    parent[group].insertBefore(node, before);
    if (!reduced) peers.forEach((item, index) => {
      shifts.get(item)?.cancel();
      const rect = item.getBoundingClientRect();
      const dx = bounds[index].left - rect.left;
      const dy = bounds[index].top - rect.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      shifts.set(item, item.animate([
        { transform: `translate(${dx}px, ${dy}px)` },
        { transform: 'translate(0, 0)' }
      ], { duration: 180, easing: 'cubic-bezier(.22,1,.36,1)' }));
    });
    return true;
  }

  function clearDrag(commit = false) {
    if (!drag) return;
    const { node, group, started, changed } = drag;
    node.classList.remove('layout-dragging');
    node.style.removeProperty('--edit-x');
    node.style.removeProperty('--edit-y');
    drag = null;
    if (!started) return;
    ignoreClick = true;
    if (changed && commit && node.parentElement === parent[group]) persistOrder(group);
    else apply();
  }

  function moveDuringDrag(x, y) {
    const { node, group, origin } = drag;
    if (!node.isConnected || node.parentElement !== parent[group]) { clearDrag(); return; }
    const peers = [...parent[group].children]
      .filter(item => item !== node && item.getClientRects().length &&
        (group !== 'shelves' || shelves.includes(item)));
    // The hovered row or tile keeps its slot until the pointer moves past it.
    const beneath = document.elementFromPoint(x, y);
    const target = beneath && (group === 'shelves'
      ? beneath.closest('#homeView > .category-section') : locate(beneath)?.node);
    if (target && target !== node && target.parentElement === parent[group] &&
        target !== drag.lastTarget && peers.includes(target)) {
      const following = Boolean(node.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING);
      const bounds = target.getBoundingClientRect();
      const passedMidpoint = group === 'shelves'
        ? (y > bounds.top + bounds.height / 2) === following
        : (x > bounds.left + bounds.width / 2) === following;
      if (passedMidpoint && reorder(group, node, following ? target.nextElementSibling : target)) {
        drag.lastTarget = target;
        drag.changed = true;
      }
    } else if (!target) drag.lastTarget = null;
    if (group !== 'shelves') {
      const rect = node.getBoundingClientRect();
      const left = rect.left - drag.offsetX;
      const top = rect.top - drag.offsetY;
      drag.offsetX = x - drag.x + origin.left - left;
      drag.offsetY = y - drag.y + origin.top - top;
      node.style.setProperty('--edit-x', `${drag.offsetX}px`);
      node.style.setProperty('--edit-y', `${drag.offsetY}px`);
    }
  }

  function edit() {
    navigateHome();
    apply();
    home.classList.add('layout-editing');
  }

  function stop() {
    home.classList.remove('layout-editing');
    clearDrag();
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
      const item = locate(event.target);
      if (item && !event.target.closest('.resume-remove, .see-all-btn')) {
        drag = { ...item, id: event.pointerId, x: event.clientX, y: event.clientY,
          origin: item.node.getBoundingClientRect(), offsetX: 0, offsetY: 0 };
        if (event.pointerType === 'mouse') event.preventDefault();
      }
      return;
    }
    if (!event.target.closest('#mainContent, .main-header') ||
        event.target.closest('button, a, input, select, dialog, .hero-info')) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    hold = setTimeout(() => { ignoreClick = true; edit(); }, 550);
  });

  window.addEventListener('pointermove', event => {
    if (pointer?.id === event.pointerId && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 10) clearTimeout(hold);
    if (drag?.id !== event.pointerId) return;
    if (!drag.started) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
      drag.started = true;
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
  window.addEventListener('scroll', () => clearTimeout(hold), { passive: true });
  window.addEventListener('online', () => sync(settings(), account));

  app.addEventListener('click', event => {
    if (!editing() && !ignoreClick) return;
    if (ignoreClick) ignoreClick = false;
    else if (event.target.closest('.resume-remove')) {
      const node = event.target.closest('.home-resume-item');
      const state = settings();
      const hidden = state.hidden.resume || [];
      save({ ...state, hidden: { ...state.hidden, resume: [...new Set([...hidden, `${node.dataset.type}:${node.dataset.id}`])] } });
      node.nextElementSibling?.querySelector('.up-next-card')?.focus();
    } else if (event.target.closest('.main-nav, #searchToggle, #accountBtn')) {
      stop();
      return;
    } else if (!locate(event.target)) stop();
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  document.addEventListener('keydown', event => {
    if (!editing()) return;
    if (event.key === 'Escape') { stop(); event.stopImmediatePropagation(); return; }
    const item = locate(event.target);
    if (item && event.altKey && /^Arrow(Left|Right|Up|Down)$/.test(event.key)) {
      const direction = /Left|Up/.test(event.key) ? 'previousElementSibling' : 'nextElementSibling';
      const target = item.node[direction];
      if (target && entries(item.group).some(entry => entry.node === target) &&
          reorder(item.group, item.node, direction === 'nextElementSibling' ? target.nextElementSibling : target)) persistOrder(item.group);
      event.target.focus({ preventScroll: true });
      event.preventDefault();
    }
  }, true);

  new MutationObserver(apply).observe(resume, { childList: true });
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
