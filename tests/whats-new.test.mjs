import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../js/whats-new.js', import.meta.url), 'utf8')
  .replace(/^import .*$/m, '').replace('export function', 'function');

function setup() {
  const origin = 'https://opencloud-web.onrender.com';
  const state = { id: 'alex', seen: 'render-new-look-sports-v1', busy: false, saves: [], views: 0 };
  const timers = [];
  const local = new Map();
  const explore = {};
  const modal = {
    open: false,
    querySelector: selector => selector === '#whatsNewBooks' ? explore : {},
    showModal() { this.open = true; state.views++; },
    close() { this.open = false; }
  };
  const books = { classList: { contains: () => false }, click() { state.opened = !modal.open; } };
  const context = {
    window: { ENV: { WHATS_NEW_ORIGIN: origin }, location: { origin } },
    document: {
      getElementById: id => ({ whatsNewModal: modal, booksBtn: books, accountAvatar: { textContent: 'A' } })[id],
      querySelector: () => state.busy
    },
    localStorage: { getItem: key => local.get(key), setItem: (key, value) => local.set(key, value) },
    getCurrentAuthUser: () => ({ id: state.id }),
    getSupabaseClient: () => ({ auth: {
      getUser: async () => ({ data: { user: { user_metadata: { opencloud_whats_new_seen: state.seen } } } }),
      updateUser: async ({ data }) => state.saves.push(data.opencloud_whats_new_seen)
    } }),
    setTimeout: fn => timers.push(fn)
  };
  runInNewContext(source, context);
  return { state, modal, explore, show: context.showWhatsNewOnce, tick: () => timers.shift()?.(), context };
}

test('Books replaces the earlier notice once per account and closes before launching Books', async () => {
  const { show, tick, state, explore } = setup();
  show();
  await tick();
  assert.deepEqual(state.saves, ['render-books-v1']);
  explore.onclick();
  assert.equal(state.opened, true);
  show();
  await tick();
  assert.equal(state.views, 1);
  state.id = 'bob';
  show();
  await tick();
  assert.equal(state.views, 2);
});

test('a view on another device suppresses the announcement even with a stale session', async () => {
  const { state, show, tick } = setup();
  state.seen = 'render-books-v1';
  show();
  await tick();
  assert.equal(state.views, 0);
});

test('waits for other dialogs and never marks a notice seen after an account switch', async () => {
  const { state, show, tick } = setup();
  state.busy = true;
  show();
  await tick();
  assert.equal(state.views, 0);
  state.busy = false;
  state.id = 'bob';
  await tick();
  assert.equal(state.saves.length, 0);
});

test('no notice outside the configured web origin or without an account', async () => {
  const { state, context, show, tick } = setup();
  state.id = null;
  show();
  await tick();
  state.id = 'alex';
  context.window.location.origin = 'https://preview.example.org';
  show();
  await tick();
  assert.equal(state.views, 0);
});
