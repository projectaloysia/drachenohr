import assert from 'node:assert/strict';
import test from 'node:test';
import { bounds, snapshot, displayTime } from '../extension/timeline.js';
import { audioSource, pageId } from '../extension/bili-source.js';
import { sourceUrl, watchServer } from '../src/watch.js';

const video = 'https://www.bilibili.com/video/BV1qJUuzcEoi/';
test('timeline centres, clamps at either edge and supports clips shorter than the window', () => {
  assert.deepEqual(bounds(0, 65.48), { start: 0, end: 9000 });
  assert.deepEqual(bounds(33, 65.48), { start: 28500, end: 37500 });
  assert.deepEqual(bounds(65, 65.48), { start: 56480, end: 65480 });
  assert.deepEqual(bounds(10.125, 65, 3), { start: 8625, end: 11625 });
  assert.deepEqual(bounds(3, 4.125), { start: 0, end: 4125 });
  assert.equal(displayTime(65480), '01:05.480');
  for (const size of [0, 1.2, '3', 31]) assert.throws(() => bounds(0, 10, size));
  for (const time of [Infinity, NaN]) assert.throws(() => bounds(time, 10));
});
test('snapshots point at exact PCM samples, with an independent RIFF header', () => {
  const samples = new Float32Array(32000);
  samples[16000] = 0.5;
  samples[31999] = -1;
  const clip = Buffer.from(snapshot(samples, { start: 1000, end: 2000 }));
  samples.fill(0);
  assert.equal(clip.length, 32044);
  assert.equal(clip.readInt16LE(44), 16384);
  assert.equal(clip.readInt16LE(32042), -32768);
  assert.equal(clip.readUInt32LE(40), 32000);
  assert.throws(() => snapshot(samples, { start: 0, end: 2001 }));
  assert.throws(() => snapshot(samples, { start: 1, end: 0 }));
});
test('only HTTPS audio from allowed media hosts, never lookalikes or arbitrary ports', () => {
  const path = '/example/456-1-30280.m4s';
  assert.equal(audioSource('https://test.bilivideo.com' + path + '?a=b').cid, '456');
  assert.equal(audioSource('https://test.mountaintoys.cn:4483' + path).cid, '456');
  for (const url of [
    'http://test.bilivideo.com',
    'https://bilivideo.com.invalid',
    'https://fakebilivideo.com',
    'https://user:pw@test.bilivideo.com',
    'https://test.bilivideo.com:8888',
    'https://127.0.0.1'
  ])
    assert.equal(audioSource(url + path), null);
  assert.equal(audioSource('https://test.bilivideo.com/456-1-100022.m4s'), null);
});
test('page identity includes part and excludes tracking; CLI restricts URL to single BV video', () => {
  assert.equal(pageId(video + '?p=2&tracking=1'), 'BV1qJUuzcEoi:2');
  assert.equal(sourceUrl(video + '?p=2&tracking=1'), video + '?p=2');
  for (const url of [
    video + '?p=cmd',
    video + 'foo',
    'https://example.com/video/BV1qJUuzcEoi',
    'file:///tmp',
    'http://127.0.0.1/',
    '-o',
    'https://foo@www.bilibili.com/video/BV1qJUuzcEoi/'
  ])
    assert.throws(() => sourceUrl(url));
});
test('local player isolates each session, honours ranges and serves no files outside its allowlist', async (t) => {
  const server = watchServer(video, { video: Buffer.from('abcdef'), pcm: Buffer.alloc(32) });
  const url = await server.start();
  t.after(() => server.close());
  const get = (path, options) => fetch(new URL(path, url), options);
  for (const path of ['/', '../', 'package.json', '../player.mp4', 'hashes.json', 'samples.pcm?token=foo'])
    assert.equal((await get(path)).status, 404);
  assert.equal((await get('player.mp4', { method: 'POST' })).status, 404);
  const response = await get('player.mp4', { headers: { Range: 'bytes=2-4' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 2-4/6');
  assert.equal(await response.text(), 'cde');
  assert.equal((await get('player.mp4', { headers: { Range: 'bytes=9-' } })).status, 416);
  assert.equal((await get('timeline.js')).status, 200);
  assert.match(await (await get('')).text(), /BV1qJUuzcEoi/);
});
