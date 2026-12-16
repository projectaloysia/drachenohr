import test from 'node:test';
import assert from 'node:assert/strict';

const sender = { id: 'self', frameId: 0, documentId: 'chat', url: 'https://chatgpt.com/c/one',
  tab: { id: 12, active: false } };

async function worker(t, events = true) {
  const original = globalThis.chrome;
  t.after(() => { globalThis.chrome = original; });
  const local = { key: 'private' };
  const session = { webGrant: { documentId: 'chat' } };
  const sent = [];
  const closed = [];
  const idle = { addListener() {} };
  let receive, changed, access;
  globalThis.chrome = {
    runtime: {
      id: 'self', getURL: path => 'chrome-extension://self/' + path,
      onMessage: { addListener: fn => { receive = fn; } }
    },
    storage: {
      local: {
        setAccessLevel: options => { access = options.accessLevel; },
        get: async key => ({ [key]: local[key] })
      },
      session: { get: async () => session, remove: async key => delete session[key] },
      onChanged: events ? { addListener: fn => { changed = fn; } } : undefined
    },
    windows: {
      onRemoved: idle, create: async () => ({ id: 88 }),
      remove: async id => { closed.push(id); }
    },
    tabs: {
      onRemoved: idle, onUpdated: idle,
      query: async filter => {
        assert.deepEqual(filter, {});
        return [{ id: 10, active: true }, { id: 11 }, sender.tab, {}];
      },
      sendMessage: async (id, message, options) => {
        sent.push({ id, message, options });
        if (id === 11) throw new Error('No receiving end');
      }
    }
  };
  await import('../extension/worker.js?scenario=' + encodeURIComponent(t.name));
  assert.equal(access, 'TRUSTED_CONTEXTS');
  const send = (message = { type: 'settings' }, source = sender) => new Promise(resolve => {
    assert.equal(receive({ target: 'web', ...message }, source, resolve), true);
  });
  return { local, session, changed, sent, closed, send };
}

test('worker revokes on a genuine local change and broadcasts only the flag to all top frames', async t => {
  const f = await worker(t);
  assert.deepEqual(await f.send(), { globalListening: false });
  assert.ok((await f.send(undefined, { ...sender, frameId: 1 })).error);
  assert.deepEqual(await f.send({ type: 'request', reason: 'assistant', route: '/c/one' }), { ok: true });
  f.changed({ globalListening: { newValue: true } }, 'session');
  f.changed({ key: { newValue: 'other' } }, 'local');
  f.changed({ globalListening: { oldValue: false, newValue: false } }, 'local');
  assert.deepEqual(await f.send(), { globalListening: false });
  assert.ok(f.session.webGrant);
  assert.deepEqual(f.closed, []);
  assert.deepEqual(f.sent, []);
  for (const enabled of [true, false]) {
    const oldValue = f.local.globalListening;
    f.local.globalListening = enabled;
    f.changed({ globalListening: { oldValue, newValue: enabled } }, 'local');
    assert.deepEqual(await f.send(), { globalListening: enabled });
    assert.equal(f.session.webGrant, undefined);
    assert.deepEqual(f.closed, [88]);
    assert.deepEqual(f.sent.splice(0), [10, 11, 12].map(id => ({
      id, message: { target: 'chat', type: 'settings', globalListening: enabled }, options: { frameId: 0 }
    })));
  }
});

test('worker can read the setting when the browser harness has no storage events', async t => {
  const f = await worker(t, false);
  f.local.globalListening = true;
  assert.deepEqual(await f.send({ type: 'settings', globalListening: false }), { globalListening: true });
});

test('a queued web request cannot open a dialog after the user switches mode', async t => {
  const f = await worker(t);
  const request = f.send({ type: 'request', reason: 'assistant', route: '/c/one' });
  f.local.globalListening = true;
  f.changed({ globalListening: { newValue: true } }, 'local');
  assert.ok((await request).error);
  assert.deepEqual(await f.send(), { globalListening: true });
});
