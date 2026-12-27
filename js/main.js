/** Main App Entry Point */
import { initStorage, hydrateHistoryMetadata, hydrateCollectionMetadata, refreshWatchProgress, retryPendingWatchProgress } from './storage.js';
import { initUser } from './accounts.js';
import { initSettings } from './settings.js';
import { initPlayer } from './player.js';
import { initHero } from './hero.js';
import { showWhatsNewOnce } from './whats-new.js';
import { initBlocker } from './blocker.js';
import {
  initNav, initSearch, initModals, loadHomeCategories, openItemModal,
  addToUserCollection
} from './ui.js';
import { lockScroll, unlockScroll } from './utils.js';
import { applyAppearanceSettings, applyDeviceClass, hydrateSettingsFromCloud } from './config.js';
import { initSupabase, isSupabaseReachable, checkSession, signIn, signUp, getUserDisplayName, signOut } from './auth.js';
import { initUpdater } from './updater.js';
import { initAccessibility, setAccountMenu } from './accessibility.js';
import { muos } from './muos-mode.js';
import { initializeSignedInRuntime, showConnectionRequired, stopSignedInRuntime } from './account-access.js';
import { retryWatchSessions } from './supabase.js';
import { initSeasonalTheme } from './seasonal.js';

/* Global error handler */
window.onerror = (msg, url, line) => {
  console.error(`[Open Cloud Error] ${msg} at ${url}:${line}`);
};
window.addEventListener('unhandledrejection', (e) => {
  console.error('[Open Cloud Unhandled Promise]', e.reason);
});
function reconnectWatchProgress() {
  retryPendingWatchProgress();
  void retryWatchSessions();
  if (!document.body.classList.contains('player-active')) void refreshWatchProgress();
}

window.addEventListener('online', reconnectWatchProgress);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && navigator.onLine) reconnectWatchProgress();
});

/* Splash */
applyAppearanceSettings();
if (muos) applyDeviceClass();
initSeasonalTheme();

const startupTips = [
  'Hold an empty spot on Home to rearrange your tiles.',
  'In edit mode, tap × to remove a Continue tile.',
  'Search for a person to explore their film and TV credits.',
  'Search can find teams and match results as well as titles.',
  'Watch By App shows titles available on that service in your region.',
  'Save a title to My Collection to find it again later.',
  'Downloaded Movies lets you play saved files without a connection.',
  'Use the episode list in the player to jump to a different season.',
  'Change playback sources from the player menu if a stream stalls.',
  'Open Settings → General to restore your Home layout.'
];
let tipTimer;

function showStartup() {
  const app = document.getElementById('appContainer');
  const splash = document.getElementById('splashScreen');
  app.inert = true;
  app.setAttribute('aria-busy', 'true');
  splash.classList.remove('is-ready');
  splash.hidden = false;
  const tip = document.getElementById('splashTip');
  let index = Math.floor(Math.random() * startupTips.length);
  const rotate = () => { tip.textContent = startupTips[index++ % startupTips.length]; };
  clearInterval(tipTimer);
  rotate();
  tipTimer = setInterval(() => {
    if (splash.hidden) clearInterval(tipTimer);
    else rotate();
  }, 4200);
}

function revealApp() {
  clearInterval(tipTimer);
  const splash = document.getElementById('splashScreen');
  const app = document.getElementById('appContainer');
  app.classList.add('visible');
  app.inert = false;
  app.setAttribute('aria-busy', 'false');
  if (!splash || splash.hidden) return;
  splash.classList.add('is-ready');
  setTimeout(() => {
    if (splash.classList.contains('is-ready')) splash.hidden = true;
  }, 350);
}
initAccessibility();

/* Auth Modal Helpers */
function initAuthModal() {
  const modal = document.getElementById('authModal');
  const forms = { signin: document.getElementById('signinForm'), signup: document.getElementById('signupForm') };
  const status = document.getElementById('authStatus');
  const tabs = [...modal.querySelectorAll('[data-auth-tab]')];
  const card = modal.querySelector('.auth-card');
  const formContainer = modal.querySelector('.auth-forms');
  formContainer.dataset.mode = 'signin';
  for (const [mode, form] of Object.entries(forms)) {
    const inactive = mode !== 'signin';
    form.inert = inactive;
    form.setAttribute('aria-hidden', String(inactive));
    form.hidden = false;
  }
  let pending = false;
  let cardTransition;
  for (const tab of tabs) {
    tab.onclick = () => {
      const target = tab.dataset.authTab;
      const animate = target !== formContainer.dataset.mode && !modal.classList.contains('hidden') &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches;
      const previousTop = animate ? card.getBoundingClientRect().top : 0;
      cardTransition?.cancel();
      formContainer.dataset.mode = target;
      for (const item of tabs) {
        const active = item === tab;
        item.classList.toggle('active', active);
        item.setAttribute('aria-pressed', String(active));
        const form = forms[item.dataset.authTab];
        form.classList.toggle('active', active);
        form.inert = !active;
        form.setAttribute('aria-hidden', String(!active));
      }
      document.getElementById('authTitle').textContent = target === 'signin' ? 'Welcome back' : 'Create your account';
      status.textContent = '';
      if (animate && card.animate) {
        const offset = previousTop - card.getBoundingClientRect().top;
        cardTransition = card.animate([{ translate: `0 ${offset}px` }, { translate: '0 0' }],
          { duration: 210, easing: 'cubic-bezier(.22,.75,.25,1)' });
      }
    };
  }

  for (const [mode, form] of Object.entries(forms)) {
    form.onsubmit = async event => {
      event.preventDefault();
      if (pending) return;
      const signup = mode === 'signup';
      const email = document.getElementById(mode + 'Email').value.trim();
      const password = document.getElementById(mode + 'Password').value;
      const submit = form.querySelector('button[type="submit"]');
      const idle = submit.textContent;
      pending = true;
      submit.disabled = true;
      tabs.forEach(tab => { tab.disabled = true; });
      submit.textContent = signup ? 'Creating account…' : 'Signing in…';
      status.textContent = '';
      try {
        const result = signup ? await signUp(email, password, document.getElementById('signupUsername').value.trim())
          : await signIn(email, password);
        if (result.confirmEmail) {
          tabs[0].onclick();
          document.getElementById('signinEmail').value = email;
          status.textContent = 'Check your email to confirm your account, then sign in.';
          document.getElementById('signinPassword').focus();
          return;
        }
        if (result.error || !result.user) {
          status.textContent = result.error?.message || 'Access could not be verified.';
          return;
        }
        if (!await initializeSignedInRuntime()) return;
        modal.classList.add('hidden');
        unlockScroll();
        updateAuthUI(result.user);
        await enterSignedInApp();
      } catch {
        status.textContent = 'Could not connect. Try again.';
      } finally {
        form.querySelector('input[type="password"]').value = '';
        submit.textContent = idle;
        submit.disabled = false;
        pending = false;
        tabs.forEach(tab => { tab.disabled = false; });
      }
    };
  }
}

async function enterSignedInApp() {
  showStartup();
  try {
    await hydrateSettingsFromCloud();
    await initAppContent();
  } catch (error) {
    showStartupError(error);
  } finally {
    revealApp();
  }
}

function showStartupError(error) {
  console.error('Open Cloud init failed:', error);
  document.getElementById('moduleErrorMsg').textContent = 'OpenCloud could not finish loading.';
  document.getElementById('moduleErrorRetry').style.display = 'inline-flex';
  document.getElementById('moduleError').style.display = 'flex';
}

/* ── App Content ── */
async function initAppContent() {
  await initStorage();
  // Background: enrich any history/collection items missing poster or rating
  hydrateHistoryMetadata().catch(() => {});
  hydrateCollectionMetadata().catch(() => {});
  initUser();
  initNav();
  initSearch();
  initModals();
  initPlayer();
  initHero();

  /* Hero events */
  window.addEventListener('heroOpenModal', (e) => { if (e.detail?.id) openItemModal(e.detail.id, e.detail.type || 'movie'); });
  window.addEventListener('heroAddToCollection', (e) => { if (e.detail) addToUserCollection(e.detail).catch(err => console.error('[Hero] Add to collection failed:', err)); });

  await initBlocker();

  document.getElementById('logoHome')?.addEventListener('click', () => window.location.reload());

  /* Account dropdown */
  const accountBtn = document.getElementById('accountBtn');
  const accountMenu = accountBtn?.closest('.account-menu');
  accountBtn?.addEventListener('click', () => setAccountMenu(accountBtn.getAttribute('aria-expanded') !== 'true'));
  accountBtn?.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    event.stopPropagation();
    setAccountMenu(true);
    accountMenu?.querySelector('.dropdown-item:not(.hidden)')?.focus();
  });
  document.addEventListener('click', (e) => {
    if (!accountMenu?.contains(e.target)) setAccountMenu(false);
  });
  accountMenu?.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !accountMenu.contains(e.relatedTarget)) setAccountMenu(false);
  });

  /* Sign Out */
  document.getElementById('signOutBtn')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    setAccountMenu(false);
    stopSignedInRuntime();
    await signOut();
    location.reload();
  });

  void retryWatchSessions();
  /* Load home */
  await loadHomeCategories();
  showWhatsNewOnce();
}

/* ── Auth UI ── */
function updateAuthUI(user) {
  const displayName = getUserDisplayName();
  const email       = user?.email || '';
  const setText = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  const setVal  = (id, text) => { const el = document.getElementById(id); if (el) el.value = text; };
  setText('accountAvatar', displayName.charAt(0).toUpperCase());
  setText('accountName', displayName);
  setText('profileAvatar', displayName.charAt(0).toUpperCase());
  setVal('profileUsername', displayName);
  setText('dropdownUserAvatar', displayName.charAt(0).toUpperCase());
  setText('dropdownUserName', displayName);
  setText('dropdownUserEmail', email);
  setText('accountCurrentEmail', email || 'Not signed in');
}

  /* ── Show Auth Modal ── */
function showAuthModal() {
  const authModal = document.getElementById('authModal');
  if (!authModal) return;
  authModal.classList.remove('hidden');
  lockScroll();

  for (const form of authModal.querySelectorAll('form')) form.reset();
  authModal.querySelector('[data-auth-tab="signin"]').onclick?.();

}

function showEnvErrorModal(missing) {
  const splash = document.getElementById('splashScreen');
  if (splash) splash.hidden = true;
  const appContainer = document.getElementById('appContainer');
  if (appContainer) {
    appContainer.classList.add('visible');
    appContainer.innerHTML = `
      <div style="max-width:600px;margin:10vh auto;padding:2rem;background:var(--bg-secondary);border:1px solid var(--border-color);border-radius:12px;text-align:center;font-family:'Inter',sans-serif;">
        <i class="fas fa-triangle-exclamation" style="font-size:3rem;color:#ef4444;margin-bottom:1rem;"></i>
        <h1 style="font-size:1.5rem;margin-bottom:1rem;">Configuration Required</h1>
        <p style="color:var(--text-secondary);margin-bottom:1.5rem;">Open Cloud needs API keys to work. Copy <code>.env.example</code> to <code>.env</code> and fill in your keys.</p>
        <ul style="text-align:left;color:#ef4444;font-family:monospace;font-size:0.875rem;">${missing.map(k => `<li><code>${k}</code></li>`).join('')}</ul>
      </div>`;
  }
}

/* ── Helpers ── */
function escapeHtml(text) {
  const div = document.createElement('div'); div.textContent = text; return div.innerHTML;
}

function validateEnv() {
  const env = (typeof window !== 'undefined' && window.ENV) ? window.ENV : {};
  const missing = [];
  if (!env.TMDB_API_BASE && (!env.TMDB_BEARER_TOKEN || env.TMDB_BEARER_TOKEN.length < 20)) missing.push('TMDB_BEARER_TOKEN');
  if (!env.OMDB_API_BASE && (!env.OMDB_API_KEY || env.OMDB_API_KEY.length < 5)) missing.push('OMDB_API_KEY');
  if (!env.SUPABASE_URL || !env.SUPABASE_URL.startsWith('https://')) missing.push('SUPABASE_URL');
  if (!env.SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY.length < 20) missing.push('SUPABASE_ANON_KEY');
  return missing;
}

const SESSION_RESTORED_KEY = 'oc_session_restored';
function clearSupabaseSession() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (key && key.startsWith('sb-')) keys.push(key); }
  keys.forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
}

/* ── Initialize everything ── */
async function initApp() {
  showStartup();
  try {
    // Fresh install? Wipe stale Supabase tokens
    if (!localStorage.getItem(SESSION_RESTORED_KEY)) {
      clearSupabaseSession();
      localStorage.setItem(SESSION_RESTORED_KEY, 'true');
    }

    // Validate env.js loaded before anything else
    const missing = validateEnv();
    if (missing.length > 0) {
      showEnvErrorModal(missing);
      window._appLoaded = true;
      return;
    }

    // Signed update checks run for every desktop launch, including signed-out sessions.
    initUpdater(document.getElementById('updateCheckBtn'));

    // Check if Supabase is reachable BEFORE creating the client.
    // If the project is paused/deleted, creating the client triggers
    // background network retries that block the UI.
    let hasSupabase = false;
    const supabaseReachable = await isSupabaseReachable();
    if (supabaseReachable) {
      hasSupabase = initSupabase();
    } else {
      console.warn('[Main] Supabase is unreachable — authorization is required');
      showConnectionRequired();
    }
    initAuthModal();

    if (!hasSupabase) {
      initSettings();
      return;
    }

    let user = null;
    if (hasSupabase) {
      user = await checkSession();
    }

    if (!user) {
      showAuthModal();
      initSettings(); // still init settings so nothing crashes later
      window._appLoaded = true;
      return;
    }

    const authorized = await initializeSignedInRuntime();
    if (!authorized) {
      initSettings();
      return;
    }

    await hydrateSettingsFromCloud();
    initSettings();
    if (user) updateAuthUI(user);
    await initAppContent();

    document.getElementById('moduleError').style.display = 'none';
  } catch (err) {
    showStartupError(err);
  } finally {
    window._appLoaded = true;
    revealApp();
  }
}

initApp();
