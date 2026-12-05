import { clearRevokedSession } from './auth.js';
import { getMyAccess } from './sync.js';

const ACCESS_CHECK_INTERVAL_MS = 60000;
const RETRY_DELAY_MS = 10000;
let accessTimer = null;
let accessCycle = 0;
let checkingAccess = false;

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

async function runAuthorizationCycle(cycle) {
  checkingAccess = true;
  try {
    const access = await checkAccessWithRetries();
    if (cycle !== accessCycle) return false;
    if (access.state === 'suspended' || access.state === 'banned') {
      await clearRevokedSession();
      if (cycle === accessCycle) showAccessGate(access.state, access.reason);
      return false;
    }
    hideAccessGate();
    return true;
  } catch (error) {
    if (cycle !== accessCycle) return false;
    console.error('[Access] Authorization check failed:', error);
    showAccessGate('connection');
    return false;
  } finally {
    checkingAccess = false;
  }
}

export async function initializeSignedInRuntime() {
  stopSignedInRuntime();
  const cycle = ++accessCycle;
  const allowed = await runAuthorizationCycle(cycle);
  if (allowed && cycle === accessCycle) {
    accessTimer = setInterval(() => {
      if (!checkingAccess) void runAuthorizationCycle(cycle);
    }, ACCESS_CHECK_INTERVAL_MS);
  }
  return allowed && cycle === accessCycle;
}

export function stopSignedInRuntime() {
  accessCycle++;
  clearInterval(accessTimer);
  accessTimer = null;
}
