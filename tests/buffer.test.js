import assert from 'node:assert/strict';
import test from 'node:test';
import { ClipBuffer } from '../extension/buffer.js';

const samples = (ms, value = 0) => new Float32Array(ms * 16).fill(value);
const pcm = wav => Buffer.from(wav.buffer, 44);

test('exports exactly the last five seconds as a mono 16 kHz PCM16 WAV', () => {
  const buffer = new ClipBuffer();
  buffer.push(samples(2_000, 1), 2_000);
  buffer.push(samples(2_999, -1), 4_999);
  assert.equal(buffer.bufferedMs, 4_999);
  assert.equal(buffer.latest(), null);
  buffer.push(samples(1_001, 0.5), 6_000);
  assert.equal(buffer.bufferedMs, 5_000);
  const { wav, range } = buffer.latest();
  assert.deepEqual(range, {
    startMs: 1_000, endMs: 6_000, durationMs: 5_000, segment: 1,
    mediaStart: null, mediaEnd: null, rate: null
  });
  const header = Buffer.from(wav.buffer, 0, 44);
  assert.equal(header.toString('ascii', 0, 4), 'RIFF');
  assert.equal(header.readUInt32LE(4), 160036);
  assert.equal(header.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(header.readUInt16LE(20), 1);
  assert.equal(header.readUInt16LE(22), 1);
  assert.equal(header.readUInt32LE(24), 16000);
  assert.equal(header.readUInt16LE(34), 16);
  assert.equal(header.toString('ascii', 36, 40), 'data');
  assert.equal(header.readUInt32LE(40), 160000);
  const data = pcm(wav);
  assert.equal(data.length, 160000);
  assert.equal(data.readInt16LE(0), 32767);
  assert.equal(data.readInt16LE(31998), 32767);
  assert.equal(data.readInt16LE(32000), -32768);
  assert.equal(data.readInt16LE(3999 * 32), 16384);
  assert.equal(data.readInt16LE(159998), 16384);
  buffer.clear();
  assert.equal(buffer.latest(), null);
  assert.equal(buffer.bufferedMs, 0);
});

test('seeking invalidates the old clip and trims delayed blocks straddling seeked', () => {
  const buffer = new ClipBuffer();
  buffer.clock({ atMs: 0, mediaTime: 10 });
  buffer.push(samples(5_000, -1), 5_000);
  const before = buffer.latest();
  buffer.clock({ atMs: 5_000, mediaTime: 50, seeking: true, reset: true });
  assert.equal(buffer.latest(), null);
  buffer.push(samples(250, -1), 5_250);
  buffer.clock({ atMs: 5_500, mediaTime: 50 });
  buffer.clock({ atMs: 5_100, mediaTime: 15 }); // late clock message
  buffer.push(samples(100, -1), 5_480);
  const crossing = samples(100, -1);
  crossing.fill(1, 50 * 16);
  buffer.push(crossing, 5_550);
  assert.equal(buffer.bufferedMs, 50);
  buffer.push(samples(4_949, 1), 10_499);
  assert.equal(buffer.latest(), null);
  buffer.clock({ atMs: 10_500, mediaTime: 55 });
  buffer.push(samples(1, 1), 10_500);
  const after = buffer.latest();
  assert.equal(after.range.segment, before.range.segment + 1);
  assert.equal(after.range.mediaStart, 50);
  assert.equal(after.range.mediaEnd, 55);
  assert.equal(pcm(after.wav).equals(Buffer.alloc(160000, Buffer.from([255, 127]))), true);
});

test('a pause holds the last clip and resume starts a fresh one at the new speed', () => {
  const buffer = new ClipBuffer();
  buffer.clock({ atMs: 0, mediaTime: 10 });
  buffer.push(samples(5_000), 5_000);
  buffer.clock({ atMs: 5_000, mediaTime: 15, paused: true });
  const paused = buffer.latest();
  buffer.push(samples(1_000, 1), 6_000);
  buffer.clock({ atMs: 10_000, mediaTime: 15, paused: true });
  assert.deepEqual(buffer.latest(), paused);
  buffer.clock({ atMs: 12_000, mediaTime: 15, rate: 2 });
  assert.equal(buffer.latest(), null);
  buffer.push(samples(5_000), 17_000);
  buffer.clock({ atMs: 16_750, mediaTime: 24.5, rate: 2 });
  const { range } = buffer.latest();
  assert.equal(range.rate, 2);
  assert.equal(range.mediaStart, 15);
  assert.equal(range.mediaEnd, 25);
  buffer.clock({ atMs: 17_000, mediaTime: 25, rate: 0.5 });
  assert.equal(buffer.latest(), null);
});

test('ordinary clock jitter is tolerated, stale and unavailable clocks yield unknown media time', () => {
  const buffer = new ClipBuffer();
  buffer.clock({ atMs: 0, mediaTime: 0 });
  buffer.push(samples(5_000), 5_000);
  assert.equal(buffer.latest().range.mediaEnd, null);
  buffer.clock({ atMs: 5_000, mediaTime: 5.1 });
  assert.equal(buffer.latest().range.mediaEnd, 5.1);
  buffer.clock({ atMs: 5_200, mediaTime: null });
  assert.equal(buffer.latest().range.mediaEnd, null);
  assert.equal(buffer.latest().range.rate, null);
  buffer.push(samples(6_000, -2), 11_000);
  assert.equal(pcm(buffer.latest().wav).readInt16LE(), -32768);
});

test('a discontinuous player or audio clock cannot splice two scenes', () => {
  const buffer = new ClipBuffer();
  buffer.clock({ atMs: 0, mediaTime: 8 });
  buffer.push(samples(5_000), 5_000);
  buffer.clock({ atMs: 5_000, mediaTime: 3 });
  assert.equal(buffer.latest(), null);
  buffer.push(samples(5_000), 10_000);
  assert.ok(buffer.latest());
  buffer.push(samples(100), 12_000);
  assert.equal(buffer.bufferedMs, 100);
  assert.equal(buffer.latest(), null);
});

test('render clock jitter between ordered worklet blocks loses no samples', () => {
  const buffer = new ClipBuffer();
  buffer.push(samples(4_984), 4_995);
  buffer.push(samples(8, 1), 4_992);
  buffer.push(samples(8), 5_000);
  const { wav } = buffer.latest();
  assert.equal(pcm(wav).readInt16LE(4_984 * 32), 32767);
});

test('queued tab audio is drained even if playing follows seeked immediately', () => {
  const buffer = new ClipBuffer();
  buffer.clock({ atMs: 1000, mediaTime: 12, seeked: true, paused: true });
  buffer.clock({ atMs: 1005, mediaTime: 12, paused: false });
  buffer.push(samples(200, -1), 1200);
  assert.equal(buffer.bufferedMs, 0);
  buffer.push(samples(5000, 1), 6200);
  assert.ok(pcm(buffer.latest().wav).equals(Buffer.alloc(160000, Buffer.from([255, 127]))));
});
