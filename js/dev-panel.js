/** Owner-only Dev workspace and signed-in installation authorization. */

import { setAccountMenu } from './accessibility.js';
import { clearRevokedSession } from './auth.js';
import {
  banDevUser,
  fetchDevSummary,
  fetchDevUserDetail,
  fetchDevUsers,
  forceSignOutDevUser,
  getMyAccess,
  heartbeatInstallation,
  restoreDevUser,
  suspendDevUser
} from './sync.js';
import { showToast } from './utils.js';
import { getInstallationIdentity, isRecentlyOnline } from './dev-panel-policy.js';

const PAGE_SIZE = 50;
const HEARTBEAT_INTERVAL_MS = 60000;
const RETRY_DELAY_MS = 10000;

let accessTimer = null;
let devInitialized = false;
let isOwner = false;
let currentUsers = [];
let selectedUserId = null;
let pageOffset = 0;
let totalUsers = 0;
let searchTimer = null;
let refreshRun = 0;
let detailRun = 0;
let detailTab = 'Overview';

const devVisible = () => isOwner && !document.getElementById('devView')?.classList.contains('hidden');

function currentDeviceKind() {
  if (document.body.classList.contains('device-tv')) return 'tv';
  if (document.body.classList.contains('device-phone')) return 'phone';
  return 'laptop';
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function showAccessGate(kind, reason = '') {
  const gate = document.getElementById('accessGate');
  const title = document.getElementById('accessGateTitle');
  const message = document.getElementById('accessGateMessage');
  const retry = document.getElementById('accessRetryBtn');
  if (!gate || !title || !message || !retry) return;
  if (!retry.dataset.bound) {
    retry.dataset.bound = 'true';
    retry.addEventListener('click', () => location.reload());
  }

  if (kind === 'suspended' || kind === 'banned') {
    title.textContent = kind === 'banned' ? 'Account banned' : 'Account suspended';
    message.textContent = reason || 'This account no longer has access to OpenCloud. Contact the owner if you believe this is a mistake.';
    retry.textContent = 'Return to sign in';
  } else {
    title.textContent = 'Connection required';
    message.textContent = 'OpenCloud needs an online account check to continue. Check your connection and try again.';
    retry.textContent = 'Try again';
  }
  gate.classList.remove('hidden');
  retry.focus();
}

export function showConnectionRequired() {
  showAccessGate('connection');
}

function hideAccessGate() {
  document.getElementById('accessGate')?.classList.add('hidden');
}

async function checkAccessWithRetries(attempts = 3) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const access = await getMyAccess();
      if (!access || access.state === 'signed_out') throw new Error('Signed-in authorization is unavailable');
      return access;
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) await sleep(RETRY_DELAY_MS);
    }
  }
  throw lastError || new Error('Authorization failed');
}

function configureOwnerAccess(allowed) {
  isOwner = allowed === true;
  const button = document.getElementById('devPanelBtn');
  button?.classList.toggle('hidden', !isOwner);
  if (!isOwner && !document.getElementById('devView')?.classList.contains('hidden')) {
    closeDevPanel();
  }
}

async function runAuthorizationCycle() {
  try {
    const access = await checkAccessWithRetries();
    if (access.state === 'suspended' || access.state === 'banned') {
      configureOwnerAccess(false);
      await clearRevokedSession();
      showAccessGate(access.state, access.reason);
      return false;
    }
    configureOwnerAccess(access.isOwner);
    await heartbeatInstallation(getInstallationIdentity(window.ENV || {}, currentDeviceKind()));
    hideAccessGate();
    return true;
  } catch (error) {
    console.error('[Access] Authorization check failed:', error);
    configureOwnerAccess(false);
    showAccessGate('connection');
    return false;
  }
}

export async function initializeSignedInRuntime() {
  const allowed = await runAuthorizationCycle();
  clearInterval(accessTimer);
  accessTimer = setInterval(() => {
    runAuthorizationCycle().catch(error => console.error('[Access] Periodic check failed:', error));
  }, HEARTBEAT_INTERVAL_MS);
  return allowed;
}

export function stopSignedInRuntime() {
  clearInterval(accessTimer);
  accessTimer = null;
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = String(value ?? '');
}

function formatDate(value, includeTime = true) {
  if (!value) return 'Never';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Unknown';
  return includeTime
    ? date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
    : date.toLocaleDateString([], { dateStyle: 'medium' });
}

function statusFor(user) {
  if (user.access_state === 'banned') return { label: 'Banned', className: 'banned' };
  if (user.access_state === 'suspended') return { label: 'Suspended', className: 'suspended' };
  if (user.is_online || isRecentlyOnline(user.last_seen_at)) return { label: 'Online', className: 'online' };
  return { label: 'Offline', className: 'offline' };
}

function appendText(parent, tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  parent.appendChild(element);
  return element;
}

function renderLoading() {
  const list = document.getElementById('devUserList');
  if (!list) return;
  list.replaceChildren();
  const row = document.createElement('tr');
  const cell = document.createElement('td');
  cell.colSpan = 6;
  cell.className = 'dev-table-state';
  cell.textContent = 'Loading accounts...';
  row.appendChild(cell);
  list.appendChild(row);
}

function renderUsers() {
  const list = document.getElementById('devUserList');
  if (!list) return;
  list.replaceChildren();

  if (!currentUsers.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 6;
    cell.className = 'dev-table-state';
    cell.textContent = 'No accounts match this view.';
    row.appendChild(cell);
    list.appendChild(row);
  }

  currentUsers.forEach(user => {
    const row = document.createElement('tr');
    row.dataset.userId = user.id;
    row.classList.toggle('selected', user.id === selectedUserId);

    const identityCell = document.createElement('td');
    const identity = document.createElement('div');
    identity.className = 'dev-user-cell';
    const avatar = appendText(identity, 'span', 'dev-user-avatar', (user.username || user.email || 'U').charAt(0).toUpperCase());
    avatar.setAttribute('aria-hidden', 'true');
    const identityText = document.createElement('span');
    appendText(identityText, 'span', 'dev-user-name', user.username || 'User');
    appendText(identityText, 'span', 'dev-user-email', user.email || 'No email');
    identity.appendChild(identityText);
    identityCell.appendChild(identity);
    row.appendChild(identityCell);

    const userStatus = statusFor(user);
    const statusCell = document.createElement('td');
    appendText(statusCell, 'span', `dev-status ${userStatus.className}`, userStatus.label);
    row.appendChild(statusCell);

    appendText(row, 'td', '', formatDate(user.last_seen_at));
    appendText(row, 'td', '', String(user.installation_count || 0));

    const clientCell = document.createElement('td');
    appendText(clientCell, 'span', 'dev-client', user.latest_version || 'No client');
    appendText(clientCell.querySelector('.dev-client'), 'small', '', [user.latest_platform, user.latest_architecture, user.latest_device_kind].filter(Boolean).join(' · ') || 'No installation');
    row.appendChild(clientCell);

    const actionCell = document.createElement('td');
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'dev-row-action';
    action.setAttribute('aria-label', `Open ${user.username || 'user'} details`);
    action.setAttribute('aria-pressed', String(user.id === selectedUserId));
    const icon = document.createElement('i');
    icon.className = 'fas fa-chevron-right';
    icon.setAttribute('aria-hidden', 'true');
    action.appendChild(icon);
    actionCell.appendChild(action);
    row.appendChild(actionCell);

    row.addEventListener('click', () => selectUser(user.id, true));
    list.appendChild(row);
  });

  const start = totalUsers ? pageOffset + 1 : 0;
  const end = Math.min(pageOffset + currentUsers.length, totalUsers);
  setText('devPaginationText', totalUsers ? `${start}–${end} of ${totalUsers} accounts` : '0 accounts');
  const previous = document.getElementById('devPreviousBtn');
  const next = document.getElementById('devNextBtn');
  if (previous) previous.disabled = pageOffset === 0;
  if (next) next.disabled = pageOffset + PAGE_SIZE >= totalUsers;
}

function makeDetailList(items) {
  const list = document.createElement('ul');
  list.className = 'dev-detail-list';
  items.forEach(item => {
    const row = document.createElement('li');
    appendText(row, 'span', '', item.primary);
    if (item.secondary) appendText(row, 'small', '', item.secondary);
    list.appendChild(row);
  });
  return list;
}

function formatDuration(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  if (total < 60) return `${Math.round(total)} sec`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.round((total % 3600) / 60);
  return hours ? `${hours} hr ${minutes} min` : `${minutes} min`;
}

function viewingLabel(item) {
  const episode = item.mediaType === 'tv' && item.season != null
    ? ` · S${item.season} E${item.episode || 1}`
    : '';
  return `${item.title || 'Untitled'}${episode}`;
}

function auditLabel(action) {
  return ({
    force_sign_out: 'Forced sign-out',
    suspend: 'Access suspended',
    ban: 'Account banned',
    restore: 'Access restored'
  })[action] || 'Access changed';
}

function appendStatGrid(parent, stats) {
  const grid = document.createElement('div');
  grid.className = 'dev-stat-grid';
  [
    ['App time', formatDuration(stats.appActiveSeconds)],
    ['App sessions', stats.appSessions || 0],
    ['Watch time', formatDuration(stats.watchSeconds)],
    ['Watch sessions', stats.watchSessions || 0],
    ['Titles watched', stats.watchedTitles || 0],
    ['Active days', stats.watchDays || 0]
  ].forEach(([label, value]) => {
    const item = document.createElement('div');
    appendText(item, 'span', '', label);
    appendText(item, 'strong', '', value);
    grid.appendChild(item);
  });
  parent.appendChild(grid);
}

function appendConfirmedAction(parent, { label, confirmLabel, warning, className = '', run, success }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `btn btn-secondary ${className}`.trim();
  button.textContent = label;
  parent.appendChild(button);

  const confirmation = document.createElement('div');
  confirmation.className = 'dev-action-confirm hidden';
  appendText(confirmation, 'p', 'dev-user-email', warning);
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = `btn btn-secondary ${className}`.trim();
  confirm.textContent = confirmLabel;
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn btn-secondary dev-cancel-action';
  cancel.textContent = 'Cancel';
  confirmation.append(confirm, cancel);
  parent.appendChild(confirmation);

  button.addEventListener('click', () => {
    parent.querySelector('.dev-action-confirm:not(.hidden) .dev-cancel-action')?.click();
    button.classList.add('hidden');
    confirmation.classList.remove('hidden');
    confirm.focus();
  });
  cancel.addEventListener('click', () => {
    confirmation.classList.add('hidden');
    button.classList.remove('hidden');
    button.focus();
  });
  confirm.addEventListener('click', async () => {
    const available = [...parent.querySelectorAll('button:not(:disabled)')];
    available.forEach(control => { control.disabled = true; });
    parent.setAttribute('aria-busy', 'true');
    try {
      await run();
      showToast(success, 'success');
      await refreshDevData(selectedUserId);
    } catch (error) {
      console.error(`[Dev] ${label} failed:`, error);
      showToast(error?.message || `${label} failed`, 'error');
    } finally {
      available.forEach(control => { control.disabled = false; });
      parent.setAttribute('aria-busy', 'false');
    }
  });
}

function renderDetail(user, detail) {
  const container = document.getElementById('devDetail');
  if (!container || user.id !== selectedUserId) return;
  container.replaceChildren();

  const header = document.createElement('header');
  header.className = 'dev-detail-header';
  appendText(header, 'h2', '', user.username || 'User');
  appendText(header, 'p', '', user.email || 'No email');
  appendText(header, 'p', '', `Joined ${formatDate(user.joined_at, false)}`);
  const state = statusFor(user);
  appendText(header, 'span', `dev-status ${state.className}`, state.label);
  container.appendChild(header);

  const activity = document.createElement('section');
  activity.className = 'dev-detail-section';
  appendText(activity, 'h3', '', 'Activity overview');
  appendStatGrid(activity, detail.stats || {});

  const viewing = document.createElement('section');
  viewing.className = 'dev-detail-section';
  appendText(viewing, 'h3', '', 'Recent viewing');
  const viewingItems = (detail.recentViewing || []).map(item => ({
    primary: viewingLabel(item),
    secondary: `${formatDate(item.watchedAt)}${item.durationSeconds ? ` · ${formatDuration(item.durationSeconds)}` : ''}`
  }));
  viewing.appendChild(makeDetailList(viewingItems.length ? viewingItems : [{ primary: 'No viewing history recorded' }]));

  const sessions = document.createElement('section');
  sessions.className = 'dev-detail-section';
  appendText(sessions, 'h3', '', 'Recent watch sessions');
  const sessionItems = (detail.recentSessions || []).map(item => ({
    primary: viewingLabel(item),
    secondary: `${formatDate(item.startedAt)} · ${formatDuration(item.durationSeconds)}`
  }));
  sessions.appendChild(makeDetailList(sessionItems.length ? sessionItems : [{ primary: 'No watch sessions recorded' }]));

  const installations = document.createElement('section');
  installations.className = 'dev-detail-section';
  appendText(installations, 'h3', '', 'Installations');
  const installationItems = (detail.installations || []).map(install => ({
    primary: `OpenCloud ${install.appVersion || 'Unknown'} · ${install.deviceKind || 'Unknown device'}`,
    secondary: `${install.platform || 'Unknown'} · ${install.architecture || 'Unknown'} · ${install.isOnline ? 'Online since' : 'Last seen'} ${formatDate(install.lastSeenAt)}`
  }));
  installations.appendChild(makeDetailList(installationItems.length ? installationItems : [{ primary: 'No signed-in installations yet' }]));

  const audit = document.createElement('section');
  audit.className = 'dev-detail-section';
  appendText(audit, 'h3', '', 'Access history');
  const auditItems = (detail.audit || []).map(entry => ({
    primary: auditLabel(entry.action),
    secondary: `${formatDate(entry.createdAt)}${entry.reason ? ` · ${entry.reason}` : ''}`
  }));
  audit.appendChild(makeDetailList(auditItems.length ? auditItems : [{ primary: 'No access changes' }]));

  const access = document.createElement('section');
  access.className = 'dev-detail-section';
  appendText(access, 'h3', '', 'Access control');
  const actionArea = document.createElement('div');
  actionArea.className = 'dev-access-actions';

  if (user.is_owner) {
    appendText(access, 'p', 'dev-user-email', 'This is the sole owner account. Remote sign-out, suspension, and banning are blocked by the server.');
  } else if (user.access_state === 'suspended' || user.access_state === 'banned') {
    appendText(access, 'p', 'dev-user-email', `${user.access_state === 'banned' ? 'Ban' : 'Suspension'} reason: ${user.access_reason || 'No reason provided.'}`);
    appendConfirmedAction(actionArea, {
      label: 'Restore access', confirmLabel: 'Confirm restoration',
      warning: 'Allow this account to sign in and use cloud data again?',
      run: () => restoreDevUser(user.id), success: 'Access restored'
    });
  } else {
    const reason = document.createElement('textarea');
    reason.className = 'dev-reason-input';
    reason.maxLength = 500;
    reason.placeholder = 'Reason for suspension or ban (optional)';
    reason.setAttribute('aria-label', 'Reason for suspension or ban');
    actionArea.appendChild(reason);
    appendConfirmedAction(actionArea, {
      label: 'Force sign out', confirmLabel: 'Sign out now',
      warning: 'End all current sessions. The account can sign in again immediately.',
      run: () => forceSignOutDevUser(user.id), success: 'User signed out'
    });
    appendConfirmedAction(actionArea, {
      label: 'Suspend access', confirmLabel: 'Confirm suspension', className: 'warning',
      warning: 'Block access and end all sessions. User data is preserved until you restore access.',
      run: () => suspendDevUser(user.id, reason.value.trim()), success: 'Account suspended'
    });
    appendConfirmedAction(actionArea, {
      label: 'Ban account', confirmLabel: 'Confirm ban', className: 'danger',
      warning: 'Ban this account and end all sessions. User data is preserved until you restore access.',
      run: () => banDevUser(user.id, reason.value.trim()), success: 'Account banned'
    });
  }

  if (!user.is_owner) access.appendChild(actionArea);
  const tabs = document.createElement('div');
  tabs.className = 'dev-detail-tabs';
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Account details');
  const panels = [
    ['Overview', [activity]], ['Devices', [installations]],
    ['Viewing', [viewing, sessions]], ['Access', [access, audit]]
  ].map(([label, sections]) => {
    const panel = document.createElement('div');
    panel.id = `dev-detail-${label.toLowerCase()}`;
    panel.append(...sections);
    const tab = appendText(tabs, 'button', 'sports-pill', label);
    tab.type = 'button';
    tab.setAttribute('aria-controls', panel.id);
    tab.onclick = () => { detailTab = label; updateTabs(); };
    return { label, tab, panel };
  });
  function updateTabs() {
    for (const item of panels) {
      item.panel.hidden = item.label !== detailTab;
      item.tab.setAttribute('aria-pressed', String(!item.panel.hidden));
    }
  }
  updateTabs();
  container.append(tabs, ...panels.map(item => item.panel));
}

async function selectUser(userId, explicit = false) {
  if (!devVisible()) return;
  const run = ++detailRun;
  if (selectedUserId !== userId) detailTab = 'Overview';
  selectedUserId = userId;
  document.querySelectorAll('#devUserList tr[data-user-id]').forEach(row => {
    const selected = row.dataset.userId === userId;
    row.classList.toggle('selected', selected);
    row.querySelector('button')?.setAttribute('aria-pressed', String(selected));
  });
  const user = currentUsers.find(candidate => candidate.id === userId);
  const container = document.getElementById('devDetail');
  if (!user || !container) return;
  container.replaceChildren();
  const loading = document.createElement('div');
  loading.className = 'dev-detail-empty';
  loading.setAttribute('role', 'status');
  appendText(loading, 'p', '', 'Loading account details…');
  container.append(loading);
  if (explicit && matchMedia('(max-width: 980px)').matches) {
    container.scrollIntoView({ block: 'start' });
    container.focus({ preventScroll: true });
  }
  try {
    const detail = await fetchDevUserDetail(userId);
    if (run === detailRun && devVisible()) renderDetail(user, detail || {});
  } catch (error) {
    if (run !== detailRun || !devVisible()) return;
    console.error('[Dev] Detail failed:', error);
    container.replaceChildren();
    const failed = document.createElement('div');
    failed.className = 'dev-detail-empty';
    appendText(failed, 'p', '', 'Account details could not be loaded.');
    const retry = appendText(failed, 'button', 'btn btn-secondary', 'Retry');
    retry.type = 'button';
    retry.onclick = () => selectUser(userId);
    container.append(failed);
  }
}

async function refreshDevData(reselectId = selectedUserId) {
  if (!devVisible()) return;
  const run = ++refreshRun;
  detailRun++;
  const refresh = document.getElementById('devRefreshBtn');
  const list = document.getElementById('devUserList');
  const previous = document.getElementById('devPreviousBtn');
  const next = document.getElementById('devNextBtn');
  refresh.disabled = previous.disabled = next.disabled = true;
  list.setAttribute('aria-busy', 'true');
  renderLoading();
  const query = document.getElementById('devSearch')?.value?.trim() || '';
  const status = document.getElementById('devStatusFilter')?.value || 'all';
  try {
    const [summary, userPage] = await Promise.all([
      fetchDevSummary(),
      fetchDevUsers({ query, status, limit: PAGE_SIZE, offset: pageOffset })
    ]);
    if (run !== refreshRun || !devVisible()) return;
    setText('devAccounts', summary?.accounts || 0);
    setText('devInstallations', summary?.installations || 0);
    setText('devOnlineUsers', summary?.onlineUsers || 0);
    setText('devOnlineInstallations', summary?.onlineInstallations || 0);
    setText('devSuspended', summary?.suspended || 0);
    setText('devBanned', summary?.banned || 0);
    setText('devUpdatedAt', `Updated ${formatDate(summary?.generatedAt || new Date().toISOString())}`);
    currentUsers = Array.isArray(userPage?.users) ? userPage.users : [];
    totalUsers = Number(userPage?.total) || 0;
    if (reselectId && currentUsers.some(user => user.id === reselectId)) selectedUserId = reselectId;
    else {
      selectedUserId = null;
      const detail = document.getElementById('devDetail');
      detail.replaceChildren();
      appendText(detail, 'div', 'dev-detail-empty', 'Select an account');
    }
    renderUsers();
    if (selectedUserId) await selectUser(selectedUserId);
  } catch (error) {
    if (run !== refreshRun || !devVisible()) return;
    console.error('[Dev] Refresh failed:', error);
    if (list) {
      list.replaceChildren();
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 6;
      cell.className = 'dev-table-state';
      cell.textContent = error?.message?.includes('denied') ? 'Dev access denied.' : 'Accounts could not be loaded.';
      row.appendChild(cell);
      list.appendChild(row);
    }
  } finally {
    if (run === refreshRun) {
      refresh.disabled = false;
      list.setAttribute('aria-busy', 'false');
    }
  }
}

function closeDevPanel() {
  clearTimeout(searchTimer);
  detailRun++;
  document.getElementById('devView')?.classList.add('hidden');
  const home = document.getElementById('homeView');
  home?.classList.remove('hidden');
  document.querySelector('.nav-btn[data-tab="home"]')?.click();
  document.getElementById('mainContent')?.focus();
}

async function openDevPanel() {
  if (!isOwner) {
    showToast('Dev access denied', 'error');
    return;
  }
  setAccountMenu(false);
  document.querySelectorAll('#mainContent > section').forEach(section => section.classList.add('hidden'));
  document.querySelectorAll('.nav-btn').forEach(button => {
    button.classList.remove('active');
    button.removeAttribute('aria-current');
  });
  document.getElementById('watchHistoryBtn')?.removeAttribute('aria-current');
  document.getElementById('devView')?.classList.remove('hidden');
  window.scrollTo(0, 0);
  document.getElementById('devTitle')?.focus?.();
  await refreshDevData();
}

export function initDevPanel() {
  if (devInitialized) return;
  devInitialized = true;
  document.getElementById('devPanelBtn')?.addEventListener('click', event => {
    event.stopPropagation();
    openDevPanel().catch(error => console.error('[Dev] Open failed:', error));
  });
  document.getElementById('devBackBtn')?.addEventListener('click', closeDevPanel);
  document.getElementById('devRefreshBtn')?.addEventListener('click', () => refreshDevData());
  document.getElementById('devStatusFilter')?.addEventListener('change', () => {
    pageOffset = 0;
    refreshDevData();
  });
  document.getElementById('devSearch')?.addEventListener('input', () => {
    refreshRun++;
    detailRun++;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      pageOffset = 0;
      refreshDevData();
    }, 250);
  });
  document.getElementById('devPreviousBtn')?.addEventListener('click', () => {
    pageOffset = Math.max(0, pageOffset - PAGE_SIZE);
    refreshDevData();
  });
  document.getElementById('devNextBtn')?.addEventListener('click', () => {
    if (pageOffset + PAGE_SIZE < totalUsers) pageOffset += PAGE_SIZE;
    refreshDevData();
  });
}
