import test from 'node:test';
import assert from 'node:assert/strict';

const sender = {
  id: 'self',
  frameId: 0,
  documentId: 'video',
  url: 'https://www.bilibili.com/video/BV1qJUuzcEoi/',
  tab: { id: 7 }
};
async function setup(t) {
  const previous = globalThis.chrome;
  t.after(() => {
    globalThis.chrome = previous;
  });
  const local = { key: 'not-page-data' };
  const sent = [];
  const noop = { addListener() {} };
  let receive, changed;
  globalThis.chrome = {
    storage: {
      local: { setAccessLevel() {}, get: async (k) => ({ [k]: local[k] }) },
      onChanged: { addListener: (f) => (changed = f) }
    },
    runtime: {
      id: 'self',
      getURL: (p) => 'chrome-extension://self/' + p,
      onMessage: { addListener: (f) => (receive = f) }
    },
    tabs: {
      query: async () => [{ id: 7 }],
      sendMessage: async (id, msg) => sent.push([id, msg]),
      onRemoved: noop,
      onUpdated: noop
    }
  };
  await import('../extension/worker.js?test=' + encodeURIComponent(t.name));
  function send(message, from = sender) {
    return new Promise((resolve) => {
      if (receive(message, from, resolve) !== true) resolve(null);
    });
  }
  return { send, sent, changed, local };
}
test('only the video page receives the automatic preference, never keys', async (t) => {
  const { local, send } = await setup(t);
  const msg = { target: 'bili', type: 'settings' };
  assert.deepEqual(await send(msg), { globalListening: true });
  local.globalListening = false;
  assert.deepEqual(await send(msg), { globalListening: false });
  for (const patch of [
    { frameId: 1 },
    { url: 'https://www.bilibili.com.other/video/1' },
    { id: 'other' },
    { url: 'https://chatgpt.com/' }
  ]) {
    assert.equal(await send(msg, { ...sender, ...patch }), null);
  }
});
test('old dialog and chat commands no longer have a route to the worker', async (t) => {
  const { send } = await setup(t);
  for (const target of ['web', 'listen', 'session'])
    for (const type of ['init', 'request', 'extract', 'accept', 'start']) {
      assert.equal(await send({ target, type, action: 'start' }), null);
    }
  for (const type of ['start', 'preview', 'stop']) assert.equal(await send({ target: 'worker', type }), null);
});
test('turning off audio broadcasts only a boolean and is reversible', async (t) => {
  const { changed, sent } = await setup(t);
  changed({ globalListening: { newValue: false } }, 'local');
  changed({ globalListening: { oldValue: false, newValue: true } }, 'local');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    sent,
    [false, true].map((value) => [7, { target: 'bili', type: 'settings', globalListening: value }])
  );
});
