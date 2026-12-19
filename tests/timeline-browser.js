import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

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
  let allowVideo = false;
  let wrongEpisodeReads = 0;
  let reads = 0;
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
          body: '<video width="640" preload="auto" src="/demo.webm"></video><script>' +
            'for (const path of ["42-1-30280","42-1-30016","43-1-30280","43-1-30016"]) ' +
            'fetch("https://test.bilivideo.com/"+path+".m4s").then(r=>r.arrayBuffer())</script>'
        });
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range' };
      if (url === 'https://api.bilibili.com/x/web-interface/view?bvid=' + bv)
        return r.fulfill({
          headers: cors,
          json: { code: 0, data: { bvid: bv, pages: [{ page: 1, cid: 42, duration: 24 }] } }
        });
      if (url.includes('test.bilivideo.com/43-')) {
        wrongEpisodeReads++;
        return r.fulfill({ headers: cors, body: bytes });
      }
      if (url.endsWith('/42-1-30016.m4s')) {
        const range = /^bytes=(\d+)-(\d+)$/.exec(r.request().headers().range);
        if (!range) return r.fulfill({ headers: cors, body: video });
        reads++;
        if (!allowVideo) return r.fulfill({ headers: cors, status: 503 });
        const [start, end] = range.slice(1).map(Number);
        return r.fulfill({
          status: 206,
          headers: { ...cors, 'Content-Range': 'bytes ' + start + '-' + end + '/' + video.length },
          body: video.subarray(start, end + 1)
        });
      }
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
  const eye = page.locator('[data-drachenauge]');
  if (!live) {
    // A preloaded episode of identical length must not be selected. A
    // failed Range request must leave WAV intact and support an in-place retry.
    await eye.locator('[data-retry]').waitFor({ state: 'visible' });
    assert.equal(wrongEpisodeReads, 2);
    assert.equal(reads, 1);
    assert.equal(await eye.locator('[data-chunk]').count(), 0);
    allowVideo = true;
    await eye.locator('[data-retry]').click();
  }
  const ready = (i) => page.locator('[data-drachenauge][data-segment="' + i + '"][data-state=ready]')
    .waitFor({ state: 'attached' });
  await ready(1);
  const heldChunk = await eye.locator('textarea[data-chunk="1"]').elementHandle();
  const firstGeneration = await eye.getAttribute('data-generation');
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
  assert.equal(await eye.getAttribute('data-generation'), firstGeneration);
  assert.equal(await eye.getAttribute('data-segment'), '1');
  const all = process.env.TEST_EYE_ALL === '1';
  const frames = eye.locator('details[data-frames]');
  const images = frames.locator('img[data-frame-ms]');
  let heldFrame;
  for (const i of all ? Array.from({ length: n }, (_, j) => j + 1) : [1, n, 2]) {
    if (i > 1) await eye.locator('button[data-segment="' + i + '"]').click();
    await ready(i);
    const manifest = JSON.parse(await eye.locator('[data-manifest]').inputValue());
    const clip = manifest.segments[i - 1];
    assert.equal(manifest.schema, 'drachenauge/1');
    assert.equal(manifest.durationMs, total);
    assert.equal(manifest.segmentCount, n);
    assert.equal(clip.index, i);
    assert.equal(clip.startMs, Number(await panel.locator('li').nth(i - 1).getAttribute('data-start-ms')));
    assert.equal(clip.endMs, Number(await panel.locator('li').nth(i - 1).getAttribute('data-end-ms')));
    const chunks = [];
    for (let j = 1; j <= clip.chunkCount; j++) {
      const field = eye.locator('textarea[readonly][data-segment="' + i + '"][data-chunk="' + j + '"]');
      assert.equal(await field.getAttribute('data-generation'), clip.generation);
      const value = await field.inputValue();
      assert.equal(value.length, Math.min(190000, clip.base64Chars - (j - 1) * 190000));
      chunks.push(value);
    }
    const bytes = Buffer.from(chunks.join(''), 'base64');
    assert.equal(bytes.length, clip.bytes);
    assert.equal(bytes.readUInt32BE(), 0x1a45dfa3);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), clip.sha256);
    assert.equal(await eye.getAttribute('data-generation'), clip.generation);
    if (i === 1 || i === n) {
      if (!(await frames.evaluate((el) => el.open))) await frames.locator('summary').click();
      const checkFrames = async (count) => {
        await eye.locator('details[data-frames][data-state=ready]').waitFor({ state: 'attached' });
        assert.equal(await frames.getAttribute('data-clip-sha256'), clip.sha256);
        const shots = await images.evaluateAll((nodes) => nodes.map((img) => ({
          ...img.dataset, jpeg: img.src.startsWith('data:image/jpeg;base64,'), length: img.src.length,
          width: img.naturalWidth, height: img.naturalHeight
        })));
        assert.equal(shots.length, count);
        for (const [j, shot] of shots.entries()) {
          assert.ok(shot.jpeg && shot.length < 190000 && shot.width > 0 && shot.height > 0);
          assert.equal(shot.generation, clip.generation);
          assert.equal(+shot.segment, i);
          assert.equal(+shot.sourceMs, clip.startMs + Number(shot.frameMs));
          assert.ok(+shot.sourceMs < clip.endMs);
          assert.ok(Math.abs(+shot.frameMs - (count === 1 ? 1533 : j * 1000)) <= 68);
        }
        console.log('WebM decoded frames', i, count, shots.map((s) => +s.sourceMs));
      };
      await checkFrames(Math.ceil((clip.endMs - clip.startMs) / 1000));
      if (heldFrame) assert.equal(await heldFrame.getAttribute('src'), null);
      if (i === 1) {
        await frames.locator('[data-frame-seconds]').fill('1.533');
        await frames.locator('[data-frame-seek]').click();
        await checkFrames(1);
        heldFrame = await images.first().elementHandle();
      }
      if (all || i === n) {
        const held = await images.first().elementHandle();
        await frames.locator('summary').click();
        await images.first().waitFor({ state: 'detached' });
        assert.equal(await held.getAttribute('src'), null);
      }
    }
    if (all) execFileSync(process.env.DRACHENOHR_FFMPEG || 'ffmpeg',
      ['-v', 'error', '-xerror', '-i', 'pipe:0', '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'],
      { input: bytes, windowsHide: true });
    console.log('Verified WebM', i, clip.startMs, clip.endMs, clip.bytes, clip.chunkCount);
  }
  assert.equal(await heldChunk.evaluate((field) => field.value), '');
  const selected = await eye.locator('textarea[data-chunk="1"]').elementHandle();
  if (!live) {
    const heldWav = await panel.locator('textarea').first().elementHandle();
    const generation = await eye.getAttribute('data-generation');
    await sw.evaluate(() => chrome.storage.local.set({ videoOnly: true }));
    await panel.waitFor({ state: 'detached' });
    assert.equal(await heldWav.evaluate((field) => field.value), '');
    assert.equal(await eye.getAttribute('data-generation'), generation);
    await sw.evaluate(() => chrome.storage.local.set({ videoOnly: false }));
    await current.waitFor({ state: 'attached' });
    assert.equal(await eye.getAttribute('data-generation'), generation);
    assert.deepEqual(first, await read(rows.first()));
  }
  await sw.evaluate(() => chrome.storage.local.set({ videoClips: false }));
  await eye.waitFor({ state: 'detached' });
  assert.equal(await selected.evaluate((field) => field.value), '');
  assert.deepEqual(first, await read(rows.first()));
  await sw.evaluate(() => chrome.storage.local.set({ videoClips: true }));
  await ready(1);
  assert.notEqual(await eye.getAttribute('data-generation'), firstGeneration);
  assert.equal(context.pages().filter((p) => p.url().includes('listen.html')).length, 0);
  if (!live) {
    // Initial page request, automatic audio, re-enabling video after WAV-only.
    assert.equal(signal.length, 3);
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
    await eye.waitFor({ state: 'detached' });
    assert.equal(await held.getAttribute('src'), null);
    assert.equal(await heldText.evaluate((el) => el.value), '');
    await player.evaluate((el) => (el.currentTime = 0));
    await current.waitFor({ state: 'attached' });
    await toggle(false);
    await panel.waitFor({ state: 'detached' });
    await sw.evaluate(() => chrome.storage.local.set({ videoOnly: true }));
    await toggle(true);
    await ready(1);
    assert.equal(await panel.count(), 0);
    await page.evaluate(() => history.pushState({}, '', location.pathname + '?p=2'));
    await panel.locator('audio').first().waitFor({ state: 'detached' });
    await eye.waitFor({ state: 'detached' });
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
