// A local, synthetic conversation. Every request is intercepted before launch
// of the content script. No cookies, account, clipboard or real chat are used.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const marker = '[[DRACHENOHR:LISTEN]]';
const track = (await readFile(new URL('../fixtures/01.wav', import.meta.url))).toString('base64');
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
      calls.push(msg);
      if (window.denied) return { error: '已拒绝本次请求' };
      if (window.earlyDelivery) window.earlyResult = receive({ type: 'deliver', data: earlyDelivery });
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
    await page.getByRole('button', { name: '听 5 秒' }).click();
  };
  const count = () => page.evaluate(() => calls.length);
  const listen = page.getByRole('switch', { name: '本对话唤听' });
  const send = () => page.locator('[data-testid=send-button]').click();
  const receive = (msg, sender) => page.evaluate(([obj, from]) => window.receive(obj, from), [msg, sender]);
  const deliver = { type: 'deliver', data: track };
  const settle = () => page.waitForTimeout(550);
  const replyWith = (text, tag) => page.evaluate(([msg, node]) => { write('assistant', msg, node); }, [text, tag]);

  // Opt-in is per conversation. A preloaded marker and an unsolicited response
  // must not be treated as requests, nor should a marker in a user message.
  await open();
  assert.equal(await listen.getAttribute('aria-checked'), 'false');
  await page.getByRole('button', { name: '复制唤听指令' }).click();
  assert.ok(await page.evaluate(token => copied.includes(token), marker));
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
  await manual();
  assert.ok((await receive({ type: 'deliver', data: 'garbage' })).error);
  await page.evaluate(data => {
    document.querySelector('#upload-files').remove();
    document.querySelector('#prompt-textarea').onpaste = e => {
      e.preventDefault();
      window.pasted = e.clipboardData.files[0].size;
    };
    window.earlyDelivery = data;
  }, track);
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
  assert.deepEqual(errors, []);
  console.log('Chat fixture passed: opt-in, marker, deduplication, authorization boundary, navigation and WAV draft.');
} finally {
  await browser.close();
}
