/** Pure helpers for keeping asynchronous provider-frame events generation-safe. */
export function isCurrentFrameGeneration(expected, current) {
  return expected.frame === current.frame
    && expected.sessionToken === current.sessionToken
    && expected.providerKey === current.providerKey
    && current.playerOpen === true;
}

export function getNextProviderCandidate(candidates, attemptedProviders) {
  return candidates.find(key => !attemptedProviders.has(key)) || null;
}

// These two players reject even a sandbox with scripts and same-origin enabled.
// Scope the exception to the initial, app-generated playback routes.
export function requiresDirectFrame(key, src) {
  let url;
  try { url = new URL(src); } catch { return false; }
  if (url.username || url.password) return false;
  if (key === 'arsenal' && url.origin === 'https://vidlink.pro') {
    return /^\/(movie\/\d+|tv\/\d+\/\d+\/\d+|anime\/\d+\/\d+\/dub)$/.test(url.pathname);
  }
  return key === 'vsembed' && url.origin === 'https://vsembed.ru' &&
    /^\/embed\/(movie\/\d+|tv\/\d+\/\d+\/\d+)$/.test(url.pathname);
}
