export function isNativeFireTV(userAgent) {
  return /(?:^|\s)OpenCloudFireTV\/\d/i.test(userAgent);
}

export function isFireTV(userAgent, search = '') {
  return isNativeFireTV(userAgent) || /\bAFT[A-Z0-9]{1,16}\b|\bFire TV\b/i.test(userAgent) ||
    new URLSearchParams(search).get('firetv') === '1';
}

export const fireTV = typeof window !== 'undefined' && isFireTV(navigator.userAgent, window.location.search);
export const nativeFireTV = typeof window !== 'undefined' && isNativeFireTV(navigator.userAgent);

export function fireRemoteAction(key, keyCode) {
  if (['BrowserBack', 'GoBack', 'Back', 'Return'].includes(key) || keyCode === 4) return 'back';
  if (key === 'MediaPlayPause' || keyCode === 179) return 'toggle';
  if (key === 'MediaPlay') return 'play';
  if (key === 'MediaPause') return 'pause';
  if (key === 'MediaRewind' || keyCode === 227) return 'rewind';
  if (key === 'MediaFastForward' || keyCode === 228) return 'forward';
  return '';
}

export function addFireRailControls(row, heading) {
  if (!fireTV || !row || !heading) return;
  const controls = document.createElement('div');
  controls.className = 'fire-rail-controls';
  controls.setAttribute('role', 'group');
  const name = heading.querySelector('h3')?.textContent || heading.textContent;
  controls.setAttribute('aria-label', `Scroll ${name.trim()}`);
  for (const [direction, label, arrow] of [[-1, 'previous', 'left'], [1, 'next', 'right']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', `Show ${label} titles in ${name.trim()}`);
    button.innerHTML = `<i class="fas fa-chevron-${arrow}" aria-hidden="true"></i>`;
    button.onclick = () => row.scrollBy({ left: direction * row.clientWidth * 0.78, behavior: 'auto' });
    controls.append(button);
  }
  heading.append(controls);
}
