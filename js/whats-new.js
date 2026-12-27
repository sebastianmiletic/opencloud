import { getCurrentAuthUser, getSupabaseClient } from './auth.js';

function eventYear() {
  const now = new Date();
  return now.getMonth() === 11 && now.getDate() >= 27 ? now.getFullYear() : null;
}

export function showWhatsNewOnce() {
  if (window.ENV?.WHATS_NEW_ORIGIN !== window.location.origin) return;
  const user = getCurrentAuthUser();
  const year = eventYear();
  const NOTICE_ID = year ? 'endgame-midnight-' + year : 'render-player-v2';
  const NOTICE_FIELD = year ? 'opencloud_snap_notice_seen' : 'opencloud_whats_new_seen';
  const modal = document.getElementById(year ? 'snapNotice' : 'whatsNewModal');
  if (!user?.id || !modal) return;

  const storageKey = `oc_user_${user.id}_whats_new_${NOTICE_ID}`;
  function alreadySeen() {
    const current = getCurrentAuthUser();
    if (current?.id !== user.id || current.user_metadata?.[NOTICE_FIELD] === NOTICE_ID) return true;
    try { return Boolean(localStorage.getItem(storageKey)); } catch { return false; }
  }
  if (alreadySeen()) return;
  const auth = getSupabaseClient()?.auth;

  function openWhenReady() {
    if (alreadySeen() || modal.open || eventYear() !== year) return;
    if (document.hidden || document.querySelector('dialog[open], .modal:not(.hidden), .player-overlay:not(.hidden), .ep-popover-overlay:not(.hidden)')) {
      setTimeout(openWhenReady, 500);
      return;
    }
    modal.showModal();
    try { localStorage.setItem(storageKey, '1'); } catch { /* Account metadata can still save it. */ }
    if (auth?.updateUser) {
      void auth.updateUser({ data: { [NOTICE_FIELD]: NOTICE_ID } }).catch(() => {});
    }
  }

  // A restored session may predate a view on another device.
  async function checkAccount() {
    if (alreadySeen()) return;
    try {
      const latest = await auth?.getUser?.();
      if (latest?.data?.user?.user_metadata?.[NOTICE_FIELD] === NOTICE_ID) return;
    } catch { /* Fall back to the current session and local marker. */ }
    openWhenReady();
  }
  setTimeout(checkAccount, 800);
}
