import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../js/whats-new.js', import.meta.url), 'utf8')
  .replace(/^import .*$/m, '').replace('export function', 'function');

function setup(now = new Date(2026, 9, 1)) {
  const origin = 'https://opencloud-web.onrender.com';
  const state = { id: 'alex', seen: 'render-books-v1', busy: false, saves: [], views: 0 };
  const timers = [];
  const local = new Map();
  const modal = {
    open: false,
    showModal() { this.open = true; state.views++; },
    close() { this.open = false; }
  };
  const context = {
    Date: class extends Date { constructor() { super(now); } },
    window: { ENV: { WHATS_NEW_ORIGIN: origin }, location: { origin } },
    document: {
      getElementById: id => { state.modalId = id; return modal; },
      querySelector: () => state.busy
    },
    localStorage: { getItem: key => local.get(key), setItem: (key, value) => local.set(key, value) },
    getCurrentAuthUser: () => ({ id: state.id }),
    getSupabaseClient: () => ({ auth: {
      getUser: async () => ({ data: { user: { user_metadata: { opencloud_whats_new_seen: state.seen } } } }),
      updateUser: async ({ data }) => state.saves.push(Object.values(data)[0])
    } }),
    setTimeout: fn => timers.push(fn)
  };
  runInNewContext(source, context);
  return { state, modal, show: context.showWhatsNewOnce, tick: () => timers.shift()?.(), context };
}

test('player announcement replaces Books once per account', async () => {
  const { show, tick, state, modal } = setup();
  show();
  await tick();
  assert.deepEqual(state.saves, ['render-player-v2']);
  modal.close();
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
  state.seen = 'render-player-v2';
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

test('the Endgame notice takes precedence once per account through New Year’s Eve', async () => {
  const now = new Date(2026, 11, 31, 20);
  const { state, modal, show, tick } = setup(now);
  state.seen = 'render-player-v2';
  show();
  await tick();
  assert.equal(state.modalId, 'snapNotice');
  assert.deepEqual(state.saves, ['endgame-midnight-2026']);
  modal.close();
  show();
  await tick();
  assert.equal(state.views, 1);
  now.setDate(32);
  show();
  await tick();
  assert.equal(state.modalId, 'whatsNewModal');
  assert.equal(state.views, 1);
});

test('a queued countdown notice expires at midnight', async () => {
  const now = new Date(2026, 11, 31, 23, 59, 59);
  const { state, show, tick } = setup(now);
  show();
  now.setSeconds(60);
  await tick();
  assert.equal(state.views, 0);
});
