/** Supabase Authentication Module */
import { OFFLINE_ACCOUNT_KEY } from './download-storage.js';
import { showToast } from './utils.js';
import { createProfile, getMyAccess } from './sync.js';
import { getOrCreateInstallationId } from './installation-id.js';

const SUPABASE_URL = (typeof window !== 'undefined' && window.ENV?.SUPABASE_URL) ? window.ENV.SUPABASE_URL : '';
const SUPABASE_ANON_KEY = (typeof window !== 'undefined' && window.ENV?.SUPABASE_ANON_KEY) ? window.ENV.SUPABASE_ANON_KEY : '';

let supabaseClient = null;
let currentUser = null;

export function initSupabase() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.warn('[Auth] Supabase credentials not configured');
    return false;
  }
  if (typeof window.supabase === 'undefined') {
    console.warn('[Auth] Supabase client not loaded');
    return false;
  }
  supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      storage: window.localStorage,
      detectSessionInUrl: false
    }
  });
  return true;
}

function clearOfflineAccount() {
  try { localStorage.removeItem(OFFLINE_ACCOUNT_KEY); } catch { /* Storage is unavailable. */ }
}

function selectOfflineAccount(user) {
  try {
    if (localStorage.getItem(OFFLINE_ACCOUNT_KEY) !== user?.id) clearOfflineAccount();
  } catch { /* Storage is unavailable. */ }
}

function clearSupabaseSessionLocal() {
  clearOfflineAccount();
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('sb-')) keys.push(key);
    }
    keys.forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
  } catch (e) {}
}

/* Quick connectivity check — resolves true if the Supabase URL is reachable */
export async function isSupabaseReachable() {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2500);
    await fetch(`${SUPABASE_URL}/rest/v1/`, {
      method: 'HEAD',
      signal: controller.signal,
      headers: { 'apikey': SUPABASE_ANON_KEY }
    });
    clearTimeout(timeoutId);
    return true;
  } catch (e) {
    return false;
  }
}

export async function checkSession() {
  if (!supabaseClient) return null;

  // Check if Supabase is even reachable before trying session operations.
  // If the project is paused/deleted, skip straight to local identity.
  const reachable = await isSupabaseReachable();
  if (!reachable) {
    console.warn('[Auth] Supabase is unreachable');
    return null;
  }

  try {
    const { data: { session }, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (session?.user) {
      currentUser = session.user;
      const access = await getMyAccess();
      if (access?.state === 'suspended') {
        await supabaseClient.auth.signOut({ scope: 'global' });
        currentUser = null;
        clearOfflineAccount();
        return null;
      }
      selectOfflineAccount(session.user);
      return session.user;
    }
    clearOfflineAccount();
    return null;
  } catch (err) {
    console.error('[Auth] Session check failed:', err);
    return null;
  }
}

export async function signUp(email, password, username) {
  if (!supabaseClient) {
    return { error: new Error('Auth not configured') };
  }
  if (!username || username.trim().length < 2) {
    return { error: new Error('Username must be at least 2 characters') };
  }
  try {
    // Sign up first — don't let username check block account creation
    const signupBody = JSON.stringify({
      email,
      password,
      data: {
        username: username.trim(),
        display_name: username.trim(),
        opencloud_install_id: getOrCreateInstallationId()
      }
    });
    const response = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        'Content-Type': 'application/json'
      },
      body: signupBody
    });
    const payload = await response.json().catch(() => ({}));
    let data = payload;
    let error = null;
    if (response.ok && payload?.access_token) {
      const { data: sessionData, error: sessionError } = await supabaseClient.auth.setSession({
        access_token: payload.access_token,
        refresh_token: payload.refresh_token
      });
      if (sessionError) error = sessionError;
      data = { user: sessionData?.user || null, session: sessionData?.session || null };
    } else if (!response.ok) {
      error = new Error(payload?.msg || payload?.message || 'Signup failed');
      error.status = response.status;
      error.code = payload?.error_code || payload?.code;
    }
    if (error) {
      const message = error.message?.toLowerCase() || '';
      const code = String(error.code || '').toLowerCase();
      if (message.includes('disabled') || code === 'signup_disabled') {
        throw new Error('Email signups are disabled in Supabase. Go to Authentication > Providers > Email and enable it.');
      }
      if (error.status === 422 || code === 'user_already_exists' || message.includes('already registered') || message.includes('already exists')) {
        throw new Error('Create account request received. If this email is already registered, check your inbox or try signing in.');
      }
      throw error;
    }
    if (data.user && !data.session) return { user: null, error: null, confirmEmail: true };
    currentUser = data.user;
    selectOfflineAccount(data.user);
    // Create profile in profiles table (best effort — don't block if this fails)
    if (data.user) {
      try {
        await createProfile(data.user.id, email, username.trim());
        const access = await getMyAccess();
        if (access?.state === 'suspended') {
          await supabaseClient.auth.signOut({ scope: 'global' });
          currentUser = null;
          clearOfflineAccount();
          throw new Error('Account suspended');
        }
      } catch (profileErr) {
        if (profileErr?.message === 'Account suspended') throw profileErr;
        console.warn('[Auth] Profile creation failed (non-critical):', profileErr);
      }
    }
    return { user: data.user, error: null };
  } catch (err) {
    console.error('[Auth] Signup failed:', err);
    return { user: null, error: err };
  }
}

export async function signIn(email, password) {
  if (!supabaseClient) {
    return { error: new Error('Auth not configured') };
  }
  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({
      email,
      password
    });
    if (error) throw error;
    currentUser = data.user;
    if (data.user) {
      const access = await getMyAccess();
      if (access?.state === 'suspended') {
        await supabaseClient.auth.signOut({ scope: 'global' });
        currentUser = null;
        clearOfflineAccount();
        return { user: null, error: new Error(`Account suspended: ${access.reason || 'Contact support'}`) };
      }
      // Ensure profile exists (creates row if missing)
      try {
        await createProfile(data.user.id, data.user.email, data.user.email.split('@')[0]);
      } catch (e) {
        console.warn('[Auth] createProfile on signIn failed:', e);
      }
    }
    selectOfflineAccount(data.user);
    return { user: data.user, error: null };
  } catch (err) {
    console.error('[Auth] Signin failed:', err);
    return { user: null, error: err };
  }
}

export async function signOut() {
  window.dispatchEvent(new Event('opencloud:clear-febbox'));
  if (!supabaseClient) return;
  try {
    await supabaseClient.auth.signOut();
    showToast('Signed out', 'info');
  } catch (err) {
    console.error('[Auth] Signout failed:', err);
  } finally {
    currentUser = null;
    clearSupabaseSessionLocal();
  }
}

export async function clearRevokedSession() {
  window.dispatchEvent(new Event('opencloud:clear-febbox'));
  try {
    await supabaseClient?.auth.signOut({ scope: 'local' });
  } catch (err) {
    console.warn('[Auth] Could not notify Supabase while clearing a revoked session:', err);
  } finally {
    currentUser = null;
    clearSupabaseSessionLocal();
  }
}

export function getCurrentAuthUser() {
  return currentUser;
}

export function isAuthenticated() {
  return !!getCurrentAuthUser();
}

export function getUserDisplayName() {
  const user = getCurrentAuthUser();
  if (!user) return 'Guest';
  return user.user_metadata?.display_name ||
         user.user_metadata?.username ||
         user.email?.split('@')[0] ||
         user.display_name ||
         user.username ||
         'User';
}

export function getUserEmail() {
  const user = getCurrentAuthUser();
  if (!user) return '';
  return user.email || '';
}

export async function updatePassword(newPassword) {
  if (!supabaseClient) {
    showToast('Auth not configured', 'error');
    return { error: new Error('Auth not configured') };
  }
  try {
    const { data, error } = await supabaseClient.auth.updateUser({
      password: newPassword
    });
    if (error) throw error;
    showToast('Password updated', 'success');
    return { user: data.user, error: null };
  } catch (err) {
    console.error('[Auth] Password update failed:', err);
    showToast(err.message || 'Failed to update password', 'error');
    return { user: null, error: err };
  }
}

export async function updateEmail(newEmail) {
  if (!supabaseClient) {
    showToast('Auth not configured', 'error');
    return { error: new Error('Auth not configured') };
  }
  try {
    const { data, error } = await supabaseClient.auth.updateUser({
      email: newEmail
    });
    if (error) throw error;
    currentUser = data.user;
    showToast('Email updated', 'success');
    return { user: data.user, error: null };
  } catch (err) {
    console.error('[Auth] Email update failed:', err);
    showToast(err.message || 'Failed to update email', 'error');
    return { user: null, error: err };
  }
}

export async function deleteAccount() {
  if (!supabaseClient || !currentUser) {
    showToast('Not signed in', 'error');
    return { error: new Error('Not signed in') };
  }
  try {
    // Delete profile first (RLS will enforce user can only delete own profile)
    await supabaseClient.from('profiles').delete().eq('id', currentUser.id);
    // Sign out locally
    window.dispatchEvent(new Event('opencloud:clear-febbox'));
    await supabaseClient.auth.signOut();
    currentUser = null;
    clearOfflineAccount();
    showToast('Account deleted', 'info');
    return { error: null };
  } catch (err) {
    console.error('[Auth] Account deletion failed:', err);
    showToast(err.message || 'Failed to delete account', 'error');
    return { error: err };
  }
}

export function getSupabaseClient() {
  return supabaseClient;
}
