import assert from 'node:assert/strict';
import test from 'node:test';
import { partition, snapshot, displayTime } from '../extension/timeline.js';
import { audioSource, videoSource, pageId } from '../extension/bili-source.js';
import { sourceUrl, watchServer } from '../src/watch.js';

const video = 'https://www.bilibili.com/video/BV1qJUuzcEoi/';
test('static WAVs cover the track exactly once and avoid tiny tails', () => {
  for (const ms of [1, 9000, 9001, 11999, 12000, 24008, 65480, 1200000]) {
    const clips = partition(ms);
    assert.equal(clips[0].start, 0);
    assert.equal(clips.at(-1).end, ms);
    for (let i = 0; i < clips.length; i++) {
      assert.ok(clips[i].end > clips[i].start);
      assert.ok(clips[i].end - clips[i].start < 12000);
      if (i) assert.equal(clips[i - 1].end, clips[i].start);
      if (ms >= 3000) assert.ok(clips[i].end - clips[i].start >= 3000);
    }
  }
  assert.deepEqual(partition(65480).at(-1), { start: 54000, end: 65480 });
  assert.equal(displayTime(65480), '01:05.480');
  for (const invalid of [0, -1, 1.5, NaN, Infinity]) assert.throws(() => partition(invalid));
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
  assert.equal(videoSource('https://test.bilivideo.com/456-1-30016.m4s?x=1').cid, '456');
  assert.equal(videoSource('https://test.bilivideo.com/456-1-30216.m4s'), null);
  assert.equal(videoSource('https://bilivideo.com.invalid/456-1-30016.m4s'), null);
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
  for (const file of ['timeline.js', 'eye.js', 'frames.js', 'encode.js'])
    assert.equal((await get(file)).status, 200);
  const html = await (await get('')).text();
  assert.match(html, /BV1qJUuzcEoi/);
  assert.match(html, /data-drachenauge/);
  assert.match(html, /src="player\.mp4"/);
  assert.doesNotMatch(html, /SOURCE_|scenes\.webm/);
});
