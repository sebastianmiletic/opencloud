import { muos } from './muos-mode.js';

export function isNativeFireTV(userAgent) {
  return /(?:^|\s)OpenCloudFireTV\/\d/i.test(userAgent);
}

export function isFireTV(userAgent, search = '') {
  return isNativeFireTV(userAgent) || /\bAFT[A-Z0-9]{1,16}\b|\bFire TV\b/i.test(userAgent) ||
    new URLSearchParams(search).get('firetv') === '1';
}

export const fireTV = typeof window !== 'undefined' && (muos || isFireTV(navigator.userAgent, window.location.search));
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
