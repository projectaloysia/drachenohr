// Chrome for Testing only. A fresh temporary profile sees just the bundled
// demo and a locally fulfilled chat fixture. No ChatGPT account/network.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { createDemo } from '../demo/server.js';

import { DEFAULT_SECONDS, DURATIONS, wavBytes } from '../extension/duration.js';

const seconds = Number(process.env.TEST_SECONDS || DEFAULT_SECONDS);
const ext = resolve(process.env.TEST_EXTENSION || 'extension');
const server = createDemo();
const demo = 'http://127.0.0.1:4318/';
const blank = 'https://chatgpt.com/';
const archive = 'https://chatgpt.com/c/archive';
const conversation = 'https://chatgpt.com/c/test';
const marker = '[[DRACHENOHR:LISTEN]]';
const composer = '#prompt-textarea, [data-composer-markdown]';
const userRows = '[data-message-author-role=user], [data-user-message-bubble]';
// An existing conversation on the newer ChatGPT renderer. Clone the archived
// turn for subsequent messages so every turn has distinct transcript ids.
const archiveHtml = `<main>
  <div data-turn-key="archived"><div data-talvt-turn-state="complete"><div data-turn-transcript="live">
    <div data-transcript-key="prior-user"><div>
      <h4 data-conversation-role="user">你说：</h4>
      <div data-accepted-prompt-id="prior"><div data-user-message-bubble="true" style="white-space:pre-wrap">Earlier question</div></div>
    </div></div>
    <div data-transcript-key="prior-reply" data-turn-response="answer">
      <div data-chatgpt-assistant-response data-final-response>
        <h4 data-conversation-role="assistant"></h4>
        <div data-response-body="prior-answer"><div data-markdown-text-style="assistant-message"><p>${marker}</p></div></div>
      </div>
    </div>
  </div></div></div>
  <form data-composer-placement="thread" data-thread-find-composer="true"><fieldset>
    <div data-composer-input><div data-composer-markdown contenteditable="true" role="textbox" aria-multiline="true" class="ProseMirror"></div></div>
    <button type="submit" aria-label="发送" style="width:32px;height:32px"></button>
    <input type="file" id="upload-files" hidden>
  </fieldset></form>
</main>`;

async function testGlobalListening(context, popup, source) {
  let nextRequest = Date.now() + 3100; // The worker rate-limits consecutive dialogs.
  const toggle = popup.locator('#globalListening');
  async function openChat(url) {
    const page = await context.newPage();
    await page.goto(url);
    await page.locator('#drachenohr-chat').waitFor();
    // Count both keys and clicks, even synthetic ones, to catch any automatic
    // submission. The fixture has no network form or real conversation.
    await page.locator(composer).evaluate(field => {
      const form = field.closest('form');
      function submit() {
        if (form) {
          const turn = document.querySelector('[data-turn-key]').cloneNode(true);
          turn.dataset.turnKey = crypto.randomUUID();
          turn.querySelector('[data-turn-response]').remove();
          turn.querySelector('[data-transcript-key]').dataset.transcriptKey = crypto.randomUUID();
          turn.querySelector('[data-accepted-prompt-id]').dataset.acceptedPromptId = crypto.randomUUID();
          turn.querySelector('[data-user-message-bubble]').textContent = field.innerText.trim();
          form.before(turn);
          field.replaceChildren();
          return;
        }
        const row = document.createElement('div');
        row.dataset.messageAuthorRole = 'user';
        row.style.whiteSpace = 'pre-wrap';
        row.textContent = field.innerText.trim();
        document.querySelector('main').append(row);
        field.replaceChildren();
      }
      if (form) {
        form.addEventListener('submit', e => {
          e.preventDefault();
          submit();
        });
      } else {
        const button = document.createElement('button');
        button.dataset.testid = 'send-button';
        button.textContent = 'Send';
        button.addEventListener('click', submit);
        field.after(button);
      }
      field.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        submit();
      });
    });
    return page;
  }
  const waitForSetting = (page, enabled) => page.waitForFunction(value =>
    document.querySelector('#drachenohr-chat')?.shadowRoot?.querySelector('[role=switch]')
      ?.getAttribute('aria-checked') === String(value), enabled);
  const stored = enabled => popup.waitForFunction(async value =>
    (await chrome.storage.local.get('globalListening')).globalListening === value, enabled);

  async function reply(page, token) {
    await page.evaluate(text => {
      const prior = document.querySelector('[data-turn-response]');
      if (prior) {
        const answer = prior.cloneNode(true);
        answer.dataset.transcriptKey = crypto.randomUUID();
        answer.querySelector('[data-response-body]').dataset.responseBody = crypto.randomUUID();
        answer.querySelector('p').textContent = text;
        [...document.querySelectorAll('[data-turn-transcript]')].at(-1).append(answer);
        return;
      }
      const row = document.createElement('div');
      row.dataset.messageAuthorRole = 'assistant';
      row.textContent = text;
      document.querySelector('main').append(row);
    }, token);
  }
  async function ask(page, token = marker) {
    await page.bringToFront();
    const input = page.locator(composer);
    const messages = page.locator(userRows);
    const count = await messages.count();
    const text = token === marker ? 'Can you hear this clip?' : 'Start recording this tab.';
    assert.equal(await input.innerText(), '');
    await input.click();
    await page.keyboard.type(text);
    await page.waitForFunction(([selector, token]) =>
      document.querySelector(selector).innerText.includes(token), [composer, marker]);
    const draft = await input.innerText();
    assert.ok(draft.includes(text), 'the original text must survive instruction insertion');
    assert.equal(draft.split(marker).length, 2);
    for (const command of ['START', 'STOP', 'EXTRACT', 'EXTRACT:2']) {
      assert.ok(draft.includes('[[DRACHENOHR:' + command + ']]'), 'missing instruction for ' + command);
    }
    assert.equal(await messages.count(), count);
    assert.equal(await page.locator('#upload-files').evaluate(el => el.files.length), 0);
    if (page.url() === archive) await page.getByRole('button', { name: '发送', exact: true }).click();
    else await input.press('Enter');
    assert.equal(await messages.count(), count + 1);
    assert.equal(await messages.last().innerText(), draft.trim());
    if (page.url() === blank) await page.evaluate(path => history.pushState({}, '', path),
      token === marker ? '/c/global-test' : '/c/recording');
    await waitForSetting(page, true);
    await source.bringToFront();
    // The archived LISTEN remains the newest assistant text for two debounce checks.
    if (page.url() === archive) await sleep(550);
    if (Date.now() < nextRequest) await sleep(nextRequest - Date.now());
    const confirmation = new URL('listen.html#', popup.url()).href;
    assert.ok(!context.pages().some(p => p.url().startsWith(confirmation)), 'historical commands must not open a dialog');
    const opened = context.waitForEvent('page');
    await reply(page, token);
    const dialog = await opened;
    nextRequest = Date.now() + 3100;
    await dialog.waitForLoadState();
    assert.ok(dialog.url().startsWith(confirmation));
    if (token !== marker) return dialog;
    await dialog.locator('#review').waitFor();
    assert.equal(await dialog.isChecked('#review'), false);
    await dialog.selectOption('#seconds', '5');
    assert.match(await dialog.locator('#choose').innerText(), /5 秒后加入草稿/);
    await dialog.click('#choose');
    return dialog;
  }

  async function testRecordingSession(confirmEach) {
    const page = await openChat(confirmEach ? archive : blank);
    await waitForSetting(page, true);
    const input = page.locator(composer);
    const files = page.locator('#upload-files');
    const messages = page.locator(userRows);
    const historyCount = await messages.count();
    const fileCount = () => files.evaluate(el => el.files.length);
    async function turn(text, command) {
      await page.bringToFront();
      await input.click();
      await page.keyboard.type(text);
      assert.equal(await input.innerText(), text);
      await input.press('Enter');
      assert.equal(await messages.last().innerText(), text);
      await reply(page, '[[DRACHENOHR:' + command + ']]');
    }

    const dialog = await ask(page, '[[DRACHENOHR:START]]');
    const meter = () => dialog.locator('#meter').evaluate(el => el.value);
    const skip = dialog.locator('#skip');
    async function extract(text, command) {
      await turn(text, command);
      if (confirmEach) {
        await skip.waitFor();
        assert.equal(await fileCount(), 0, 'an extraction needs its own approval');
        await dialog.click('#sessionExtract');
      }
      await page.waitForFunction(() => document.querySelector('#upload-files').files.length === 1);
      return files.evaluate(el => el.files[0].size);
    }
    await dialog.locator('#confirmEach').waitFor();
    // Keep the real clock for Web Audio, recorder timestamps and heartbeats.
    // A session must have no scheduled closing time before or after capture.
    const deadline = dialog.locator('#deadline');
    assert.equal(await deadline.innerText(), '关窗清空');
    assert.doesNotMatch(await dialog.locator('#time').innerText(), /15\s*分钟/);
    assert.equal(await dialog.isChecked('#confirmEach'), false);
    assert.match(await dialog.locator('#choose').innerText(), /按需提取/);
    if (confirmEach) await dialog.check('#confirmEach');
    await dialog.click('#choose');
    await dialog.waitForFunction(() => document.querySelector('#meter').value >= 3000);
    await dialog.locator('#sessionStop:enabled').waitFor();
    await dialog.locator('#sessionExtract:enabled').waitFor();
    assert.equal(await fileCount(), 0);
    if (process.env.PREVIEW && !confirmEach) await dialog.screenshot({ path: '.local/listen-session.png' });

    if (confirmEach) {
      await turn('Can you extract everything so far?', 'EXTRACT');
      await skip.waitFor();
      assert.equal(await fileCount(), 0);
      if (process.env.PREVIEW) await dialog.screenshot({ path: '.local/listen-confirm.png' });
      await skip.click();
      await skip.waitFor({ state: 'hidden' });
      assert.equal(await fileCount(), 0, 'declining must not deliver audio');
    }

    assert.equal(await extract('Extract the latest two seconds.', 'EXTRACT:2'), wavBytes(2));
    assert.equal(await messages.count(), historyCount + (confirmEach ? 3 : 2));
    const during = await meter();
    await dialog.waitForFunction(value => document.querySelector('#meter').value > value, during);
    await dialog.locator('#sessionStop:enabled').waitFor();
    await files.setInputFiles([]);

    await turn('Stop now.', 'STOP');
    await dialog.locator('#sessionStop:enabled').waitFor({ state: 'hidden' });
    assert.equal(await deadline.innerText(), '关窗清空');
    const stopped = await meter();
    assert.ok(Number.isInteger(stopped) && stopped > during);
    assert.equal(await fileCount(), 0, 'stopping alone must not deliver audio');
    assert.equal(await extract('Extract the entire recording.', 'EXTRACT'), 44 + stopped * 32);
    assert.equal(await meter(), stopped);
    assert.equal(await messages.count(), historyCount + (confirmEach ? 5 : 4), 'only explicit user gestures send messages');
    assert.equal(await input.innerText(), '');
    await Promise.all([dialog.waitForEvent('close'), dialog.click('#deny')]);
    await page.close();
    console.log('START, live two-second extraction, STOP and full draft extraction passed.', { confirmEach, stopped });
  }

  // One conversation predates the change. A brand new one must get the saved default.
  const first = await openChat(archive);
  await waitForSetting(first, false);
  await popup.bringToFront();
  await toggle.check();
  await stored(true);
  await waitForSetting(first, true);
  await popup.reload();
  await popup.locator('#globalListening:enabled:checked').waitFor();
  assert.equal(await popup.isChecked('#share'), false);
  if (process.env.PREVIEW) await popup.locator('body').screenshot({ path: '.local/popup-global.png' });

  const second = await openChat(blank);
  await waitForSetting(second, true);
  const auto = await ask(second);
  await auto.waitForFunction(() => document.querySelector('#heading').textContent.includes('请检查 ChatGPT 草稿'),
    null, { timeout: 25000 });
  assert.ok(await auto.isHidden('#approve'));
  assert.equal(await second.locator('#upload-files').evaluate(el => el.files[0]?.size), wavBytes(5));
  assert.equal(await second.locator('[data-message-author-role=user]').count(), 1);
  await auto.close();

  const cancel = await ask(first);
  await cancel.waitForFunction(() => document.querySelector('#meter').value > 200);
  await Promise.all([cancel.waitForEvent('close'), cancel.click('#deny')]);
  assert.equal(await first.locator('#upload-files').evaluate(el => el.files.length), 0);
  await first.bringToFront();
  const text = 'Another question';
  await first.locator(composer).click();
  await first.keyboard.type(text);
  assert.equal(await first.locator(composer).innerText(), text);
  console.log('Global mode added a five-second draft once and respected cancellation in an older chat.');
  await testRecordingSession(false);
  await testRecordingSession(true);
  assert.equal(await first.locator('#upload-files').evaluate(el => el.files.length), 0);
  assert.equal(await second.locator('#upload-files').evaluate(el => el.files[0]?.size), wavBytes(5));

  // Start a second popup view so the storage event path runs independently
  // of the control that saved the setting. Both chat tabs must follow it.
  const other = await context.newPage();
  await other.goto(popup.url());
  await other.locator('#globalListening:enabled:checked').waitFor();
  await other.uncheck('#globalListening');
  await stored(false);
  await popup.locator('#globalListening:enabled:not(:checked)').waitFor();
  await waitForSetting(first, false);
  await waitForSetting(second, false);
  await other.close();
  const third = await openChat(blank);
  await waitForSetting(third, false);
  await third.locator('#prompt-textarea').click();
  await third.keyboard.type(text);
  await third.keyboard.press('Enter');
  assert.equal(await third.locator('[data-message-author-role=user]').innerText(), text);
  for (const page of [first, second, third]) await page.close();
  console.log('Global listening survived reopening, synced across tabs and preserved typed text.');
}
const context = await chromium.launchPersistentContext('', {
  executablePath: process.env.CHROMIUM, headless: true, channel: 'chromium',
  ignoreDefaultArgs: ['--mute-audio'],
  args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--auto-select-tab-capture-source-by-title=Drachenohr Test Source']
});
context.setDefaultTimeout(12000);
context.on('weberror', e => console.error(e.error()));
try {
  server.listen(4318, '127.0.0.1');
  await once(server, 'listening');
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url === archive) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: archiveHtml });
    if (url === blank) {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body:
        '<main></main><div id="prompt-textarea" contenteditable="true"></div>' +
        '<input type="file" id="upload-files">' });
    }
    if (url === conversation) return route.fulfill({contentType:'text/html', body:
      '<main></main><form><div id="prompt-textarea" contenteditable="true">listen</div>' +
      '<input type="file" id="upload-files"></form>' });
    if (url.startsWith(demo) || url.startsWith('chrome-extension://')) return route.continue();
    return route.abort();
  });
  const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  assert.equal(id, 'dmmeobmmkhkmmjmjknooaomabkdlhjio');
  const source = await context.newPage();
  await source.goto(demo);
  await source.evaluate(() => {
    document.title = 'Drachenohr Test Source';
    document.querySelector('video').loop = true;
  });
  await source.evaluate(() => { document.querySelector('video').volume = 0.01; });
  await source.click('#scene-a');
  await source.evaluate(async () => {
    const ctx = new AudioContext();
    const tone = ctx.createOscillator();
    const volume = ctx.createGain();
    volume.gain.value = 0.012;
    tone.connect(volume).connect(ctx.destination);
    tone.start();
    await ctx.resume();
    window.tone = { ctx, tone, volume };
    document.querySelector('video').volume = 0.01;
  });
  const chat = await context.newPage();
  await chat.goto(conversation);
  const icon = chat.getByRole('button', { name:'龙之耳',exact:true });
  await icon.click();
  await chat.getByRole('switch').click();
  await chat.locator('#prompt-textarea').press('Enter');
  await source.bringToFront();
  const opened = context.waitForEvent('page');
  await chat.evaluate(() => {
    for (const [role, text] of [['user','请听一下'],['assistant','[[DRACHENOHR:LISTEN]]']]) {
      const row = document.createElement('div');
      row.dataset.messageAuthorRole = role;
      row.textContent = text;
      document.querySelector('main').append(row);
    }
  });
  const dialog = await opened;
  await dialog.waitForLoadState();
  assert.ok(dialog.url().startsWith('chrome-extension://' + id + '/listen.html#'));
  const describe = async () => console.log(await dialog.locator('body').innerText());
  const options = dialog.locator('#seconds');
  await options.waitFor();
  assert.equal(await options.inputValue(), '30');
  assert.deepEqual(await options.locator('option').evaluateAll(list => list.map(o => Number(o.value))), DURATIONS);
  if (seconds !== DEFAULT_SECONDS) await options.selectOption(String(seconds));
  await describe();
  if (process.env.PREVIEW) await dialog.screenshot({path:'.local/listen-before.png'});
  await dialog.locator('#choose').click();
  console.log('Source state', await source.evaluate(() => [tone.ctx.state,document.title,document.querySelector('video').paused]));
  try {
    await dialog.locator('#approve').waitFor({timeout:seconds * 1000 + 30000});
  } catch (err) {
    await describe();
    throw err;
  }
  assert.equal(await dialog.locator('#meter').evaluate(el => el.value), seconds * 1000);
  assert.ok(await dialog.locator('#seconds').isHidden());
  const before = await chat.locator('input').evaluate(el => el.files.length);
  assert.equal(before,0);
  if (process.env.PREVIEW) await dialog.screenshot({path:'.local/listen-ready.png'});
  await dialog.locator('#approve').click();
  await dialog.waitForFunction(() => document.querySelector('#heading').textContent.includes('草稿'));
  await describe();
  const info = await chat.locator('input').evaluate(async el => {
    const wav = await el.files[0].arrayBuffer();
    const pcm = new Int16Array(wav,44);
    let energy = 0, tail = 0;
    for (let first = 0; first < pcm.length; first += 800) {
      let x = 0, y = 0;
      for (let j = 0; j < 800; j++) {
        const phase = 2 * Math.PI * 440 * j / 16000;
        x += pcm[first+j] * Math.cos(phase);
        y += pcm[first+j] * Math.sin(phase);
      }
      const level = Math.hypot(x,y) / 800;
      energy = Math.max(energy, level);
      if (first >= pcm.length - 16000) tail = Math.max(tail, level);
    }
    return {length:wav.byteLength, tone440Hz: Math.round(energy), lastSecond440Hz: Math.round(tail)};
  });
  console.log('Real extension to synthetic chat', info);
  assert.equal(info.length, wavBytes(seconds));
  assert.ok(info.tone440Hz > 50 && info.lastSecond440Hz > 50);
  await dialog.close();
  await chat.bringToFront();
  await icon.click();
  const rejected = context.waitForEvent('page');
  await chat.getByRole('button', { name: '选择时长并听音', exact: true }).click();
  const deny = await rejected;
  await deny.locator('#seconds').waitFor();
  assert.equal(await deny.locator('#seconds').inputValue(), '30');
  await deny.selectOption('#seconds', '300');
  await deny.locator('#choose').click();
  await deny.waitForFunction(() => document.querySelector('#meter').value > 200);
  assert.ok(await deny.locator('#seconds').isDisabled());
  assert.ok(await deny.locator('#approve').isHidden());
  await Promise.all([deny.waitForEvent('close'), deny.locator('#deny').click()]);
  assert.equal(await chat.locator('input').evaluate(el => el.files.length),1);
  console.log('Manual request cancelled.');
  const popup = await context.newPage();
  await popup.goto('chrome-extension://' + id + '/popup.html');
  await popup.waitForFunction(() => !document.getElementById('start').disabled);
  await popup.locator('#globalListening:enabled').waitFor();
  assert.equal(await popup.isChecked('#globalListening'), false);
  assert.equal(await popup.isChecked('#share'), false);
  assert.equal(await popup.locator('#seconds').inputValue(), '30');
  await popup.selectOption('#seconds', '300');
  assert.equal(await popup.locator('#progress').getAttribute('max'), '300000');
  await popup.check('#share');
  if (process.platform === 'win32') {
    assert.equal(await popup.isVisible('#auto'), true);
    assert.equal(await popup.isChecked('#manual'), false);
    await popup.check('#manual');
  }
  assert.equal(await popup.isVisible('#key'), true);
  assert.ok((await popup.locator('body').boundingBox()).height <= 600);
  console.log('Companion requires opt-in, manual pairing available.');
  await popup.uncheck('#share');
  await testGlobalListening(context, popup, source);
} finally {
  await context.close();
  server.close();
}
