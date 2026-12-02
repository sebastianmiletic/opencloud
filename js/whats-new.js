import { getCurrentAuthUser, getSupabaseClient } from './auth.js';

const NOTICE_ID = 'render-new-look-sports-v1';
const NOTICE_FIELD = 'opencloud_whats_new_seen';

export function showWhatsNewOnce() {
  if (window.ENV?.WHATS_NEW_ORIGIN !== window.location.origin) return;
  const user = getCurrentAuthUser();
  const modal = document.getElementById('whatsNewModal');
  if (!user?.id || !modal || user.user_metadata?.[NOTICE_FIELD] === NOTICE_ID) return;

  const storageKey = `oc_user_${user.id}_whats_new_${NOTICE_ID}`;
  try { if (localStorage.getItem(storageKey)) return; } catch { /* Try account metadata. */ }

  function openWhenReady() {
    if (getCurrentAuthUser()?.id !== user.id) return;
    if (getCurrentAuthUser()?.user_metadata?.[NOTICE_FIELD] === NOTICE_ID || !modal.classList.contains('hidden')) return;
    if (document.querySelector('.modal:not(.hidden), .player-overlay:not(.hidden)')) {
      setTimeout(openWhenReady, 500);
      return;
    }
    try { if (localStorage.getItem(storageKey)) return; } catch { /* Metadata still marks the notice. */ }
    const previousFocus = document.activeElement;
    const dismiss = () => {
      modal.classList.add('hidden');
      modal.removeEventListener('keydown', handleKey);
      previousFocus?.focus({ preventScroll: true });
    };
    function handleKey(event) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        dismiss();
      }
    }
    const done = modal.querySelector('#whatsNewDone');
    done.onclick = dismiss;
    modal.querySelector('#whatsNewClose').onclick = dismiss;
    modal.querySelector('.modal-overlay').onclick = dismiss;
    modal.addEventListener('keydown', handleKey);
    modal.classList.remove('hidden');
    done.focus({ preventScroll: true });
    try { localStorage.setItem(storageKey, '1'); } catch { /* Account metadata can still save it. */ }
    const client = getSupabaseClient();
    if (client?.auth?.updateUser) {
      void client.auth.updateUser({ data: { [NOTICE_FIELD]: NOTICE_ID } }).catch(() => {});
    }
  }
  setTimeout(openWhenReady, 1000);
}
