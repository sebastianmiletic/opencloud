/** Open Cloud Settings */

import { fireTV, nativeFireTV } from './fire-tv.js';
import { setAccountMenu } from './accessibility.js';
import { getSettings, saveSettings, PROVIDERS, applyDeviceClass, applyAppearanceSettings, effectiveDeviceLayout, getActiveProvider } from './config.js';
import { showToast } from './utils.js';
import { initBlockerUI } from './blocker.js';
import { getCurrentUser, getLocalProfile, getWatchProgress, saveLocalProfile } from './storage.js';
import { getWatchSessions, aggregateStats } from './supabase.js';
import { localDayKey } from './watch-stats.js';
import { initUser, paintAccountAvatar } from './accounts.js';
import { getUserEmail, updatePassword, updateEmail, deleteAccount } from './auth.js';

let settings = getSettings();
let currentSettingsTab = 'general';
let statsRequest = 0;
const providerHealthScores = new Map();

const PRESET_COLORS = [
  '#ef4444', '#f97316', '#f59e0b', '#84cc16', '#10b981',
  '#06b6d4', '#3b82f6', '#6366f1', '#8b5cf6', '#d946ef', '#f43f5e'
];

export function initSettings() {
  applyDeviceClass();
  applyAppearanceSettings();
  const btn = document.getElementById('settingsBtn');
  const modal = document.getElementById('settingsModal');
  const close = document.getElementById('settingsClose');
  const cancel = document.getElementById('settingsCancel');
  const form = document.getElementById('settingsForm');
  const autoFailover = document.getElementById('settingsAutoFailover');

  if (btn) btn.addEventListener('click', (e) => {
    e.stopPropagation();
    setAccountMenu(false, true);
    openSettingsModal();
  });

  if (close) close.addEventListener('click', () => modal?.classList.add('hidden'));
  if (cancel) cancel.addEventListener('click', () => modal?.classList.add('hidden'));

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      await saveSettingsFromForm();
    });
  }

  autoFailover?.addEventListener('change', () => {
    settings = getSettings();
    settings.autoProviderFailover = autoFailover.checked;
    saveSettings(settings);
    showToast(autoFailover.checked ? 'Automatic failover enabled' : 'Automatic failover disabled', 'success');
  });

  document.getElementById('statsRetry')?.addEventListener('click', renderStatsTab);
  modal?.querySelector('.modal-overlay')?.addEventListener('click', () => modal.classList.add('hidden'));

  window.addEventListener('opencloud:provider-health', (event) => {
    const { provider, score, state } = event.detail || {};
    if (!provider || state === 'idle') return;
    providerHealthScores.set(provider, Math.max(1, Math.min(5, Number(score) || 1)));
    const modalOpen = !document.getElementById('settingsModal')?.classList.contains('hidden');
    if (modalOpen && currentSettingsTab === 'sources') renderProviderCards();
  });

  // Tab switching
  document.querySelectorAll('.settings-tab-btn').forEach(tabBtn => {
    tabBtn.addEventListener('click', () => {
      const tab = tabBtn.dataset.tab;
      switchSettingsTab(tab);
    });
  });

  // Avatar upload
  const avatarUploadBtn = document.getElementById('profileAvatarUploadBtn');
  const avatarInput = document.getElementById('profileAvatarInput');

  if (avatarUploadBtn && avatarInput) {
    avatarUploadBtn.addEventListener('click', () => avatarInput.click());
    avatarInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || file.size > 1024 * 1024) {
        showToast('Choose a PNG, JPEG, WebP, or GIF under 1 MB', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = async (evt) => {
        const base64 = evt.target.result;
        if (!await saveLocalProfile({ avatar_url: base64 })) {
          showToast('Avatar could not be saved', 'error');
          return;
        }
        initUser();
        initProfileAvatar();
        showToast('Avatar updated', 'success');
        window.dispatchEvent(new CustomEvent('profileUpdated'));
      };
      reader.readAsDataURL(file);
    });
  }

  // Color presets
  const presetsEl = document.getElementById('profileAvatarPresets');
  if (presetsEl) {
    presetsEl.innerHTML = PRESET_COLORS.map(color =>
      `<button type="button" class="avatar-preset" data-color="${color}" style="background:${color};width:2rem;height:2rem;border-radius:50%;border:2px solid transparent;" aria-label="Use avatar color ${color}"></button>`
    ).join('');
    presetsEl.querySelectorAll('.avatar-preset').forEach(p => {
      p.addEventListener('click', async () => {
        const color = p.dataset.color;
        if (!await saveLocalProfile({ avatar_color: color })) {
          showToast('Color could not be saved', 'error');
          return;
        }
        initUser();
        initProfileAvatar();
        showToast('Color updated', 'success');
      });
    });
  }

  // Account actions
  const passwordBtn = document.getElementById('accountUpdatePasswordBtn');
  const emailBtn = document.getElementById('accountUpdateEmailBtn');
  const deleteBtn = document.getElementById('accountDeleteBtn');

  if (passwordBtn) {
    passwordBtn.addEventListener('click', async () => {
      const input = document.getElementById('accountNewPassword');
      const pass = input?.value;
      if (!pass || pass.length < 6) { showToast('Password must be at least 6 characters', 'error'); return; }
      const { error } = await updatePassword(pass);
      if (!error) { showToast('Password updated', 'success'); input.value = ''; }
      else showToast(error?.message || 'Failed to update password', 'error');
    });
  }
  if (emailBtn) {
    emailBtn.addEventListener('click', async () => {
      const input = document.getElementById('accountNewEmail');
      const email = input?.value?.trim();
      if (!email) { showToast('Enter a valid email', 'error'); return; }
      const { error } = await updateEmail(email);
      if (!error) { showToast('Check your inbox for the email change confirmation', 'success'); input.value = ''; }
      else showToast(error?.message || 'Failed to update email', 'error');
    });
  }
  if (deleteBtn) {
    deleteBtn.addEventListener('click', async () => {
      const confirmed = confirm('Delete your account? This cannot be undone.');
      if (!confirmed) return;
      const { error } = await deleteAccount();
      if (!error) location.reload();
      else showToast('Failed to delete account', 'error');
    });
  }
}

function switchSettingsTab(tab) {
  currentSettingsTab = tab;
  document.querySelectorAll('.settings-tab-btn').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  document.querySelectorAll('.settings-tab-panel').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== tab));

  if (tab === 'stats') {
    renderStatsTab();
  }
  if (tab === 'blocker') {
    initBlockerUI();
  }
}

export function openSettingsModal() {
  const modal = document.getElementById('settingsModal');
  const profile = getLocalProfile(getCurrentUser());

  initProfileAvatar();
  const profileUsername = document.getElementById('profileUsername');
  if (profileUsername) profileUsername.value = profile.username || getCurrentUser();

  // Hydrate account email
  const currentEmailEl = document.getElementById('accountCurrentEmail');
  if (currentEmailEl) currentEmailEl.textContent = getUserEmail() || 'Not signed in';

  settings = getSettings();
  const deviceSelect = document.getElementById('settingsDevice');
  const autoPlay = document.getElementById('settingsAutoPlay');
  const autoFailover = document.getElementById('settingsAutoFailover');

  if (deviceSelect) {
    deviceSelect.value = effectiveDeviceLayout(settings);
    if (fireTV) deviceSelect.disabled = true;
  }
  if (autoPlay) autoPlay.checked = settings.autoPlay !== false;
  if (autoFailover) autoFailover.checked = settings.autoProviderFailover === true;

  // Always re-render provider cards so they're fresh when the Sources tab is shown
  renderProviderCards();
  switchSettingsTab('general');
  modal?.classList.remove('hidden');
}

function renderProviderCards() {
  const container = document.getElementById('settingsProviderCards');
  if (!container) return;

  const currentKey = nativeFireTV ? 'platinum' : getSettings().provider;

  // Sort: tier 1 (best) first, then alphabetical by name
  const sortedEntries = Object.entries(PROVIDERS)
    .filter(([, provider]) => provider.userVisible !== false)
    .filter(([key]) => !nativeFireTV || key === currentKey)
    .sort((a, b) => {
      const bestDiff = Number(b[1].rank === 'Best') - Number(a[1].rank === 'Best');
      if (bestDiff) return bestDiff;
      const tierA = a[1].tier ?? 99;
      const tierB = b[1].tier ?? 99;
      if (tierA !== tierB) return tierA - tierB;
      return a[1].name.localeCompare(b[1].name);
    });

  container.innerHTML = sortedEntries.map(([key, p]) => {
    const isActive = key === currentKey;
    const isBest = p.rank === 'Best';
    const rankLabel = p.rank || '';
    const badges = [];
    const healthScore = providerHealthScores.get(key);
    if (rankLabel) badges.push(`<span class="provider-badge badge-rank">${rankLabel}</span>`);
    (p.tags || []).forEach(tag => badges.push(`<span class="provider-badge badge-status badge-${tag.toLowerCase()}">${tag}</span>`));
    if (p.movie && p.tv) badges.push('<span class="provider-badge"><i class="fas fa-film"></i> Movies + TV</span>');
    else if (p.movie) badges.push('<span class="provider-badge"><i class="fas fa-film"></i> Movies</span>');
    else if (p.tv) badges.push('<span class="provider-badge"><i class="fas fa-tv"></i> TV</span>');
    if (p.quality === '4K') badges.push('<span class="provider-badge badge-4k">4K</span>');
    else if (p.quality) badges.push(`<span class="provider-badge">${p.quality}</span>`);
    if (p.subtitles) badges.push('<span class="provider-badge"><i class="fas fa-closed-captioning"></i> Subs</span>');
    if (p.speed) badges.push(`<span class="provider-badge"><i class="fas fa-bolt"></i> ${p.speed}</span>`);

    return `
      <div class="provider-card ${isActive ? 'active' : ''} ${isBest ? 'provider-best' : ''}" data-provider="${key}">
        <div class="provider-card-header">
          <div class="provider-card-name">${p.name}</div>
          <div class="provider-card-status">
            <span class="provider-health-mini ${healthScore ? `score-${healthScore}` : 'is-unmeasured'}" aria-label="${healthScore ? `${healthScore} out of 5 connection strength` : 'Connection strength is measured during playback'}">
              <span class="provider-signal" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></span>
              <small>${healthScore ? `${healthScore}/5` : 'Live in player'}</small>
            </span>
            <span class="provider-card-check">${isActive ? '<i class="fas fa-check-circle"></i>' : '<i class="far fa-circle"></i>'}</span>
          </div>
        </div>
        <div class="provider-card-badges">${badges.join('')}</div>
        <div class="provider-card-desc">${p.description}</div>
      </div>
    `;
  }).join('');

  if (nativeFireTV) return;
  container.querySelectorAll('.provider-card').forEach(card => {
    card.addEventListener('click', () => {
      const key = card.dataset.provider;
      settings.provider = key;
      saveSettings(settings);
      
      renderProviderCards();
      showToast(`Switched to ${PROVIDERS[key].name}`, 'success');
    });
  });
}

async function saveSettingsFromForm() {
  if (currentSettingsTab === 'account') {
    await saveProfile();
    return;
  }

  if (currentSettingsTab === 'sources' || currentSettingsTab === 'blocker' || currentSettingsTab === 'stats') {
    // These tabs auto-save on interaction; just close the modal
    document.getElementById('settingsModal')?.classList.add('hidden');
    return;
  }

  const device = document.getElementById('settingsDevice')?.value || 'laptop';
  const autoPlay = document.getElementById('settingsAutoPlay')?.checked ?? true;

  settings = { ...getSettings(), device, autoPlay };

  saveSettings(settings);
  
  applyDeviceClass();

  document.getElementById('settingsModal')?.classList.add('hidden');
}

async function saveProfile() {
  const input = document.getElementById('profileUsername');
  const name = input?.value?.trim();
  if (!name) { showToast('Name cannot be empty', 'error'); return; }
  if (!await saveLocalProfile({ username: name })) {
    showToast('Profile could not be saved', 'error');
    return;
  }
  initUser();
  showToast('Profile updated', 'success');
}

function initProfileAvatar() {
  const profile = getLocalProfile();
  paintAccountAvatar(document.getElementById('profileAvatar'), profile, profile.username || getCurrentUser());
}

/* ───── Stats Tab ───── */

async function renderStatsTab() {
  const run = ++statsRequest;
  const status = document.getElementById('statsStatus');
  const dashboard = document.getElementById('statsDashboard');
  const retry = document.getElementById('statsRetry');
  status.textContent = 'Loading your viewing activity…';
  retry.classList.add('hidden');
  dashboard.setAttribute('aria-busy', 'true');
  try {
    const sessions = await getWatchSessions(90, { strict: true });
    if (run !== statsRequest) return;
    const stats = aggregateStats(sessions);
    const minutes = Math.floor(stats.totalSeconds / 60);
    const elapsed = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m`
      : minutes > 0 ? `${minutes}m` : `${stats.totalSeconds}s`;
    document.getElementById('statsTotalHours').textContent = elapsed;
    document.getElementById('statsMoviesCount').textContent = stats.movies;
    document.getElementById('statsEpisodesCount').textContent = stats.episodes;
    document.getElementById('statsStreak').textContent = `${stats.streak} ${stats.streak === 1 ? 'day' : 'days'}`;
    const saved = Object.values(getWatchProgress()).filter(item => item.playbackSeconds > 0 ||
      Object.values(item.episodes || {}).some(episode => episode?.playbackSeconds > 0)).length;
    status.textContent = stats.totalSeconds > 0 ? 'Verified playback · Last 90 days'
      : `No measured playback in the last 90 days.${saved ? ` Saved progress is available for ${saved} ${saved === 1 ? 'title' : 'titles'}.` : ''}`;
    renderHeatmap(stats.daily);
    renderDayBars(stats.dayOfWeek);
  } catch {
    if (run !== statsRequest) return;
    status.textContent = 'Your viewing activity could not be loaded.';
    retry.classList.remove('hidden');
  } finally {
    if (run === statsRequest) dashboard.setAttribute('aria-busy', 'false');
  }
}

function renderHeatmap(daily) {
  const container = document.getElementById('statsHeatmap');
  if (!container) return;
  const cells = [];
  const days = 90;
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = localDayKey(d);
    const minutes = (daily[key] || 0) / 60;
    let level = 0;
    if (minutes > 0) level = 1;
    if (minutes >= 30) level = 2;
    if (minutes >= 60) level = 3;
    if (minutes >= 120) level = 4;
    if (minutes >= 180) level = 5;
    cells.push(`<div class="heatmap-cell level-${level}" title="${key}: ${Math.round(minutes)}m"></div>`);
  }
  container.innerHTML = cells.join('');


}

function renderDayBars(dayOfWeek) {
  const container = document.getElementById('statsDayBars');
  if (!container) return;
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const max = Math.max(...dayOfWeek, 1);
  container.innerHTML = days.map((label, i) => {
    const pct = Math.round((dayOfWeek[i] / max) * 100);
    const minutes = Math.round(dayOfWeek[i] / 60);
    return `
      <div class="stats-bar-row">
        <div class="stats-bar-label">${label}</div>
        <div class="stats-bar-track">
          <div class="stats-bar-fill" style="width:${pct}%"></div>
        </div>
        <div class="stats-bar-value">${minutes}m</div>
      </div>`;
  }).join('');
}
