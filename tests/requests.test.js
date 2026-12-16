import test from 'node:test';
import assert from 'node:assert/strict';
import { ClipBuffer } from '../extension/buffer.js';
import { DURATIONS, base64Length, encodeAudio } from '../extension/duration.js';
import { createRequests, trustedRequest } from '../extension/requests.js';

function makeClip(seconds) {
  const buffer = new ClipBuffer(seconds);
  const samples = new Float32Array(16_000);
  for (let i = 1; i <= seconds; i++) buffer.push(samples, i * 1_000);
  const { wav, range } = buffer.latest();
  return { data: encodeAudio(wav), range };
}
const clip = makeClip(5);
const { data } = clip;
const request = { type: 'request', reason: 'assistant', route: '/c/one' };
const sender = { id: 'self', frameId: 0, documentId: 'page-1', url: 'https://chatgpt.com/c/one',
  tab: { id: 10, active: true } };
const dialog = { id: 'self', documentId: 'view-1', url: 'chrome-extension://self/listen.html', frameId: 0,
  tab: { windowId: 88, id: 25 } };
function fixture(t) {
  const storage = {};
  const local = { key: 'never expose this to a chat page' };
  const delivered = [];
  const state = { now: Date.now(), session: { id: 'source1', tabTitle: 'Demo' }, delivered, storage, local,
    commands: [], notices: [], snapshots: 0 };
  const api = {
    storage: { local: { get: async () => local }, session: {
      get: async () => storage,
      set: async patch => Object.assign(storage,patch),
      remove: async key => delete storage[key]
    } },
    runtime: {
      id: 'self', getURL: page => 'chrome-extension://self/' + page,
      sendMessage: async command => {
        state.commands.push({ ...command });
        return state.onCommand ? state.onCommand(command) : { ok: true };
      }
    },
    windows: {
      create: async ({url}) => { state.id = url.split('#')[1]; return { id: 88 }; },
      update: async (id, change) => { state.focused = id === 88 && change.focused; },
      remove: async () => { state.closed = true; }
    },
    tabs: { sendMessage: async (tabId, msg, options) => {
      assert.equal(tabId, 10);
      assert.equal(options.documentId, sender.documentId);
      if (msg.type === 'notice') state.notices.push(msg);
      if (msg.type === 'ping') await state.onPing?.();
      if (msg.type === 'ping' && state.navigated) return { error: 'changed' };
      if (msg.type === 'deliver') {
        if (state.uploadError) return { error: state.uploadError };
        delivered.push(msg);
        await state.onDeliver?.();
      }
      return {ok:true};
    } }
  };
  state.api = createRequests(api, async () => {
    state.snapshots++;
    return state.clip || clip;
  }, async () => state.session, () => state.now);
  state.ask = async (s = sender, m = request) => {
    state.now += 4000;
    state.id = undefined;
    return state.api.open(m, s);
  };
  state.confirm = (type, extra = {}, from = dialog) => state.api.dialog({ id: state.id, type, ...extra }, from);
  state.command = (action, extra = {}, from = sender) => state.api.open({ ...request, action, ...extra }, from);
  state.begin = async allowExtract => {
    await state.command('start');
    await state.confirm('init');
    await state.confirm('started', { allowExtract });
  };
  state.setGlobal = enabled => {
    local.globalListening = enabled;
    return state.api.settingsChanged();
  };
  t.after(() => state.api.windowClosed(88));
  return state;
}

test('only top-level ChatGPT can propose a request, manual clicks require an active tab', () => {
  assert.ok(trustedRequest(request, sender, 'self'));
  assert.ok(!trustedRequest({...request,reason:'manual'}, {...sender,tab:{active:false,id:10}}, 'self'));
  for (const patch of [{ id:'other' }, {frameId:2}, {documentId:''}, {tab:null},
    { url:'https://chatgpt.com.evil.example/c/one' }, {url:'https://chatgpt.com/c/two'}])
    assert.ok(!trustedRequest(request, {...sender,...patch},'self'));
});

test('after the first send, validate both origins and the live conversation path', () => {
  const moved = { ...sender, url: 'https://chatgpt.com/', tab: { ...sender.tab, url: sender.url } };
  assert.equal(trustedRequest(request, moved, 'self'), true);
  assert.equal(trustedRequest({ ...request, route: '/' }, moved, 'self'), false);
  assert.equal(trustedRequest(request, { ...moved, url: 'https://other.invalid/' }, 'self'), false);
  for (const url of ['https://other.invalid/c/one', 'https://chatgpt.com/c/two', 'bad']) {
    assert.equal(trustedRequest(request, { ...sender, tab: { ...sender.tab, url } }, 'self'), false);
  }
  for (const route of ['/share/snapshot', '/settings']) {
    const tab = { ...sender.tab, url: 'https://chatgpt.com' + route };
    assert.equal(trustedRequest({ ...request, route }, { ...sender, tab }, 'self'), false);
  }
});

test('settings expose only a strict boolean to top-frame ChatGPT documents, even in background tabs', async t => {
  const f = fixture(t);
  const message = { type: 'settings', globalListening: true };
  const background = { ...sender, origin: 'https://chatgpt.com', tab: { id: 10, active: false } };
  assert.deepEqual(await f.api.open(message, background), { globalListening: false });
  assert.equal(f.local.globalListening, undefined);
  f.local.globalListening = 'true';
  assert.deepEqual(await f.api.open(message, sender), { globalListening: false });
  await f.setGlobal(true);
  assert.deepEqual(await f.api.open({ ...message, globalListening: false }, background), { globalListening: true });
  assert.equal(f.local.globalListening, true);
  assert.equal(f.id, undefined);
  await assert.rejects(f.api.open(message));
  for (const patch of [{ id: 'other' }, { id: undefined }, { frameId: 1 }, { documentId: '' },
    { tab: null }, { tab: { id: -1 } }, { url: 'https://chatgpt.com.evil.example/' },
    { url: 'http://chatgpt.com/' }, { origin: 'null' }, { url: 'blob:https://chatgpt.com/uuid' }]) {
    await assert.rejects(f.api.open(message, { ...sender, ...patch }));
  }
});

test('global mode requires a new confirmation for every cached or freshly selected clip', async t => {
  const f = fixture(t);
  await f.ask();
  await f.confirm('init');
  await f.confirm('accept', { remember: true });
  const grant = f.storage.webGrant;
  await f.setGlobal(true);
  assert.ok(!f.storage.webGrant);
  // Even a stale grant left in session storage cannot override the local setting.
  f.storage.webGrant = grant;
  assert.equal(await f.api.activeGrant(f.session.id), null);
  await f.ask(sender, { ...request, globalListening: false });
  assert.ok(f.id);
  assert.equal(f.delivered.length, 1);
  assert.equal((await f.confirm('init')).canRemember, false);
  await f.confirm('reject');
  await f.api.revoke();
  for (const reason of ['manual', 'assistant', 'assistant']) {
    const before = f.delivered.length;
    await f.ask(sender, { ...request, reason, globalListening: false });
    const init = await f.confirm('init');
    assert.equal(init.globalListening, true);
    assert.equal(init.canRemember, false);
    assert.equal(!!init.clip, !!f.session);
    assert.equal(f.delivered.length, before);
    await f.confirm('accept', { remember: true, clip });
    assert.equal(f.delivered.length, before + 1);
    assert.ok(!f.storage.webGrant);
    if (reason === 'assistant') f.session = null;
  }
});

test('changing modes cancels web requests in either direction but leaves local preview open', async t => {
  const f = fixture(t);
  for (const enabled of [true, false]) {
    f.closed = false;
    await f.ask();
    const init = await f.confirm('init');
    assert.equal(init.globalListening, !enabled);
    await f.setGlobal(enabled);
    assert.ok(f.closed);
    await assert.rejects(f.confirm('accept', { remember: true }));
  }
  assert.equal(f.delivered.length, 0);
  f.closed = false;
  await f.api.open({});
  assert.equal((await f.confirm('init')).local, true);
  await f.setGlobal(true);
  assert.equal(f.closed, false);
  assert.deepEqual(await f.confirm('alive'), { ok: true });
  await assert.rejects(f.confirm('accept'));
  await f.confirm('reject');
});

test('a settings change during delivery cannot reuse or recreate a continuous grant', async t => {
  for (const mode of ['rapid toggles', 'storage changed before notification', 'during upload']) {
    const f = fixture(t);
    await f.ask();
    await f.confirm('init');
    if (mode === 'during upload') {
      f.onDeliver = () => f.setGlobal(true);
      await f.confirm('accept', { remember: true });
    } else {
      await f.confirm('accept', { remember: true });
      f.onPing = async () => {
        if (mode === 'rapid toggles') {
          await f.setGlobal(true);
          await f.setGlobal(false);
        } else {
          f.local.globalListening = true;
        }
      };
      await assert.rejects(f.ask());
    }
    assert.equal(f.delivered.length, 1);
    assert.equal(await f.api.activeGrant(f.session.id), null);
  }
});

test('a completed global recording still honors cancellation through the final page check', async t => {
  for (const cancel of ['window', 'revoke', 'mode', 'navigate']) {
    const f = fixture(t);
    await f.setGlobal(true);
    f.session = null;
    await f.ask();
    await f.confirm('init');
    f.onPing = async () => {
      if (cancel === 'window') f.api.windowClosed(88);
      if (cancel === 'revoke') await f.api.open({ type: 'revoke' }, sender);
      if (cancel === 'mode') await f.setGlobal(false);
      if (cancel === 'navigate') await f.api.invalidate(sender.tab.id);
    };
    await assert.rejects(f.confirm('accept', { clip }));
    assert.equal(f.delivered.length, 0);
  }
});

test('freeze at request time, reject page approval, deliver only once to original document', async t => {
  const f = fixture(t);
  await f.ask();
  f.clip = { data: 'changed' };
  await assert.rejects(f.confirm('init',{},sender));
  const init = await f.confirm('init');
  assert.equal(init.clip.data === data, true);
  assert.equal(f.delivered.length, 0);
  await assert.rejects(f.confirm('accept',{}, {...dialog,documentId:'different'}));
  await f.confirm('accept', {clip:{data:'forged'}});
  assert.equal(f.delivered.length,1);
  assert.equal(f.delivered[0].data === data,true);
  await assert.rejects(f.confirm('accept'));
  assert.ok(!f.storage.webGrant);
});
test('denial, navigation, expiry, stop, or changing the source block fixed LISTEN clips', async t => {
  for (const mode of ['reject','navigated','expired','closed','source','stop']) {
    const f = fixture(t);
    await f.ask();
    await f.confirm('init');
    if (mode === 'reject') await f.confirm('reject');
    if (mode === 'closed') f.api.windowClosed(88);
    if (mode === 'expired') f.now += 900_000;
    if (mode === 'navigated') f.navigated = true;
    if (mode === 'source') f.session.id = 'new';
    if (mode === 'stop') await f.api.invalidate(33,'source1');
    await assert.rejects(f.confirm('accept'));
    assert.equal(f.delivered.length,0);
  }
});
test('one-off selection accepts every complete preset, including a full five-minute recording', async t => {
  const f = fixture(t);
  f.session = null;
  for (const seconds of DURATIONS) {
    await f.ask();
    const init = await f.confirm('init');
    assert.equal(init.expires - f.now, 900_000);
    f.now += seconds * 2_000 + 15_000; // Leave time for picking and previewing.
    const selected = makeClip(seconds);
    await f.confirm('accept', { clip: selected, remember: true });
    assert.equal(f.delivered.length, 1);
    const file = f.delivered.pop();
    assert.equal(file.range.durationMs, seconds * 1_000);
    assert.equal(file.data.length, base64Length(seconds));
    assert.ok(file.data === selected.data);
    assert.ok(!f.storage.webGrant);
  }
});

test('a five-minute snapshot can be confirmed until the fifteen-minute deadline, without extending the grant on reads', async t => {
  const f = fixture(t);
  f.clip = makeClip(300);
  await f.ask();
  const init = await f.confirm('init');
  assert.equal(init.clip.range.durationMs, 300_000);
  assert.equal(init.canRemember, true);
  f.now += 899_999;
  await f.confirm('accept', { remember: true });
  const until = f.now + 600_000;
  assert.equal(f.storage.webGrant.until, until);
  f.now = until - 4_001; // ask() advances the simulated clock by 4 seconds.
  await f.ask();
  assert.equal(f.id, undefined);
  assert.equal(f.delivered.length, 2);
  assert.ok(f.delivered.every(message => message.data === init.clip.data));
  assert.equal(f.storage.webGrant.until, until);
  f.now = until;
  assert.equal(await f.api.activeGrant(f.session.id), null);
  await f.ask();
  assert.ok(f.id);
  await f.confirm('init');
  f.now += 900_000;
  await assert.rejects(f.confirm('accept', { remember: true }));
  assert.equal(f.delivered.length, 2);
});

test('incomplete or unsupported one-off durations cannot deliver or grant access', async t => {
  const f = fixture(t);
  f.session = null;
  await f.ask();
  await f.confirm('init');
  for (const invalid of [
    null, { data }, { data, range: { durationMs: '5000' } },
    { data, range: { durationMs: 300_000 } },
    { data: data.slice(0, -4), range: clip.range },
    { data: Buffer.alloc(44 + 10 * 32_000).toString('base64'), range: { durationMs: 10_000 } }
  ]) {
    await assert.rejects(f.confirm('accept', { clip: invalid, remember: true }));
  }
  assert.equal(f.delivered.length, 0);
  assert.ok(!f.storage.webGrant);
});

test('explicit multi-use grant is scoped to document, route, source, time and can be revoked', async t => {
  for (const mode of ['new document','new source','route','timeout','revoke','stop','background']) {
    const f = fixture(t);
    await f.ask();
    await f.confirm('init');
    await f.confirm('accept',{remember:true});
    await f.ask();
    assert.equal(f.delivered.length,2);
    assert.equal(f.id, undefined);
    let s = sender, m = request;
    if (mode === 'background') s = {...sender,tab:{active:false,id:10}};
    if (mode === 'new document') s = {...sender,documentId:'page-2'};
    if (mode === 'new source') f.session.id = 'other';
    if (mode === 'route') {
      s = {...sender,url:'https://chatgpt.com/c/two'};
      m = {...request,route:'/c/two'};
    }
    if (mode === 'timeout') f.now += 600000;
    if (mode === 'revoke') await f.api.open({type:'revoke'},sender);
    if (mode === 'stop') await f.api.invalidate(33,'source1');
    await f.ask(s,m);
    assert.ok(f.id);
    assert.equal(f.delivered.length,2);
  }
});
test('one-off selection never grants continued access, local preview can never upload', async t => {
  const f = fixture(t);
  f.session = null;
  await f.ask();
  assert.ok(!(await f.confirm('init')).clip);
  await f.confirm('accept',{clip,remember:true});
  assert.equal(f.delivered.length,1);
  assert.ok(!f.storage.webGrant);
  f.session = { id: 'source2' };
  await f.api.open({});
  assert.ok((await f.confirm('init')).local);
  await assert.rejects(f.confirm('accept'));
  assert.equal(f.delivered.length,1);
});
test('a page without a conversation id cannot remember permission', async t => {
  const f = fixture(t);
  await f.ask({...sender,url:'https://chatgpt.com/'},{...request,route:'/'});
  assert.equal((await f.confirm('init')).canRemember,false);
  await f.confirm('accept',{remember:true});
  assert.equal(f.delivered.length,1);
  assert.ok(!f.storage.webGrant);
});

test('only a request needing another confirmation brings the recording window forward', async t => {
  for (const allow of [true, false]) {
    const f = fixture(t);
    await f.begin(allow);
    await f.command('extract');
    assert.equal(!!f.focused, !allow);
    await f.confirm('reject');
  }
});

test('START always uses its own dialog without reading a popup capture or inheriting a grant', async t => {
  for (const reason of ['manual', 'assistant']) {
    const f = fixture(t);
    f.storage.webGrant = { sessionId: f.session.id, documentId: sender.documentId,
      tabId: sender.tab.id, route: request.route, until: f.now + 60_000 };
    await f.command('start', { reason, allowExtract: true });
    const init = await f.confirm('init');
    assert.equal(init.sessionMode, true);
    assert.equal(init.canRemember, false);
    assert.equal(init.clip, undefined);
    assert.equal(init.expires, null);
    assert.equal(f.snapshots, 0);
    assert.equal(f.storage.webGrant, undefined);
    await assert.rejects(f.command('stop'));
    await assert.rejects(f.command('extract'));
    await assert.rejects(f.confirm('extract', { manual: true, clip }));
    await assert.rejects(f.confirm('accept', { clip, remember: true }));
    await assert.rejects(f.confirm('stopped'));
    for (const from of [sender, { ...dialog, documentId: 'another' },
      { ...dialog, tab: { id: 26, windowId: 88 } }, { ...dialog, frameId: 1 }]) {
      await assert.rejects(f.confirm('started', { allowExtract: true }, from));
    }
    await f.confirm('started');
    await assert.rejects(f.confirm('started', { allowExtract: true }));
    await f.command('extract', { allowExtract: true });
    const command = f.commands.at(-1);
    assert.equal(command.allowExtract, false);
    await assert.rejects(f.confirm('extract', { requestId: command.requestId, clip }));
    await assert.rejects(f.confirm('extract', { manual: true, clip }, sender));
    assert.equal(f.delivered.length, 0);
    await f.confirm('extract', { manual: true, clip, remember: true });
    assert.equal(f.delivered.length, 1);
    assert.equal(f.storage.webGrant, undefined);
    await f.confirm('reject');
    assert.deepEqual(f.notices.map(n => n.state), ['recording', 'review', 'closed']);
  }
});

test('on-demand sessions have no timer while waiting, recording, or retaining a stopped clip', async t => {
  const f = fixture(t);
  const timer = t.mock.method(globalThis, 'setTimeout');
  const day = 24 * 60 * 60_000;
  await f.command('start');
  f.now += day;
  assert.equal((await f.confirm('init')).expires, null);
  f.now += day;
  assert.deepEqual(await f.confirm('alive'), { ok: true });
  await assert.rejects(f.command('extract')); // Waiting is not consent.
  await f.confirm('started', { allowExtract: true });
  for (const state of ['recording', 'stopped']) {
    f.now += 7 * day;
    assert.deepEqual(await f.confirm('alive'), { ok: true });
    await f.command('extract');
    await f.confirm('extract', { clip, requestId: f.commands.at(-1).requestId });
    if (state === 'recording') {
      await f.command('stop');
      await f.confirm('stopped');
    }
  }
  assert.equal(f.delivered.length, 2);
  assert.equal(timer.mock.callCount(), 0);
  assert.ok(!f.closed);
  await f.api.open({ type: 'revoke' }, sender);
  assert.ok(f.closed);
  await assert.rejects(f.command('extract'));

  // The independent fixed-duration flow still expires after 15 minutes.
  await f.ask();
  assert.equal((await f.confirm('init')).expires, f.now + 900_000);
  assert.equal(timer.mock.callCount(), 1);
  assert.equal(timer.mock.calls[0].arguments[1], 900_000);
  f.now += 900_000;
  await assert.rejects(f.confirm('accept'));
  assert.equal(f.delivered.length, 2);
});

test('STOP and EXTRACT are immediate, non-blocking, and usable after recording has stopped', async t => {
  const f = fixture(t);
  await f.setGlobal(true);
  await f.begin(true);
  // A dialog might wait on the same worker queue before acknowledging.
  f.onCommand = () => new Promise(() => {});
  await f.command('stop');
  assert.deepEqual(f.commands[0], { target: 'session', id: f.id, type: 'stop' });
  await assert.rejects(f.command('stop'));
  await f.confirm('stopped');
  await assert.rejects(f.confirm('started'));
  await assert.rejects(f.command('stop'));
  const background = { ...sender, tab: { id: 10, active: false } };
  for (const seconds of [5, 300, undefined]) {
    await f.command('extract', { seconds }, background);
    const cmd = f.commands.at(-1);
    assert.ok(cmd.requestId);
    assert.deepEqual(cmd, { target: 'session', id: f.id, type: 'extract', allowExtract: true,
      requestId: cmd.requestId, ...(seconds ? { seconds } : {}) });
    await assert.rejects(f.confirm('extract', { requestId: 'forged', clip }));
    await f.confirm('extract', { requestId: cmd.requestId, clip });
    await assert.rejects(f.confirm('extract', { requestId: cmd.requestId, clip }));
  }
  assert.equal(new Set(f.commands.slice(1).map(c => c.requestId)).size, 3);
  assert.equal(f.delivered.length, 3);
  assert.ok(f.delivered.every(m => m.target === 'chat' && m.sessionMode && m.route === request.route));
  assert.equal(f.storage.webGrant, undefined);
  f.api.windowClosed(88);
  assert.deepEqual(f.notices.map(n => n.state), ['recording', 'stopped', 'closed']);
  assert.ok(f.notices.every(n => n.target === 'chat' && n.route === request.route && n.sessionMode && n.text));
});

test('only assistant requests in the initiating tab, document and route can control a session', async t => {
  const f = fixture(t);
  await f.begin(true);
  for (const action of ['stop', 'extract']) {
    await assert.rejects(f.command(action, { reason: 'manual' }));
    await assert.rejects(f.command(action, {}, { ...sender, tab: { ...sender.tab, id: 11 } }));
    await assert.rejects(f.command(action, {}, { ...sender, documentId: 'other' }));
    await assert.rejects(f.command(action, { route: '/c/other' }, { ...sender, url: 'https://chatgpt.com/c/other' }));
  }
  for (const seconds of [0, 301, 0.5, '5', null, NaN, Infinity]) {
    await assert.rejects(f.command('extract', { seconds }));
  }
  await assert.rejects(f.command('other'));
  assert.equal(f.commands.length, 0);
  await f.command('extract', { seconds: 1 });
  await assert.rejects(f.confirm('extract', { requestId: f.commands[0].requestId, clip }));
  assert.equal(f.delivered.length, 0);
});

test('extract checks integer milliseconds, matching timestamps, and mono 16 kHz PCM16 WAV sizes', async t => {
  const f = fixture(t);
  await f.begin(false);
  for (const ms of [1, 1001, 2033, 4999, 300_000]) {
    const buffer = new ClipBuffer(ms <= 5000 ? 5 : 300);
    buffer.push(new Float32Array(ms * 16), 1_000_000);
    const { wav, range } = buffer.extract();
    await f.confirm('extract', { manual: true, clip: { data: encodeAudio(wav), range } });
    assert.equal(f.delivered.pop().range.durationMs, ms);
  }
  const wrongHeader = Buffer.from(data, 'base64');
  wrongHeader.writeUInt32LE(44_100, 24);
  for (const invalid of [
    null, { data }, { range: clip.range, data: data.slice(0, -4) },
    { range: clip.range, data: wrongHeader.toString('base64') },
    { range: clip.range, data: data.slice(0, -1) + '*' },
    ...[{ durationMs: 0 }, { durationMs: 300001 }, { durationMs: 5.5 }, { durationMs: '5000' },
      { endMs: 4999 }, { startMs: '0' }, { startMs: 0.5, endMs: 5000.5 }]
      .map(patch => ({ data, range: { ...clip.range, ...patch } }))
  ]) await assert.rejects(f.confirm('extract', { clip: invalid, manual: true }));
  assert.equal(f.delivered.length, 0);
});

test('an automatic extraction ticket is single use even on errors, and manual retry stays possible', async t => {
  const f = fixture(t);
  await f.begin(true);
  await f.command('extract');
  await f.command('extract');
  const [old, current] = f.commands;
  await assert.rejects(f.confirm('extract', { clip, requestId: old.requestId }));
  f.uploadError = '网站未接受附件';
  await assert.rejects(f.confirm('extract', { clip, requestId: current.requestId }), /网站未接受/);
  f.uploadError = null;
  await assert.rejects(f.confirm('extract', { clip, requestId: current.requestId }));
  assert.equal(f.delivered.length, 0);
  assert.ok(!f.closed);
  await f.confirm('extract', { clip, manual: true });
  assert.equal(f.delivered.length, 1);
});

test('a missing dialog cannot leave a usable extraction ticket or permanently block STOP', async t => {
  const f = fixture(t);
  await f.begin(true);
  f.onCommand = () => { throw new Error('receiving end unavailable'); };
  await f.command('extract');
  await assert.rejects(f.confirm('extract', { clip, requestId: f.commands[0].requestId }));
  await f.command('stop');
  f.onCommand = null;
  await f.command('stop');
  assert.deepEqual(f.commands.map(c => c.type), ['extract', 'stop', 'stop']);
  assert.equal(f.delivered.length, 0);
});

test('mode changes, revocation, closure and navigation invalidate recording sessions', async t => {
  for (const end of ['mode', 'revoke', 'popup', 'closed', 'navigation', 'dialog navigation', 'ping']) {
    const f = fixture(t);
    await f.begin(true);
    await f.command('extract');
    if (end === 'mode') await f.setGlobal(true);
    if (end === 'revoke') await f.api.open({ type: 'revoke' }, sender);
    if (end === 'popup') await f.api.revoke();
    if (end === 'closed') f.api.windowClosed(88);
    if (end === 'navigation') await f.api.invalidate(sender.tab.id);
    if (end === 'dialog navigation') await f.api.invalidate(dialog.tab.id);
    if (end === 'ping') f.onPing = () => f.api.windowClosed(88);
    await assert.rejects(f.confirm('extract', { requestId: f.commands[0].requestId, clip }));
    await assert.rejects(f.command('extract'));
    await assert.rejects(f.confirm('extract', { manual: true, clip }));
    assert.equal(f.delivered.length, 0);
    assert.equal(f.notices.at(-1).state, 'closed');
  }
});
