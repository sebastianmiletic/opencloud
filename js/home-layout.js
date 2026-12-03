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

  function move(group, node, target) {
    const nodes = [...parent[group].children].filter(child => entries(group).some(entry => entry.node === child));
    const from = nodes.indexOf(node);
    const to = nodes.indexOf(target);
    if (from < 0 || to < 0 || from === to) return;
    const lookup = new Map(entries(group).map(entry => [entry.node, entry.id]));
    nodes.splice(to, 0, ...nodes.splice(from, 1));
    const state = settings();
    save({ ...state, order: { ...state.order, [group]: nodes.map(child => lookup.get(child)) } });
  }

  function edit() {
    navigateHome();
    apply();
    home.classList.add('layout-editing');
  }

  function stop() {
    home.classList.remove('layout-editing');
    drag?.node.classList.remove('layout-dragging');
    drag = null;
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
        drag = { ...item, id: event.pointerId, x: event.clientX, y: event.clientY, target: null };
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
    if (drag?.id !== event.pointerId || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
    drag.node.classList.add('layout-dragging');
    if (drag.group !== 'shelves') {
      drag.node.style.setProperty('--edit-x', `${event.clientX - drag.x}px`);
      drag.node.style.setProperty('--edit-y', `${event.clientY - drag.y}px`);
    }
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const item = target && (drag.group === 'shelves'
      ? { group: 'shelves', node: target.closest('#homeView > .category-section') }
      : locate(target));
    drag.target?.classList.remove('layout-target');
    drag.target = item?.group === drag.group && item.node !== drag.node ? item.node : null;
    drag.target?.classList.add('layout-target');
  }, { passive: true });

  function finish(event) {
    clearTimeout(hold);
    pointer = null;
    if (!drag || drag.id !== event.pointerId) return;
    const { node, target, group } = drag;
    const moved = node.classList.contains('layout-dragging');
    node.classList.remove('layout-dragging');
    node.style.removeProperty('--edit-x');
    node.style.removeProperty('--edit-y');
    target?.classList.remove('layout-target');
    if (target && event.type === 'pointerup') move(group, node, target);
    ignoreClick = moved;
    drag = null;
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
      move(item.group, item.node, item.node[direction]);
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
