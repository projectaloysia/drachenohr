import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const ext = resolve(process.env.TEST_EXTENSION || 'extension');
const live = process.env.TEST_BILI_LIVE === '1';
const bv = (live && process.env.TEST_BILI_ID) || 'BV1qJUuzcEoi';
assert.match(bv, /^BV[A-Za-z0-9]{10}$/);
const target = 'https://www.bilibili.com/video/' + bv + '/';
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
  // Fresh install: never touch the switch or open the popup.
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
  const current = panel.locator('li[aria-current="time"] audio');
  try {
    await current.waitFor({ state: 'attached' });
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
  assert.ok(length > 0 && length <= 1200);
  if (!live) assert.ok(Math.abs(length - 24) < 0.03);
  else if (bv === 'BV1qJUuzcEoi') assert.ok(Math.abs(length - 65.48) < 0.1 || length === 66);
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
  assert.equal(await panel.locator('button,select,input').count(), 0);
  assert.equal(await panel.locator('details[open]').count(), 0);
  assert.equal(await panel.evaluate((el) => getComputedStyle(el).position), 'static');
  await current.waitFor({ state: 'visible' });
  const rows = panel.locator('li audio');
  const read = async (node) => {
    assert.match(await node.getAttribute('src'), /^blob:/);
    const field = node.locator('..').locator('textarea');
    assert.equal(await field.evaluate((el) => el.readOnly), true);
    return Buffer.from(await field.inputValue(), 'base64');
  };
  const n = await rows.count();
  if (!live) assert.equal(n, 3);
  else if (bv === 'BV1qJUuzcEoi') assert.equal(n, 7);
  else if (bv === 'BV11EUKzNEyX') assert.equal(n, 24);
  const pcm = [];
  const first = await read(rows.first());
  const timeline = await panel.locator('li span').allTextContents();
  console.log('Ready without clicks', timeline);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const wav = await read(rows.nth(i));
    const field = panel.locator('li textarea').nth(i);
    const [index, begin, end] = await field.evaluate((el) =>
      [el.dataset.segment, el.dataset.startMs, el.dataset.endMs].map(Number)
    );
    assert.equal(index, i + 1);
    assert.equal(begin, total);
    assert.equal((end - begin) * 32, wav.length - 44);
    const row = panel.locator('li').nth(i);
    assert.equal(await row.getAttribute('data-start-ms'), String(begin));
    assert.equal(await row.getAttribute('data-end-ms'), String(end));
    assert.equal(wav.readUInt32LE(24), 16000);
    assert.equal(wav.readUInt32LE(40), wav.length - 44);
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.ok(wav.subarray(44).some((x) => x !== 0));
    pcm.push(wav.subarray(44));
    total += (wav.length - 44) / 32;
  }
  assert.ok(Math.abs(total / 1000 - length) < 1);
  if (process.env.TEST_REFERENCE_PCM && live) {
    const original = await readFile(process.env.TEST_REFERENCE_PCM);
    const out = Buffer.concat(pcm);
    assert.ok(Math.abs(out.length - original.length) < 3200, 'duration mismatch');
    // Find the best time offset of each block against a separate decode.
    // Sample a short log-energy envelope every 5ms, across up to +/-200ms.
    const envelope = (buffer) => {
      const a = [];
      for (let p = 0; p + 160 <= buffer.length; p += 160) {
        let e = 0;
        for (let j = 0; j < 160; j += 2) e += buffer.readInt16LE(p + j) ** 2;
        a.push(Math.log1p(e));
      }
      return a;
    };
    const orig = envelope(original),
      actual = envelope(out);
    const matches = pcm.map((block, i) => {
      const start = i * 1800 + 40;
      const end = Math.min(actual.length, orig.length, i * 1800 + block.length / 160) - 40;
      const a = actual.slice(start, end);
      let best = -Infinity,
        lag = 0;
      for (let d = -40; d <= 40; d++) {
        const r = correlate(a, orig.slice(start + d, end + d));
        if (r > best) {
          best = r;
          lag = d * 5;
        }
      }
      return { clip: i + 1, lagMs: lag, coefficient: Number(best.toFixed(5)) };
    });
    console.log('Aligned audio checks', JSON.stringify(matches));
    assert.ok(matches.every((m) => m.coefficient > 0.65 && Math.abs(m.lagMs) <= 60));
  }
  // Avoid seeking into the site's rounded-up end time, which fires ended.
  for (const pos of [0, length / 2, length - 4]) {
    await player.evaluate((el, time) => {
      el.currentTime = time;
    }, pos);
    await page.waitForFunction(() => !document.querySelector('video').seeking);
    const expected = Math.min(n - 1, Math.floor(pos / 9));
    await panel
      .locator('li:nth-child(' + (expected + 1) + ')[aria-current="time"]')
      .waitFor({ state: 'attached' });
    const centered = await current.evaluate((audio) => {
      const row = audio.closest('li').getBoundingClientRect();
      const rail = audio.closest('ol').getBoundingClientRect();
      return row.top >= rail.top - 1 && row.top < rail.bottom;
    });
    assert.ok(centered, 'the current clip must be readable without expanding or scrolling a panel');
    const wav = await read(current);
    assert.deepEqual(wav, await read(rows.nth(expected)));
    if (reference) {
      const offset = expected * 9 * 32000;
      const r = correlate(fingerprint(wav, 0), fingerprint(reference, offset));
      console.log('100 ms energy correlation with local reference', r);
      assert.ok(r > 0.65);
    }
    hashes.push(createHash('sha256').update(wav).digest('hex'));
  }
  assert.equal(new Set(hashes).size, 3);
  assert.deepEqual(first, await read(rows.first()));
  assert.equal(context.pages().filter((p) => p.url().includes('listen.html')).length, 0);
  if (!live) {
    assert.equal(signal.length, 2);
    // The plain file view must be independently readable in small blocks.
    // Check exact round trip against the built-in audio preview.
    const row = panel.locator('li').first();
    await row.locator('summary').click();
    const exportField = row.locator('textarea');
    await exportField.waitFor({ state: 'visible' });
    const heldText = await exportField.elementHandle();
    const result = await row.evaluate(async (node) => {
      const source = node.querySelector('textarea').value;
      const blob = await (await fetch(node.querySelector('audio').src)).arrayBuffer();
      const samples = new Uint8Array(blob);
      const step = 8192;
      let j = 0;
      for (let i = 0; i < source.length; i += step) {
        const chunk = atob(source.slice(i, i + step));
        for (let k = 0; k < chunk.length; k++) if (chunk.charCodeAt(k) !== samples[j++]) return false;
      }
      return j === samples.length;
    });
    assert.ok(result);
    await row.locator('summary').click();
    const held = await rows.first().elementHandle();
    await player.evaluate(async (el) => {
      el.muted = true;
      el.currentTime = el.duration - 0.1;
      await el.play();
    });
    await panel.waitFor({ state: 'detached' });
    assert.equal(await held.getAttribute('src'), null);
    assert.equal(await heldText.evaluate((el) => el.value), '');
    await player.evaluate((el) => (el.currentTime = 0));
    await current.waitFor({ state: 'attached' });
    await toggle(false);
    await panel.waitFor({ state: 'detached' });
    await toggle(true);
    await current.waitFor({ state: 'attached' });
    await page.evaluate(() => history.pushState({}, '', location.pathname + '?p=2'));
    await panel.locator('audio').first().waitFor({ state: 'detached' });
  }
  await toggle(false);
  await panel.waitFor({ state: 'detached' });
  console.log(
    'Static audio, navigation and cleanup verified',
    live ? 'on a live Bilibili video' : 'on a synthetic page'
  );
} finally {
  await context.close();
}
