import { getCurrentAuthUser, getSupabaseClient } from './auth.js';

const NOTICE_ID = 'render-books-v1';
const NOTICE_FIELD = 'opencloud_whats_new_seen';

export function showWhatsNewOnce() {
  if (window.ENV?.WHATS_NEW_ORIGIN !== window.location.origin) return;
  const user = getCurrentAuthUser();
  const modal = document.getElementById('whatsNewModal');
  const books = document.getElementById('booksBtn');
  if (!user?.id || !modal || !books || books.classList.contains('hidden')) return;

  const storageKey = `oc_user_${user.id}_whats_new_${NOTICE_ID}`;
  function alreadySeen() {
    const current = getCurrentAuthUser();
    if (current?.id !== user.id || current.user_metadata?.[NOTICE_FIELD] === NOTICE_ID) return true;
    try { return Boolean(localStorage.getItem(storageKey)); } catch { return false; }
  }
  if (alreadySeen()) return;
  const auth = getSupabaseClient()?.auth;

  function openWhenReady() {
    if (alreadySeen() || modal.open) return;
    if (document.hidden || document.querySelector('dialog[open], .modal:not(.hidden), .player-overlay:not(.hidden), .ep-popover-overlay:not(.hidden)')) {
      setTimeout(openWhenReady, 500);
      return;
    }
    const initial = document.getElementById('accountAvatar')?.textContent.trim();
    modal.querySelector('#noticeInitial').textContent = Array.from(initial || 'O')[0];
    modal.querySelector('#whatsNewBooks').onclick = () => {
      modal.close();
      books.click();
    };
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
