import assert from 'node:assert/strict';
import test from 'node:test';
import { selectClip, startRecording } from '../extension/selection.js';

// Feed deterministic worklet frames without opening a chooser or using a device.
function tab(t, { surface = 'browser', silent = false, module } = {}) {
  const connected = Promise.withResolvers();
  const track = () => ({
    readyState: 'live',
    stop() { this.readyState = 'ended'; },
    getSettings: () => ({ displaySurface: surface })
  });
  const video = track(), audio = track();
  const stream = {
    getVideoTracks: () => [video],
    getAudioTracks: () => silent ? [] : [audio],
    getTracks: () => silent ? [video] : [audio, video]
  };
  const port = { close() { this.closed = true; } };
  const f = { video, audio, port, connected: connected.promise, ms: 0, requests: 0 };
  t.mock.method(Date, 'now', () => 100_000 + f.ms);
  const mocks = {
    navigator: { mediaDevices: {
      async getDisplayMedia(options) {
        f.requests++;
        assert.equal(options.video.displaySurface, 'browser');
        assert.equal(options.systemAudio, 'exclude');
        assert.equal(options.surfaceSwitching, 'exclude');
        return stream;
      }
    } },
    MediaStream: class { constructor(tracks) { assert.deepEqual(tracks, [audio]); } },
    AudioContext: class {
      constructor({ sampleRate }) { this.sampleRate = sampleRate; }
      get currentTime() { return f.ms / 1000; }
      async resume() {}
      audioWorklet = { addModule: async path => { assert.equal(path, 'audio.js'); await module; } };
      createMediaStreamSource() { return { connect: node => node }; }
      async close() { f.closed = true; }
    },
    AudioWorkletNode: class {
      port = port;
      connect() { connected.resolve(); }
    }
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  f.feed = (ms, value) => {
    f.ms += ms;
    port.onmessage({ data: { end: f.ms / 1000, samples: new Float32Array(ms * 16).fill(value) } });
  };
  return f;
}

test('manual recording snapshots stay live and stopping keeps only the frozen audio until abort', async t => {
  const f = tab(t);
  const cancel = new AbortController(), progress = [];
  let stops = 0;
  const rec = await startRecording(cancel.signal, ms => progress.push(ms), () => stops++);
  assert.equal(f.video.readyState, 'ended');
  assert.equal(rec.extract(), null);
  for (let i = 0; i < 125; i++) f.feed(8, -1);
  assert.ok(progress.length > 0 && progress.length <= 10);
  const first = rec.extract(17);
  assert.equal(first.range.durationMs, 1000);
  assert.equal(f.audio.readyState, 'live');
  f.feed(1005, 1);
  assert.equal(rec.bufferedMs, 2005);
  const last = rec.extract(1);
  assert.equal(last.range.endMs - last.range.startMs, 1000);
  const bytes = Buffer.from(last.data, 'base64');
  assert.equal(bytes.length, 32_044);
  assert.equal(bytes.readInt16LE(44), 32767);
  assert.equal(Buffer.from(first.data, 'base64').readInt16LE(44), -32768);
  assert.throws(() => rec.extract(301), RangeError);
  rec.stop();
  rec.stop();
  assert.equal(stops, 1);
  assert.equal(f.audio.readyState, 'ended');
  assert.ok(f.closed && f.port.closed);
  assert.equal(f.port.onmessage, null);
  assert.deepEqual(rec.extract(1), last);
  assert.equal(rec.extract().range.durationMs, 2005);
  cancel.abort();
  assert.equal(rec.bufferedMs, 0);
  assert.equal(rec.extract(), null);
  assert.equal(stops, 1);
});

test('a full five-minute recording rolls on until Chrome stops sharing', async t => {
  const f = tab(t);
  const cancel = new AbortController();
  let stops = 0;
  const rec = await startRecording(cancel.signal, undefined, () => stops++);
  f.feed(300_000, -1);
  f.feed(1000, 1);
  assert.equal(rec.bufferedMs, 300_000);
  assert.equal(f.audio.readyState, 'live');
  assert.equal(stops, 0);
  f.audio.readyState = 'ended';
  f.audio.onended();
  rec.stop();
  assert.equal(stops, 1);
  const clip = rec.extract(2);
  assert.equal(clip.range.startMs, 399_000);
  const bytes = Buffer.from(clip.data, 'base64');
  assert.equal(bytes.readInt16LE(44), -32768);
  assert.equal(bytes.readInt16LE(32044), 32767);
  cancel.abort();
  assert.equal(rec.extract(), null);
});

test('abort while recording discards samples and ignores queued frames', async t => {
  const f = tab(t);
  const cancel = new AbortController();
  const rec = await startRecording(cancel.signal, undefined, () => assert.fail('unexpected stop'));
  f.feed(8, 1);
  const queued = f.port.onmessage;
  cancel.abort();
  queued({ data: { samples: new Float32Array(128) } });
  assert.equal(f.audio.readyState, 'ended');
  assert.equal(rec.extract(), null);
  assert.equal(rec.bufferedMs, 0);
  assert.ok(f.closed && f.port.closed);
});

test('abort while loading the worklet releases tracks immediately and prevents reuse', async t => {
  const pending = Promise.withResolvers();
  const f = tab(t, { module: pending.promise });
  const cancel = new AbortController();
  const opening = startRecording(cancel.signal);
  await new Promise(resolve => setImmediate(resolve));
  cancel.abort();
  assert.equal(f.audio.readyState, 'ended');
  assert.equal(f.closed, true);
  pending.resolve();
  await assert.rejects(opening, { name: 'AbortError' });
  await assert.rejects(startRecording(cancel.signal), { name: 'AbortError' });
  assert.equal(f.requests, 1);
});

for (const options of [{ surface: 'window' }, { silent: true }]) {
  test((options.silent ? 'tabs without audio' : 'windows') + ' are refused and released', async t => {
    const f = tab(t, options);
    await assert.rejects(startRecording(new AbortController().signal), /标签页/);
    assert.equal(f.video.readyState, 'ended');
    if (!options.silent) assert.equal(f.audio.readyState, 'ended');
  });
}

test('fixed recordings still trim the final block and release the stream automatically', async t => {
  const f = tab(t);
  const progress = [], cancel = new AbortController();
  await assert.rejects(selectClip(7, cancel.signal), /时长/);
  assert.equal(f.requests, 0);
  const recording = selectClip(5, cancel.signal, ms => progress.push(ms));
  await f.connected;
  f.feed(4998, -1);
  f.feed(8, 1);
  const clip = await recording;
  assert.equal(clip.range.durationMs, 5000);
  assert.equal(clip.range.endMs, 105_000);
  assert.equal(Buffer.from(clip.data, 'base64').length, 160044);
  assert.deepEqual(progress, [4998, 5000]);
  assert.equal(f.audio.readyState, 'ended');
  assert.ok(f.closed && f.port.closed);
});

test('fixed recordings reject a partial result if sharing ends early', async t => {
  const f = tab(t);
  const recording = selectClip(5, new AbortController().signal);
  await f.connected;
  f.feed(1000, 1);
  f.audio.onended();
  await assert.rejects(recording, /中断/);
  assert.ok(f.closed && f.port.closed);
});
