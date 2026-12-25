// Only follow catalog APIs on the server. Publisher links open in the browser.
export async function openAccess(doi, env, fetchImpl, signal) {
  if (!/^10\.\d{4,9}\/[-._;()/:a-z0-9]{1,200}$/i.test(doi)) return [];
  const same = id => typeof id === 'string' && id.toLowerCase() === doi.toLowerCase();
  async function lookup(base, params, headers = {}) {
    const url = new URL(base);
    url.search = new URLSearchParams(params);
    const response = await fetchImpl(url, { headers, redirect: 'error', signal });
    if (!response.ok) {
      await response.body?.cancel();
      return;
    }
    return response.json();
  }
  const query = 'doi:"' + doi + '"';
  const requests = [
    lookup('https://doaj.org/api/search/articles/' + encodeURIComponent(query), { pageSize: 1 })
      .then(data => data?.results?.map(item => item.bibjson)
        .find(item => item.identifier?.some(field => field.type === 'doi' && same(field.id)))
        ?.link?.find(link => link.type === 'fulltext')?.url),
    lookup('https://api.core.ac.uk/v3/search/works', { q: query, limit: 3 },
      env.CORE_API_KEY ? { Authorization: 'Bearer ' + env.CORE_API_KEY } : {})
      .then(data => data?.results?.find(item => same(item.doi) && item.downloadUrl)?.downloadUrl)
  ];
  if (env.UNPAYWALL_EMAIL) {
    requests.push(lookup('https://api.unpaywall.org/v2/' + encodeURIComponent(doi), { email: env.UNPAYWALL_EMAIL })
      .then(data => same(data?.doi) && data.is_oa && data.best_oa_location?.url_for_pdf));
  }
  const links = new Set();
  for (const result of await Promise.allSettled(requests)) {
    if (result.status !== 'fulfilled' || typeof result.value !== 'string' || result.value.length > 2048) continue;
    try {
      const url = new URL(result.value);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.port) links.add(url.href);
    } catch { /* Malformed catalog link. */ }
  }
  return [...links];
}
