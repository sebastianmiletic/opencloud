const form = document.getElementById('pair');
const result = document.getElementById('result');
const button = form.querySelector('button');
const password = document.getElementById('password');

form.addEventListener('submit', async event => {
  event.preventDefault();
  button.disabled = true;
  result.textContent = 'Signing in…';
  try {
    const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.ENV;
    const authUrl = new URL('/auth/v1/token?grant_type=password', SUPABASE_URL);
    const auth = await fetch(authUrl, {
      method: 'POST', credentials: 'omit',
      headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: document.getElementById('email').value.trim(), password: password.value })
    });
    if (!auth.ok) {
      result.textContent = auth.status === 429 ? 'Too many attempts. Try again shortly.' : 'Sign-in failed. Check your email and password.';
      return;
    }
    const { refresh_token: refresh } = await auth.json();
    const linked = await fetch('/api/handheld/account', { method: 'POST',
      body: new URLSearchParams({ action: 'link', code: document.getElementById('code').value, refresh }) });
    const [kind, message] = (await linked.text()).trim().split('\t');
    if (kind !== 'ok') { result.textContent = message || 'Linking failed. Check the code and try again.'; return; }
    form.hidden = true;
    form.style.display = 'none';
    result.textContent = 'Linked. Return to your handheld to open Saved.';
  } catch { result.textContent = 'Could not reach OpenCloud. Try again.'; }
  finally { password.value = ''; button.disabled = false; }
});
