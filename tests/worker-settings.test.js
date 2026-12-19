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
      local: {
        setAccessLevel() {},
        get: async (keys) => Object.fromEntries([].concat(keys).map((k) => [k, local[k]]))
      },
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
  assert.deepEqual(await send(msg), { globalListening: true, videoClips: true, videoOnly: false });
  local.videoOnly = true;
  assert.deepEqual(await send(msg), { globalListening: true, videoClips: true, videoOnly: true });
  local.globalListening = false;
  assert.deepEqual(await send(msg), { globalListening: false, videoClips: false, videoOnly: false });
  local.globalListening = true;
  local.videoClips = false;
  assert.deepEqual(await send(msg), { globalListening: true, videoClips: false, videoOnly: false });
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
test('changing any switch broadcasts only the effective media settings', async (t) => {
  const { changed, sent, local } = await setup(t);
  function update(name, value) {
    const oldValue = local[name];
    local[name] = value;
    changed({ [name]: { oldValue, newValue: value } }, 'local');
  }
  changed({ videoClips: { newValue: false } }, 'session');
  update('key', 'private');
  update('videoOnly', true);
  update('videoClips', false);
  update('globalListening', false);
  update('globalListening', true);
  update('videoClips', true);
  update('videoOnly', false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    sent,
    [
      [true, true, true],
      [true, false, false],
      [false, false, false],
      [true, false, false],
      [true, true, true],
      [true, true, false]
    ].map(([globalListening, videoClips, videoOnly]) =>
      [7, { target: 'bili', type: 'settings', globalListening, videoClips, videoOnly }])
  );
});
test('settings read failure disables both media paths', async (t) => {
  const { send } = await setup(t);
  chrome.storage.local.get = async () => { throw new Error('Read failed'); };
  assert.deepEqual(await send({ target: 'bili', type: 'settings' }), {
    globalListening: false, videoClips: false, videoOnly: false
  });
});
