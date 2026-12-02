import { getCurrentAuthUser } from './auth.js';
import { getLocalProfile } from './storage.js';

const requestedAvatars = new WeakMap();

export function paintAccountAvatar(avatar, profile, displayName) {
  if (!avatar) return;
  avatar.textContent = displayName.charAt(0).toUpperCase();
  avatar.style.background = /^#[0-9a-f]{6}$/i.test(profile.avatar_color || '') ? profile.avatar_color : 'var(--text-primary)';
  avatar.style.color = 'var(--bg-primary)';
  const url = profile.avatar_url || '';
  requestedAvatars.set(avatar, url);
  if (!/^data:image\/(?:png|jpeg|webp|gif);base64,|^https:\/\//i.test(url)) return;
  const image = document.createElement('img');
  image.alt = '';
  image.addEventListener('load', () => {
    if (requestedAvatars.get(avatar) === url) avatar.replaceChildren(image);
  }, { once: true });
  image.src = url;
}

export function initUser() {
  const user = getCurrentAuthUser();
  const profile = getLocalProfile();
  const name = profile.username || user?.user_metadata?.username || user?.email?.split('@')[0] || 'User';
  for (const id of ['accountName', 'dropdownUserName']) {
    const label = document.getElementById(id);
    if (label) label.textContent = name;
  }
  for (const id of ['accountAvatar', 'dropdownUserAvatar']) {
    paintAccountAvatar(document.getElementById(id), profile, name);
  }
}
