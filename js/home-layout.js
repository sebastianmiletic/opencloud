import { getCurrentAuthUser } from './auth.js';

export function initHomeLayout(navigateHome) {
  const home = document.getElementById('homeView');
  const editor = document.getElementById('layoutEditor');
  const done = document.getElementById('layoutDone');
  const content = document.getElementById('layoutGroups');
  const resume = document.getElementById('continueWatchingRow');
  const apps = home.querySelector('.watch-apps-row');
  const defaultApps = [...apps.children];
  const shelves = [...home.querySelectorAll(':scope > .category-section')];
  const key = () => 'opencloud.layout.' + (getCurrentAuthUser()?.id || 'local');
  const defaults = () => ({ order: {}, hidden: {} });
  let cacheKey;
  let prefs;
  let hold;
  let pointer;
  let dragged;
  let suppressUntil = 0;

  function settings() {
    if (cacheKey !== key()) {
      cacheKey = key();
      try { prefs = JSON.parse(localStorage.getItem(cacheKey)) || defaults(); }
      catch { prefs = defaults(); }
      if (!prefs.order || !prefs.hidden) prefs = defaults();
    }
    return prefs;
  }

  function entries(group) {
    if (group === 'shelves') return shelves.map(node => ({
      id: node.id || node.querySelector('.category-row').id, title: node.querySelector('h3').textContent, node
    }));
    return (group === 'apps' ? defaultApps : [...resume.children].sort((a, b) => Number(a.dataset.defaultOrder) - Number(b.dataset.defaultOrder))).map(node => ({
      id: group === 'apps' ? node.dataset.watchApp : `${node.dataset.type}:${node.dataset.id}`,
      title: node.querySelector(group === 'apps' ? 'span' : 'strong').textContent, node
    }));
  }

  function ordered(group) {
    const order = settings().order[group] || [];
    const rank = id => order.includes(id) ? order.indexOf(id) : Infinity;
    return entries(group).sort((a, b) => rank(a.id) - rank(b.id));
  }

  function apply() {
    for (const group of ['shelves', 'apps', 'resume']) {
      const list = ordered(group);
      const parent = { shelves: home, apps, resume }[group];
      let next = parent.children[parent.children.length - list.length];
      for (const { node, id } of list) {
        node.toggleAttribute('data-layout-hidden', settings().hidden[group]?.includes(id) === true);
        if (node === next) next = next.nextElementSibling;
        else parent.insertBefore(node, next || null);
      }
    }
  }

  function save() {
    try { localStorage.setItem(key(), JSON.stringify(settings())); } catch { /* Layout remains active for this session. */ }
    apply();
    if (!editor.hidden) draw();
  }

  function draw() {
    content.replaceChildren();
    for (const [group, heading] of [['shelves', 'Home rows'], ['apps', 'Watch By App'], ['resume', 'Continue Watching']]) {
      const title = document.createElement('h3');
      title.textContent = heading;
      const list = document.createElement('ul');
      const items = ordered(group);
      for (const [index, { id, title: name }] of items.entries()) {
        const row = document.createElement('li');
        row.draggable = true;
        row.ondragstart = event => {
          dragged = { group, index };
          event.dataTransfer.setData('text/plain', name);
        };
        row.ondragover = event => { if (dragged?.group === group) event.preventDefault(); };
        row.ondrop = event => {
          if (dragged?.group !== group) return;
          event.preventDefault();
          const order = items.map(item => item.id);
          order.splice(index, 0, ...order.splice(dragged.index, 1));
          settings().order[group] = order;
          save();
        };
        row.ondragend = () => { dragged = null; };
        const label = document.createElement('span');
        label.textContent = name;
        row.append(label);
        const button = (text, description, action, disabled = false) => {
          const control = document.createElement('button');
          control.type = 'button';
          control.textContent = text;
          control.setAttribute('aria-label', `${description} ${name}`);
          control.disabled = disabled;
          control.onclick = action;
          row.append(control);
        };
        for (const [step, symbol, direction] of [[-1, '↑', 'Move up'], [1, '↓', 'Move down']]) {
          const target = index + step;
          button(symbol, direction, () => {
            const order = items.map(item => item.id);
            [order[index], order[target]] = [order[target], order[index]];
            settings().order[group] = order;
            save();
            content.querySelectorAll('ul')[['shelves', 'apps', 'resume'].indexOf(group)]
              ?.children[target]?.querySelector(`[aria-label^="${direction}"]`)?.focus();
          }, target < 0 || target >= items.length);
        }
        if (group !== 'apps') {
          const hidden = settings().hidden[group] || [];
          const isHidden = hidden.includes(id);
          button(isHidden ? 'Show' : 'Hide', isHidden ? 'Show' : 'Hide', () => {
            settings().hidden[group] = isHidden ? hidden.filter(item => item !== id) : [...hidden, id];
            save();
          });
        }
        list.append(row);
      }
      content.append(title, list);
    }
  }

  function edit() {
    navigateHome();
    editor.hidden = false;
    home.classList.add('layout-editing');
    draw();
    done.focus({ preventScroll: true });
  }

  done.onclick = () => {
    editor.hidden = true;
    home.classList.remove('layout-editing');
  };
  document.getElementById('editHomeLayout').onclick = edit;
  document.getElementById('restoreHomeLayout').onclick = () => {
    prefs = defaults();
    cacheKey = key();
    save();
    document.getElementById('layoutSettingsStatus').textContent = 'Default home layout restored.';
  };

  const app = document.getElementById('appContainer');
  app.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.target.closest('#mainContent, .main-header') ||
        event.target.closest('button, a, input, select, dialog, .hero-info, .category-row, .layout-editor')) return;
    const { pointerId, clientX, clientY } = event;
    pointer = { pointerId, clientX, clientY };
    hold = setTimeout(() => {
      suppressUntil = performance.now() + 1200;
      edit();
    }, 550);
  });
  app.addEventListener('click', event => {
    if (performance.now() >= suppressUntil || event.target.closest('.layout-editor')) return;
    suppressUntil = 0;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  const cancel = () => { clearTimeout(hold); pointer = null; };
  for (const type of ['pointerup', 'pointercancel', 'scroll']) window.addEventListener(type, cancel, { passive: true });
  window.addEventListener('pointermove', event => {
    if (pointer?.pointerId === event.pointerId &&
      Math.hypot(event.clientX - pointer.clientX, event.clientY - pointer.clientY) > 10) cancel();
  }, { passive: true });
  new MutationObserver(() => { apply(); if (!editor.hidden) draw(); }).observe(resume, { childList: true });
  apply();
}
