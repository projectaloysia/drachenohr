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
  tab: { windowId: 88 } };
function fixture(t) {
  const storage = {};
  const delivered = [];
  const state = { now: Date.now(), session: { id: 'source1', tabTitle: 'Demo' }, delivered, storage };
  const api = {
    storage: { session: {
      get: async () => storage,
      set: async patch => Object.assign(storage,patch),
      remove: async key => delete storage[key]
    } },
    runtime: { id: 'self', getURL: page => 'chrome-extension://self/' + page },
    windows: {
      create: async ({url}) => { state.id = url.split('#')[1]; return { id: 88 }; },
      remove: async () => { state.closed = true; }
    },
    tabs: { sendMessage: async (tabId, msg, options) => {
      assert.equal(tabId, 10);
      assert.equal(options.documentId, sender.documentId);
      if (msg.type === 'ping' && state.navigated) return { error: 'changed' };
      if (msg.type === 'deliver') delivered.push(msg);
      return {ok:true};
    } }
  };
  state.api = createRequests(api, async () => state.clip || clip, async () => state.session, () => state.now);
  state.ask = async (s = sender, m = request) => {
    state.now += 4000;
    state.id = undefined;
    return state.api.open(m, s);
  };
  state.confirm = (type, extra = {}, from = dialog) => state.api.dialog({ id: state.id, type, ...extra }, from);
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
test('denial, navigation, expiry, stop, or changing the source all prevent release', async t => {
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
