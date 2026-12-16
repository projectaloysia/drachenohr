import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const ext = resolve(process.env.TEST_EXTENSION || 'extension');
const live = process.env.TEST_BILI_LIVE === '1';
const target = 'https://www.bilibili.com/video/BV1qJUuzcEoi/';
const context = await chromium.launchPersistentContext('', {
  executablePath: process.env.CHROMIUM,
  headless: true,
  channel: 'chromium',
  args: [
    '--disable-extensions-except=' + ext,
    '--load-extension=' + ext,
    ...(live ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND']),
    ...(live && process.env.TEST_BILI_DIRECT === '1' ? ['--no-proxy-server'] : [])
  ]
});
try {
  const signal = [];
  const sw = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const toggle = (enabled) =>
    sw.evaluate((value) => chrome.storage.local.set({ globalListening: value }), enabled);
  const page = await context.newPage();
  page.setDefaultTimeout(live ? 45000 : 9000);
  page.on('pageerror', (e) => {
    if (!live) console.log('error', e.message.slice(0, 100));
  });
  if (!live) {
    const video = await readFile('demo/scenes.webm');
    const audio = await readFile('fixtures/01.wav');
    // Synthetic 24 s track with different samples in successive windows.
    const bytes = Buffer.alloc(44 + 24000 * 32);
    audio.copy(bytes, 0, 0, 44);
    bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.writeUInt32LE(bytes.length - 44, 40);
    for (let i = 0; i < 24000 * 16; i++)
      bytes.writeInt16LE(Math.floor(Math.sin(i / 9) * (500 + Math.floor(i / 20))), 44 + 2 * i);
    await context.route('**/*', (r) => {
      const url = r.request().url();
      if (url.startsWith('chrome-extension://')) return r.continue();
      if (url === target)
        return r.fulfill({
          contentType: 'text/html',
          body: '<video width="640" preload="auto" src="/demo.webm"></video><script>fetch("https://test.bilivideo.com/42-1-30280.m4s").then(r=>r.arrayBuffer())</script>'
        });
      if (url.endsWith('/demo.webm')) {
        const start = Number(
          r
            .request()
            .headers()
            .range?.match(/bytes=(\d+)/)?.[1] || 0
        );
        return r.fulfill({
          status: 206,
          contentType: 'video/webm',
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Range': 'bytes ' + start + '-' + (video.length - 1) + '/' + video.length
          },
          body: video.subarray(start)
        });
      }
      if (url.includes('test.bilivideo.com/')) {
        signal.push(r.request().headers());
        return r.fulfill({
          contentType: 'audio/wav',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: bytes
        });
      }
      return r.abort();
    });
  }
  if (live) await toggle(true);
  await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (live) {
    console.log('Loaded test video', await page.title());
    const el = page.locator('video:visible').first();
    // A cold profile can hit an incomplete first page load on the live site.
    try {
      await el.waitFor({ timeout: 20000 });
    } catch {
      console.log('No player rendered. Reloading the public page once.');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await el.waitFor({ timeout: 25000 });
    }
    await el
      .evaluate((v) => {
        v.muted = true;
        return v.play();
      })
      .catch(() => {});
  }
  const panel = page.locator('[data-drachenohr-track]');
  if (!live) {
    await page.waitForFunction(() => document.querySelector('video').duration > 0);
    assert.equal(await panel.count(), 0);
    await toggle(true);
  }
  try {
    await panel.locator('button.track-primary:enabled').waitFor();
  } catch {
    if (live)
      console.log(
        'Renderer',
        await page.evaluate(() =>
          [...document.querySelectorAll('video')].map((v) => [
            v.currentTime,
            v.duration,
            v.readyState,
            v.videoWidth
          ])
        )
      );
    console.error(
      'Audio panel status:',
      (await panel.allTextContents()).map((t) => t.slice(0, 85))
    );
    throw Error('Independent audio unavailable');
  }
  const player = page.locator('video').filter({ visible: true }).first();
  await player.evaluate((el) => el.pause());
  const length = await player.evaluate((el) => el.duration);
  console.log('Duration', length);
  // Bilibili sometimes rounds the MSE duration up to a whole second.
  assert.ok(live ? Math.abs(length - 65.48) < 0.1 || length === 66 : Math.abs(length - 24) < 0.03);
  const hashes = [];
  // Optional local reference rendered from the same source with another
  // decoder. Compare short-time energy rather than codec-dependent hashes.
  const reference =
    live && process.env.TEST_REFERENCE_WAV ? await readFile(process.env.TEST_REFERENCE_WAV) : null;
  function fingerprint(bytes, offset) {
    return Array.from({ length: 90 }, (_, i) => {
      let e = 0;
      for (let j = 0; j < 1600; j++) e += bytes.readInt16LE(44 + offset + 3200 * i + 2 * j) ** 2;
      return Math.log1p(e);
    });
  }
  function correlate(a, b) {
    const center = (x) => {
      const m = x.reduce((v, t) => v + t) / x.length;
      return x.map((t) => t - m);
    };
    const dot = (x, y) => x.reduce((sum, v, i) => sum + v * y[i], 0);
    const x = center(a),
      y = center(b);
    return dot(x, y) / Math.sqrt(dot(x, x) * dot(y, y));
  }
  const field = panel.locator('textarea');
  const take = panel.locator('.track-primary');
  let previous;
  for (const pos of [0, length / 2, length - 0.25]) {
    await player.evaluate((el, time) => {
      el.currentTime = time;
    }, pos);
    await page.waitForFunction(() => !document.querySelector('video').seeking);
    if (previous) assert.equal(await field.inputValue(), previous);
    await take.click();
    previous = await field.inputValue();
    const wav = Buffer.from(previous, 'base64');
    assert.equal(wav.length, 288044);
    assert.equal(wav.readUInt32LE(24), 16000);
    assert.equal(wav.readUInt32LE(40), 288000);
    assert.ok(wav.subarray(44).some((x) => x !== 0));
    if (reference) {
      const stamp = (await panel.locator('.track-time').last().innerText()).match(/(\d+):(\d+\.\d+)/);
      const startMs = Math.round((Number(stamp[1]) * 60 + Number(stamp[2])) * 1000);
      const offset = Math.min(startMs * 32, reference.length - wav.length);
      const r = correlate(fingerprint(wav, 0), fingerprint(reference, offset));
      console.log('100 ms energy correlation with local reference', r);
      assert.ok(r > 0.65, 'original track should match within a codec frame');
    }
    hashes.push(createHash('sha256').update(wav).digest('hex'));
    console.log(await panel.locator('.track-time').last().innerText(), hashes.at(-1));
  }
  assert.equal(new Set(hashes).size, 3);
  await panel.locator('select').selectOption('3');
  await take.click();
  assert.equal(Buffer.from(await field.inputValue(), 'base64').length, 96044);
  await panel.getByText('收起并清除片段').click();
  assert.equal(await field.inputValue(), '');
  if (!live) {
    assert.equal(signal.length, 2);
    await page.evaluate(() => history.pushState({}, '', location.pathname + '?p=2'));
    await page.waitForFunction(() => !document.querySelector('.track-primary'));
  }
  await toggle(false);
  await panel.waitFor({ state: 'detached' });
  console.log(
    'Slicing, seek, freeze, cleanup verified',
    live ? 'on a live Bilibili video' : 'on a synthetic page'
  );
} finally {
  await context.close();
}
