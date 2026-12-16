// A local, synthetic conversation. Every request is intercepted before launch
// of the content script. No cookies, account, clipboard or real chat are used.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { DURATIONS, wavBytes } from '../extension/duration.js';

const marker = '[[DRACHENOHR:LISTEN]]';
const fixture = await readFile(new URL('../fixtures/01.wav', import.meta.url));
const track = fixture.toString('base64');
const script = await readFile(new URL('../extension/chat.js', import.meta.url), 'utf8');
const chrome = process.env.CHROMIUM || [
  process.env.ProgramFiles + '/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(existsSync);

function mock() {
  window.calls = [];
  window.attachments = [];
  window.sent = 0;
  window.copied = '';
  let listener;
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async value => { copied = value; } }
  });
  const id = 'mock-extension';
  window.chrome.runtime = {
    id,
    onMessage: { addListener: callback => { listener = callback; } },
    sendMessage: async msg => {
      if (msg.type === 'settings') return { globalListening: window.globalOn === true };
      calls.push(msg);
      if (window.denied) return { error: '已拒绝本次请求' };
      if (msg.type === 'request' && window.earlyDelivery) window.earlyResult = receive(earlyDelivery);
      return { ok: true };
    }
  };
  window.receive = (message, sender) => {
    let response;
    listener({ route: location.pathname, target: 'chat', ...message }, sender || { id },
      value => { response = value; });
    return response;
  };
  let n = 0;
  window.write = (role, text, tag = 'p') => {
    const row = document.createElement('div');
    row.dataset.messageAuthorRole = role;
    row.dataset.messageId = 'row' + n++;
    const content = document.createElement(tag);
    content.textContent = text;
    row.append(content);
    document.querySelector('main').append(row);
    return content;
  };
  write('user', 'earlier');
  write('assistant', '[[DRACHENOHR:LISTEN]]');
  const input = document.querySelector('#prompt-textarea');
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      write('user', input.innerText);
      input.innerText = '';
    }
  });
  document.querySelector('[data-testid="send-button"]').onclick = () => write('user', 'click');
  document.querySelector('form').onsubmit = e => { e.preventDefault(); sent++; };
  document.querySelector('#upload-files').onchange = e => {
    const [file] = e.target.files;
    attachments.push({ name: file.name, size: file.size, type: file.type });
  };
}

const browser = await chromium.launch({ executablePath: chrome, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<main></main><form><div id="prompt-textarea" contenteditable="true"></div>' +
      '<input type="file" id="upload-files" hidden multiple><button type="button" data-testid="send-button">发送</button></form>'
  }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  page.setDefaultTimeout(4000);
  await page.goto('https://example.invalid/');
  await page.addScriptTag({ content: script });
  assert.equal(await page.locator('#drachenohr-chat').count(), 0);
  await page.goto('https://chatgpt.com/');
  await page.evaluate(mock);
  await page.addScriptTag({ content: script });
  const open = () => page.getByRole('button', { name: '龙之耳', exact: true }).click();
  const manual = async () => {
    await open();
    await page.getByRole('button', { name: '选择时长并听音' }).click();
  };
  const count = () => page.evaluate(() => calls.length);
  const listen = page.getByRole('switch', { name: '本对话唤听' });
  const send = () => page.locator('[data-testid=send-button]').click();
  const receive = (msg, sender) => page.evaluate(([obj, from]) => window.receive(obj, from), [msg, sender]);
  const deliver = { type: 'deliver', data: track, range: { durationMs: 5000 } };
  const settle = () => page.waitForTimeout(550);
  const replyWith = (text, tag) => page.evaluate(([msg, node]) => { write('assistant', msg, node); }, [text, tag]);

  // Opt-in is per conversation. A preloaded marker and an unsolicited response
  // must not be treated as requests, nor should a marker in a user message.
  await open();
  assert.equal(await listen.getAttribute('aria-checked'), 'false');
  await page.getByRole('button', { name: '复制唤听指令' }).click();
  assert.ok(await page.evaluate(token => copied.includes(token), marker));
  assert.ok(await page.evaluate(() => !copied.includes('5 秒')));
  await replyWith(marker);
  await settle();
  assert.equal(await count(), 0);
  const input = page.locator('#prompt-textarea');
  await input.fill(marker);
  await input.press('Enter');
  await page.evaluate(() => history.pushState({}, '', '/c/new'));
  await replyWith(marker, 'pre');
  await settle();
  assert.equal(await count(), 0);
  await replyWith(marker, 'code');
  await settle();
  assert.equal(await count(), 0);
  await replyWith('quoted ' + marker);
  await settle();
  assert.equal(await count(), 0);
  await send();
  await replyWith('请稍候\n' + marker);
  await page.waitForFunction(() => calls.length === 1);
  assert.deepEqual(await page.evaluate(() => calls[0]), {
    target: 'web', type: 'request', route: '/c/new', reason: 'assistant'
  });
  await replyWith(marker);
  await settle();
  assert.equal(await count(), 1);

  // Only our extension may deliver. Never retry on duplicate delivery or a
  // different route. Do not change or send the text already in the editor.
  assert.deepEqual(await receive({ type: 'ping' }), { ok: true });
  assert.deepEqual(await receive({ type: 'notice', text: '等待授权' }), { ok: true });
  assert.equal(await receive(deliver, { id: 'different-extension' }), undefined);
  assert.equal(await receive(deliver, { id: 'mock-extension', tab: { id: 3 } }), undefined);
  assert.ok((await receive({ ...deliver, route: '/c/unrelated' })).error);
  await input.fill('未发送的草稿');
  assert.deepEqual(await receive(deliver), { ok: true });
  assert.ok((await receive(deliver)).error);
  const files = await page.evaluate(() => attachments);
  assert.equal(files.length, 1);
  assert.equal(files[0].size, 160044);
  assert.equal(files[0].type, 'audio/wav');
  assert.match(files[0].name, /\.wav$/);
  assert.equal(await input.innerText(), '未发送的草稿');
  assert.equal(await page.evaluate(() => sent), 0);

  // Navigation invalidates a pending request even when returning to the
  // original path. History nodes in another conversation never trigger.
  await manual();
  await page.evaluate(() => history.pushState({}, '', '/c/other'));
  await open();
  assert.equal(await listen.getAttribute('aria-checked'), 'false');
  await send();
  await replyWith(marker);
  await settle();
  assert.equal(await page.evaluate(() => calls.filter(c => c.type === 'request').length), 2);
  assert.equal(await page.evaluate(() => calls.at(-1).type), 'revoke');
  await page.evaluate(() => history.pushState({}, '', '/c/new'));
  assert.ok((await receive(deliver)).error);
  await page.evaluate(() => { window.denied = true; });
  await manual();
  assert.ok((await receive(deliver)).error);
  assert.equal(await page.evaluate(() => attachments.length), 1);
  await page.evaluate(() => { window.denied = false; });
  // Leave the file input ready for use, so each failure must be due to the
  // payload validation itself. A one-byte truncation keeps the base64 length.
  await page.evaluate(() => { document.querySelector('#upload-files').value = ''; });
  function corrupt(offset) {
    const copy = Buffer.from(fixture);
    copy[offset] ^= 1;
    return { ...deliver, data: copy.toString('base64') };
  }
  for (const bad of [
    { ...deliver, data: 'garbage' },
    { ...deliver, data: fixture.subarray(0, -1).toString('base64') },
    { ...deliver, data: '*' + track.slice(1) },
    { ...deliver, range: null },
    { ...deliver, range: { durationMs: '5000' } },
    { ...deliver, range: { durationMs: 30_000 } },
    { ...deliver, range: { durationMs: 301_000 } },
    ...[0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40].map(corrupt)
  ]) {
    await manual();
    assert.ok((await receive(bad)).error);
  }
  assert.equal(await page.evaluate(() => attachments.length), 1);

  // Build the large waveforms in the synthetic page to keep multi-megabyte
  // strings out of the testing transport. Simulate time spent recording.
  await page.evaluate(base => {
    const now = Date.now;
    window.elapse = ms => { Date.now = () => now() + ms; };
    window.addWav = async seconds => {
      const picker = document.querySelector('#upload-files');
      picker.value = '';
      const pcm = 32000 * seconds;
      const bytes = Uint8Array.from(atob(base), c => c.charCodeAt(0));
      const header = new DataView(bytes.buffer);
      header.setUint32(4, 36 + pcm, true);
      header.setUint32(40, pcm, true);
      const data = btoa(String.fromCharCode(...bytes) + '\0'.repeat(pcm - 1) + '\x7f');
      const result = receive({ type: 'deliver', data, range: { durationMs: seconds * 1000 } });
      const [file] = picker.files;
      if (!file) return result;
      const tail = new Uint8Array(await file.slice(-1).arrayBuffer())[0];
      return { ...result, size: file.size, tail };
    };
  }, fixture.subarray(0, 44).toString('base64'));
  for (const seconds of DURATIONS.filter(seconds => seconds !== 5)) {
    await manual();
    const result = await page.evaluate(async seconds => {
      elapse(seconds * 1000 + 10000);
      const value = await addWav(seconds);
      elapse(0);
      return value;
    }, seconds);
    assert.deepEqual(result, { ok: true, size: wavBytes(seconds), tail: 127 });
  }
  await manual();
  assert.ok((await page.evaluate(() => addWav(10))).error);
  await manual();
  await page.evaluate(() => elapse(900000));
  assert.ok((await receive(deliver)).error);
  await page.evaluate(() => elapse(0));
  assert.equal(await page.evaluate(() => attachments.length), DURATIONS.length);
  await page.evaluate(data => {
    document.querySelector('#upload-files').remove();
    document.querySelector('#prompt-textarea').onpaste = e => {
      e.preventDefault();
      window.pasted = e.clipboardData.files[0].size;
    };
    window.earlyDelivery = data;
  }, deliver);
  await manual();
  assert.deepEqual(await page.evaluate(() => earlyResult), { ok: true });
  assert.equal(await page.evaluate(() => pasted), 160044);
  assert.equal(await page.evaluate(() => sent), 0);
  assert.equal(await page.evaluate(() => calls.at(-1).reason), 'manual');
  await open();
  await listen.click();
  assert.equal(await listen.getAttribute('aria-checked'), 'true');
  await listen.click();
  assert.deepEqual(await page.evaluate(() => calls.at(-1)), {
    target: 'web', type: 'revoke', route: '/c/new'
  });
  await open();
  await page.getByRole('button', { name: '撤销持续授权' }).click();
  assert.equal(await page.evaluate(() => calls.at(-1).type), 'revoke');
  await page.evaluate(() => history.pushState({}, '', '/share/a-public-transcript'));
  assert.equal(await page.locator('#drachenohr-chat').isVisible(), false);
  assert.ok((await receive({ type: 'ping' })).error);
  await page.evaluate(() => history.pushState({}, '', '/settings'));
  assert.equal(await page.locator('#drachenohr-chat').isVisible(), false);
  await page.evaluate(() => history.pushState({}, '', '/g/g-custom/c/private'));
  await open();
  assert.equal(await listen.getAttribute('aria-checked'), 'false');
  await page.evaluate(() => {
    document.querySelector('#prompt-textarea').remove();
  });
  assert.equal(await page.locator('#drachenohr-chat').isVisible(), false);

  // Global listening is an explicit extension setting, never a value read
  // from the site. Enable it while an old conversation is already open.
  await page.goto('https://chatgpt.com/c/old');
  await page.evaluate(mock);
  await page.addScriptTag({ content: script });
  const settings = { type: 'settings', globalListening: true };
  assert.equal(await receive(settings, { id: 'other' }), undefined);
  assert.equal(await receive(settings, { id: 'mock-extension', tab: { id: 1 } }), undefined);
  await input.fill('已有草稿');
  assert.equal(await input.innerText(), '已有草稿');
  await receive(settings);
  assert.equal(await input.innerText(), '已有草稿');
  await input.press('End');
  await page.keyboard.insertText('，请听一听');
  const draft = await input.innerText();
  assert.equal(draft.split(marker).length, 2);
  assert.ok(draft.includes('已有草稿，请听一听'));
  assert.equal(await count(), 0);
  assert.equal(await page.evaluate(() => sent), 0);
  await input.press('Enter');
  await replyWith(marker);
  await page.waitForFunction(() => calls.some(c => c.type === 'request'));
  assert.equal(await page.evaluate(() => calls.filter(c => c.type === 'request').length), 1);
  await input.fill('继续');
  assert.equal(await input.innerText(), '继续');

  // Switching away and back should respect the already sent instructions.
  async function navigate(path, prior = '') {
    await page.evaluate(([path, prior]) => {
      document.querySelector('main').replaceChildren();
      document.querySelector('#prompt-textarea').replaceChildren();
      history.pushState({}, '', path);
      if (prior) write('user', prior);
    }, [path, prior]);
  }
  await navigate('/c/two', '请看这段视频');
  await input.fill('在吗');
  assert.ok((await input.innerText()).includes(marker));
  await page.evaluate(() => {
    // Rich text editors can replace inserted nodes with fresh copies.
    const p = document.querySelector('#prompt-textarea > p:last-child');
    p.replaceWith(p.cloneNode(true));
  });
  await receive({ ...settings, globalListening: false });
  assert.equal(await input.innerText(), '在吗');
  await receive(settings);
  await navigate('/c/old', draft);
  await input.fill('下一段');
  assert.equal(await input.innerText(), '下一段');
  await navigate('/g/g-test/c/previous', '龙之耳。请单独写 ' + marker);
  await input.fill('已经启用');
  assert.equal(await input.innerText(), '已经启用');
  await navigate('/g/g-test/project');
  await input.fill('请听这个项目中的视频');
  assert.ok((await input.innerText()).includes(marker));
  await input.press('Enter');
  await page.evaluate(() => history.pushState({}, '', '/g/g-test/c/project-chat'));
  await input.fill('接下来');
  assert.equal(await input.innerText(), '接下来');
  await navigate('/');
  await input.fill('首条');
  assert.ok((await input.innerText()).includes(marker));
  await input.fill('我选择删除说明');
  await page.keyboard.insertText('。');
  assert.equal(await input.innerText(), '我选择删除说明。');
  await navigate('/c/edited');
  await input.fill('测试');
  await input.locator('p').evaluate(p => { p.textContent = '保留我的修改'; });
  await receive({ ...settings, globalListening: false });
  assert.ok((await input.innerText()).includes('保留我的修改'));
  await navigate('/c/off');
  await input.fill('保持原样');
  assert.equal(await input.innerText(), '保持原样');

  // Plain textareas must preserve selection and avoid a second insertion.
  await page.evaluate(() => {
    const area = document.createElement('textarea');
    area.id = 'prompt-textarea';
    document.querySelector('#prompt-textarea').replaceWith(area);
  });
  await receive(settings);
  await input.click();
  await page.keyboard.type('abc');
  assert.ok((await input.inputValue()).startsWith('abc\n\n'));
  assert.equal((await input.inputValue()).split(marker).length, 2);
  assert.equal(await input.evaluate(el => el.selectionStart), 3);
  await receive({ ...settings, globalListening: false });
  assert.equal(await input.inputValue(), 'abc');
  assert.equal(await page.evaluate(() => sent), 0);
  assert.equal(await page.evaluate(() => copied), '');
  assert.equal(await page.evaluate(() => attachments.length), 0);
  assert.deepEqual(errors, []);
  console.log('Chat fixture passed: opt-in, marker, deduplication, authorization, navigation and 5–300 s WAV drafts.');
} finally {
  await browser.close();
}
