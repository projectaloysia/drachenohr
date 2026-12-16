import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { WebSocket } from 'ws';
import { address, nonce } from '../extension/protocol.js';
import { origin } from '../src/bridge.js';
import { createDemo } from '../demo/server.js';
import { connect } from './client.js';
import { simulateTab } from './chrome-harness.js';

const demo = 'http://127.0.0.1:4318/';
const waitFor = async (fn, description) => {
  for (let n = 0; n < 80; n++) {
    const value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('Timed out: ' + description);
};

// Frequency energy in 50 ms windows. Both clips must contain a real tone,
// and the tone of the other scene must be absent.
function energy(pcm, hz) {
  let peak = 0;
  for (let i = 0; i < pcm.length; i += 800) {
    let x = 0, y = 0;
    for (let j = 0; j < 800; j++) {
      const a = 2 * Math.PI * hz * j / 16000;
      x += pcm[i + j] * Math.cos(a);
      y += pcm[i + j] * Math.sin(a);
    }
    peak = Math.max(peak, Math.hypot(x, y) / 800);
  }
  return Math.round(peak);
}

function checkAudio({ content }, expected, other) {
  const metadata = JSON.parse(content[0].text);
  const wav = Buffer.from(content[1].data, 'base64');
  assert.equal(content[1].mimeType, 'audio/wav');
  assert.equal(wav.length, 160044);
  const samples = new Int16Array(wav.buffer, wav.byteOffset + 44, 80000);
  const signal = energy(samples, expected);
  const noise = energy(samples, other);
  console.log({ metadata, expected, signal, noise });
  assert.ok(signal > 150 && signal > 8 * noise);
  assert.equal(metadata.endMs - metadata.startMs, 5000);
  assert.ok(metadata.mediaEnd > metadata.mediaStart);
  return metadata;
}

async function exercise(page, client, key) {
  page.setDefaultTimeout(5000);
  page.on('pageerror', console.error);
  const read = () => client.callTool({ name: 'hear_latest', arguments: {} });
  // Model the extension's WebSocket origin in the test process only.
  await page.routeWebSocket('ws://' + address + '/', async route => {
    const socket = new WebSocket('ws://127.0.0.1:' + process.env.DRACHENOHR_PORT, { origin });
    const opened = once(socket, 'open');
    route.onMessage(async msg => {
      await opened;
      if (socket.readyState === WebSocket.OPEN) socket.send(msg);
    });
    socket.on('message', data => route.send(data.toString()));
    socket.on('close', () => route.close());
    route.onClose(() => socket.close());
  });
  await page.goto(demo);
  await page.click('#scene-a');
  await page.evaluate(simulateTab);
  await page.evaluate(async () => {
    await import('/worker.js');
    await import('/offscreen.js');
  });
  const send = (type, data) => page.evaluate(message => chrome.runtime.sendMessage(message),
    { target: 'worker', type, ...data });
  const state = () => send('status');
  // Exercise the real popup controls in a second page with a simulated runtime.
  const popup = await page.context().newPage();
  popup.setDefaultTimeout(5000);
  await popup.route(/\/(popup\.(js|html|css)|icon\.svg)$/, route =>
    route.fulfill({ path: 'extension/' + new URL(route.request().url()).pathname.slice(1) }));
  await popup.exposeFunction('requestCapture', message => send(message.type, message));
  await popup.addInitScript(() => {
    window.chrome.runtime = { sendMessage: window.requestCapture };
    window.chrome.tabs = { query: async () => [{ id: 1, title: 'Drachenohr' }] };
  });
  await popup.goto(demo + 'popup.html');
  assert.equal(await popup.isVisible('#start'), false);
  assert.equal(await popup.locator('select').count(), 0);
  await popup.locator('#desktop summary').click();
  assert.equal(await popup.isChecked('#share'), false);
  await popup.click('#start');
  await popup.waitForSelector('#stop');
  assert.equal((await state()).connection, 'off');
  assert.equal((await state()).seconds, 30);
  assert.equal(await popup.locator('#progress').getAttribute('max'), '30000');
  assert.equal(await popup.isDisabled('#preview'), true);
  assert.equal((await read()).isError, true);
  await popup.click('#stop');
  await popup.waitForSelector('#start');
  assert.equal((await state()).active, false);

  assert.match((await send('start', { tabId: 1, seconds: 301 })).error, /时长/);
  // Use a short backend buffer for the 24-second demo without a duration control in the UI.
  await popup.evaluate(() => {
    const send = chrome.runtime.sendMessage;
    chrome.runtime.sendMessage = m => send(m.type === 'start' ? {...m, seconds:5} : m);
  });
  await popup.check('#share');
  await popup.fill('#key', key);
  await popup.click('#start');
  await waitFor(async () => (await state()).connection === 'connected', 'local pairing');
  assert.match((await send('start', { tabId: 1, share: false })).error, /先停止/);
  assert.equal((await read()).isError, true);
  await page.click('#scene-a');
  const full = () => waitFor(async () => (await state()).bufferedMs === 5000, 'five seconds of sound');
  await full();
  await page.click('#play');
  await waitFor(async () => (await state()).paused, 'pause');
  const first = await read();
  const a = checkAudio(first, 220, 1046.5);
  assert.ok(a.mediaEnd < 12);
  await sleep(300);
  assert.deepEqual(await read(), first);
  await page.click('#scene-b');
  await waitFor(async () => (await state()).mediaTime >= 12, 'new clock');
  assert.equal((await read()).isError, true);
  await full();
  const b = checkAudio(await read(), 1046.5, 220);
  assert.ok(b.mediaStart >= 11.95 && b.segment > a.segment);
  await page.selectOption('#speed', '1.5');
  await waitFor(async () => (await state()).bufferedMs < 1000, 'rate change');
  assert.equal((await read()).isError, true);
  await popup.click('#stop');
  await popup.waitForSelector('#start');
  assert.equal((await read()).isError, true);
  assert.equal(await popup.isChecked('#share'), false);
  await popup.check('#share');
  assert.equal(await popup.isVisible('#key'), false);
  await popup.click('#start');
  await waitFor(async () => (await state()).connection === 'connected', 'reconnect');
  await page.evaluate(() => window.closeTab());
  await waitFor(async () => !(await state()).active, 'close tab');
  assert.equal((await read()).isError, true);
  await send('start', { tabId: 1, share: true, key: nonce() });
  await waitFor(async () => (await state()).connection === 'error', 'wrong key rejected');
  assert.equal((await read()).isError, true);
  await send('stop');
  assert.equal((await send('forget')).paired, false);
  console.log('Passed with simulated Chrome extension APIs and real video, Web Audio, WebSocket and MCP.');
}

const home = await mkdtemp(join(tmpdir(), 'drachenohr-'));
const server = createDemo(['audio', 'offscreen', 'protocol', 'buffer', 'worker', 'companion', 'duration']
  .map(name => ['/' + name + '.js', 'extension/' + name + '.js']));
let browser, client;
try {
  server.listen(4318, '127.0.0.1');
  await once(server, 'listening');
  process.env.HOME = process.env.USERPROFILE = home;
  process.env.DRACHENOHR_PORT ||= '24317';
  const key = execFileSync(process.execPath, ['src/pair.js'], { encoding: 'utf8' }).trim().split('\n').at(-1);
  client = await connect();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  const context = await browser.newContext();
  await exercise(await context.newPage(), client, key);
} finally {
  await browser?.close();
  await client?.close();
  server.close();
  await rm(home, { recursive: true, force: true });
}
