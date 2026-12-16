// Chrome for Testing only. A fresh temporary profile sees just the bundled
// demo and a locally fulfilled chat fixture. No ChatGPT account/network.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createDemo } from '../demo/server.js';

const ext = resolve(process.env.TEST_EXTENSION || 'extension');
const server = createDemo();
const demo = 'http://127.0.0.1:4318/';
const conversation = 'https://chatgpt.com/c/test';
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
  await describe();
  if (process.env.PREVIEW) await dialog.screenshot({path:'.local/listen-before.png'});
  await dialog.locator('#choose').click();
  console.log('Source state', await source.evaluate(() => [tone.ctx.state,document.title,document.querySelector('video').paused]));
  try {
    await dialog.locator('#approve').waitFor({timeout:20000});
  } catch (err) {
    await describe();
    throw err;
  }
  const before = await chat.locator('input').evaluate(el => el.files.length);
  assert.equal(before,0);
  if (process.env.PREVIEW) await dialog.screenshot({path:'.local/listen-ready.png'});
  await dialog.locator('#approve').click();
  await dialog.waitForFunction(() => document.querySelector('#heading').textContent.includes('草稿'));
  await describe();
  const info = await chat.locator('input').evaluate(async el => {
    const wav = await el.files[0].arrayBuffer();
    const pcm = new Int16Array(wav,44);
    let energy = 0;
    for (let first = 0; first < pcm.length; first += 800) {
      let x = 0, y = 0;
      for (let j = 0; j < 800; j++) {
        const phase = 2 * Math.PI * 440 * j / 16000;
        x += pcm[first+j] * Math.cos(phase);
        y += pcm[first+j] * Math.sin(phase);
      }
      energy = Math.max(energy, Math.hypot(x,y) / 800);
    }
    return {length:wav.byteLength, tone440Hz: Math.round(energy)};
  });
  console.log('Real extension to synthetic chat', info);
  assert.equal(info.length,160044);
  assert.ok(info.tone440Hz > 50);
  await dialog.close();
  await chat.bringToFront();
  await icon.click();
  const rejected = context.waitForEvent('page');
  await chat.locator('button.listen').click();
  const deny = await rejected;
  await deny.locator('#deny').click();
  assert.equal(await chat.locator('input').evaluate(el => el.files.length),1);
  console.log('Manual request cancelled.');
  const popup = await context.newPage();
  await popup.goto('chrome-extension://' + id + '/popup.html');
  await popup.waitForFunction(() => !document.getElementById('start').disabled);
  assert.equal(await popup.isChecked('#share'), false);
  await popup.check('#share');
  if (process.platform === 'win32') {
    assert.equal(await popup.isVisible('#auto'), true);
    assert.equal(await popup.isChecked('#manual'), false);
    await popup.check('#manual');
  }
  assert.equal(await popup.isVisible('#key'), true);
  console.log('Companion requires opt-in, manual pairing available.');
} finally {
  await context.close();
  server.close();
}
