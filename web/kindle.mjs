import { createHash } from 'node:crypto';

// Leave room for Base64, MIME line breaks and headers in Resend's 40 MB limit.
const maxBytes = 28_000_000;
const hour = 3600000;

export function createKindle(env, fetchImpl) {
  const { RESEND_API_KEY, KINDLE_FROM_EMAIL, SUPABASE_URL, SUPABASE_ANON_KEY } = env;
  const enabled = RESEND_API_KEY && SUPABASE_URL && SUPABASE_ANON_KEY &&
    /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(KINDLE_FROM_EMAIL || '');
  const usage = new Map();

  function reserve(user, recipient) {
    const now = Date.now();
    for (const [key, value] of usage) if (value.until <= now) usage.delete(key);
    const limits = [['all', 60], ['user:' + user, 10], ['recipient:' + recipient, 10]];
    if (limits.some(([key, limit]) => usage.get(key)?.count >= limit)) return false;
    for (const [key] of limits) {
      const slot = usage.get(key) || { count: 0, until: now + hour };
      slot.count++;
      usage.set(key, slot);
    }
    return true;
  }

  async function authorize(req, signal) {
    if (!enabled) return { error: 503 };
    const authorization = req.headers.authorization;
    if (!/^Bearer \S+$/i.test(authorization || '')) return { error: 401 };
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') return { error: 415 };
    const chunks = [];
    let length = 0;
    for await (const part of req.iterator({ destroyOnReturn: false })) {
      length += part.length;
      if (length > 512) return { error: 413 };
      chunks.push(part);
    }
    let to;
    try { to = JSON.parse(Buffer.concat(chunks).toString()).to?.trim().toLowerCase(); }
    catch { return { error: 400 }; }
    if (!/^[a-z0-9][a-z0-9._+-]{0,63}@kindle\.com$/.test(to)) return { error: 400 };
    const headers = { authorization, apikey: SUPABASE_ANON_KEY };
    const options = { headers, redirect: 'error', signal };
    const user = await fetchImpl(new URL('/auth/v1/user', SUPABASE_URL), options);
    if (!user.ok) return { error: 401 };
    const { id } = await user.json();
    if (!id) return { error: 401 };
    const access = await fetchImpl(new URL('/rest/v1/rpc/get_my_access', SUPABASE_URL),
      { ...options, method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}' });
    if (!access.ok || (await access.json()).state !== 'active') return { error: 403 };
    if (!reserve(id, to)) return { error: 429 };
    return { to };
  }

  async function deliver(to, id, file) {
    if (Number(file.size) > maxBytes) return 413;
    const key = createHash('sha256').update(JSON.stringify([to, id, file.name, Math.floor(Date.now() / 300000)])).digest('hex');
    const result = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { Authorization: 'Bearer ' + RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({
        from: KINDLE_FROM_EMAIL, to: [to], subject: 'OpenCloud Books', text: 'Your requested book from OpenCloud.',
        attachments: [{ filename: id + '.pdf', path: 'https://archive.org/download/' + id + '/' + encodeURIComponent(file.name) }]
      })
    });
    if (result.status === 429) return 429;
    return result.ok && (await result.json()).id ? 202 : 502;
  }

  return { authorize, deliver, settings: enabled ? { sender: KINDLE_FROM_EMAIL, maxBytes } : null };
}
