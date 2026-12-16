import assert from 'node:assert/strict';
import test from 'node:test';
import { ClipBuffer } from '../extension/buffer.js';
import { base64Length, decodeAudio, DEFAULT_SECONDS, DURATIONS, encodeAudio, wavBytes } from '../extension/duration.js';

const samples = (ms, value = 0) => new Float32Array(ms * 16).fill(value);
const pcm = wav => Buffer.from(wav.buffer, 44);

test('30-second default and exactly seven supported numeric presets', () => {
  assert.equal(DEFAULT_SECONDS, 30);
  assert.deepEqual(DURATIONS, [5, 15, 30, 60, 120, 180, 300]);
  for (const seconds of [null, '5', -1, 0, 1, 5.1, 10, 299, 301, NaN, Infinity]) {
    assert.throws(() => new ClipBuffer(seconds), RangeError);
  }
  const buffer = new ClipBuffer();
  buffer.push(samples(29_999), 29_999);
  assert.equal(buffer.latest(), null);
  buffer.push(samples(1), 30_000);
  assert.equal(buffer.latest().range.durationMs, 30_000);
});

for (const seconds of DURATIONS) {
  test(seconds + '-second clip requires a full window and exports matching WAV and media times', () => {
    const buffer = new ClipBuffer(seconds);
    const ms = seconds * 1_000;
    buffer.clock({ atMs: 0, mediaTime: 15, rate: 1.5 });
    const block = samples(1_000, 0.5);
    for (let end = 1_000; end < ms; end += 1_000) buffer.push(block, end);
    buffer.push(block.subarray(0, -16), ms - 1);
    assert.equal(buffer.bufferedMs, ms - 1);
    assert.equal(buffer.latest(), null);
    buffer.push(block.subarray(-16), ms);
    buffer.clock({ atMs: ms, mediaTime: 15 + seconds * 1.5, rate: 1.5 });
    const { wav, range } = buffer.latest();
    assert.deepEqual(range, {
      startMs: 0, endMs: ms, durationMs: ms, segment: 1,
      mediaStart: 15, mediaEnd: 15 + seconds * 1.5, rate: 1.5
    });
    assert.equal(wav.byteLength, 44 + ms * 32);
    assert.equal(wav.byteLength, wavBytes(seconds));
    const header = new DataView(wav.buffer);
    assert.equal(header.getUint32(4, true), wav.byteLength - 8);
    assert.equal(header.getUint32(40, true), ms * 32);
    assert.equal(header.getUint32(24, true), 16_000);
  });
}

test('a five-minute WAV round-trips in browsers without native base64 methods', t => {
  // The fallback is still needed on the minimum supported version of Chrome.
  const bytes = new Uint8Array(wavBytes(300));
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  Object.defineProperty(bytes, 'toBase64', { value: undefined });
  const before = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64');
  if (before) {
    Object.defineProperty(Uint8Array, 'fromBase64', { value: undefined });
    t.after(() => Object.defineProperty(Uint8Array, 'fromBase64', before));
  }
  const encoded = encodeAudio(bytes);
  assert.equal(encoded.length, base64Length(300));
  assert.equal(encoded, Buffer.from(bytes.buffer).toString('base64'));
  assert.ok(Buffer.from(bytes.buffer).equals(decodeAudio(encoded)));
});

test('300-second ring wraps in order and trims oversized blocks from the front', () => {
  const buffer = new ClipBuffer(300);
  buffer.push(samples(2_000, -1), 2_000);
  buffer.push(samples(298_000, 0.5), 300_000);
  buffer.push(samples(2_000, 1), 302_000);
  const first = buffer.latest();
  const data = pcm(first.wav);
  assert.equal(buffer.bufferedMs, 300_000);
  assert.equal(first.range.startMs, 2_000);
  assert.equal(first.range.endMs, 302_000);
  assert.equal(data.readInt16LE(0), 16384);
  assert.equal(data.readInt16LE(298_000 * 32 - 2), 16384);
  assert.equal(data.readInt16LE(298_000 * 32), 32767);
  assert.equal(data.readInt16LE(data.length - 2), 32767);
  const tail3 = buffer.extract(3);
  assert.equal(tail3.range.durationMs, 3000);
  assert.equal(tail3.range.startMs, 299_000);
  assert.deepEqual(pcm(tail3.wav), data.subarray(-3000 * 32));

  // This block begins with an extra millisecond, while the write head is
  // already offset. The old ring and that extra prefix must both be absent.
  const oversized = samples(300_001, -1);
  oversized.fill(1, 0, 16);
  oversized[16] = -0.25;
  oversized[oversized.length - 1] = 0.25;
  buffer.push(oversized, 602_001);
  const { range, wav } = buffer.latest();
  const tail = pcm(wav);
  assert.equal(range.startMs, 302_001);
  assert.equal(range.durationMs, 300_000);
  assert.equal(tail.length, 9_600_000);
  assert.equal(tail.readInt16LE(0), -8192);
  assert.equal(tail.readInt16LE(2), -32768);
  assert.equal(tail.readInt16LE(tail.length - 2), 8192);
  assert.equal(data.readInt16LE(0), 16384); // Already exported clips are frozen.
  buffer.clear();
  assert.equal(buffer.latest(), null);
});

test('manual snapshots keep whole milliseconds at the tail without changing the preset window', () => {
  const buffer = new ClipBuffer(5);
  assert.equal(buffer.extract(), null);
  buffer.push(new Float32Array(15).fill(-1), 0.9375);
  assert.equal(buffer.extract(), null);
  buffer.push(samples(1, 1), 1.9375);
  const first = buffer.extract(1);
  assert.equal(first.range.durationMs, 1);
  assert.equal(first.range.endMs - first.range.startMs, 1);
  assert.equal(pcm(first.wav).length, 32);
  assert.equal(pcm(first.wav).readInt16LE(), 32767);
  buffer.push(samples(2499, 0.25), 2500.9375);
  buffer.clock({ atMs: 2501, mediaTime: 12, rate: 1.5 });
  assert.equal(buffer.latest(), null);
  assert.equal(buffer.bufferedMs, 2500.9375);
  assert.equal(buffer.extract().range.durationMs, 2500);
  assert.deepEqual(buffer.extract(300), buffer.extract());
  const clip = buffer.extract(2);
  assert.deepEqual(clip.range, {
    startMs: 501, endMs: 2501, durationMs: 2000, segment: 1,
    mediaStart: 9, mediaEnd: 12, rate: 1.5
  });
  assert.equal(clip.wav.byteLength, wavBytes(2));
  assert.equal(pcm(clip.wav).readInt16LE(), 8192);
  assert.equal(buffer.latest(), null);
  buffer.clear();
  assert.equal(buffer.extract(), null);
  assert.equal(pcm(first.wav).readInt16LE(), 32767);
  for (const value of [null, '5', -1, 0, 1.5, 301, NaN, Infinity])
    assert.throws(() => buffer.extract(value), RangeError);
});

test('exports exactly the last five seconds as a mono 16 kHz PCM16 WAV', () => {
  const buffer = new ClipBuffer(5);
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
  const buffer = new ClipBuffer(5);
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
  const buffer = new ClipBuffer(5);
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
  const buffer = new ClipBuffer(5);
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
  const buffer = new ClipBuffer(5);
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
  const buffer = new ClipBuffer(5);
  buffer.push(samples(4_984), 4_995);
  buffer.push(samples(8, 1), 4_992);
  buffer.push(samples(8), 5_000);
  const { wav } = buffer.latest();
  assert.equal(pcm(wav).readInt16LE(4_984 * 32), 32767);
});

test('queued tab audio is drained even if playing follows seeked immediately', () => {
  const buffer = new ClipBuffer(5);
  buffer.clock({ atMs: 1000, mediaTime: 12, seeked: true, paused: true });
  buffer.clock({ atMs: 1005, mediaTime: 12, paused: false });
  buffer.push(samples(200, -1), 1200);
  assert.equal(buffer.bufferedMs, 0);
  buffer.push(samples(5000, 1), 6200);
  assert.ok(pcm(buffer.latest().wav).equals(Buffer.alloc(160000, Buffer.from([255, 127]))));
});
