import { DEFAULT_SECONDS, DURATIONS, isDuration } from './duration.js';

const HZ = 16_000;
const MAX_CLOCK_SKEW_MS = 1_500;

// Encode from the oldest sample forward, including the wrap around the ring.
export function encodeWav(ring, oldest, count) {
  const wav = new Uint8Array(44 + count * 2);
  const view = new DataView(wav.buffer);
  const tag = (at, text) => wav.set(new TextEncoder().encode(text), at);
  tag(0, 'RIFF');
  view.setUint32(4, wav.length - 8, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, HZ, true);
  view.setUint32(28, HZ * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, wav.length - 44, true);
  for (let i = 0; i < count; i++) {
    const x = Math.max(-1, Math.min(1, ring[(oldest + i) % ring.length]));
    view.setInt16(44 + i * 2, Math.round(x * (x < 0 ? 32768 : 32767)), true);
  }
  return wav;
}

export class ClipBuffer {
  #samples;

  #next = 0;
  #count = 0;
  #segment = 1;
  #fromMs = -Infinity;
  #endMs = -Infinity;
  #clock = null;
  #anchor = null;

  constructor(seconds = DEFAULT_SECONDS) {
    if (!isDuration(seconds)) throw new RangeError('Unsupported clip duration');
    this.#samples = new Float32Array(seconds * HZ);
  }

  get bufferedMs() {
    return this.#count * 1_000 / HZ;
  }

  #begin(atMs) {
    if (this.#count) this.#segment++;
    this.#samples.fill(0);
    this.#count = this.#next = 0;
    this.#fromMs = this.#endMs = atMs;
  }

  clear() {
    this.#begin(-Infinity);
    this.#clock = this.#anchor = null;
  }

  clock({ atMs, mediaTime, rate = 1, paused = false, seeking = false, seeked = false, reset = false }) {
    const prev = this.#clock;
    if (!Number.isFinite(atMs) || (prev && atMs < prev.atMs)) return;

    const known = Number.isFinite(mediaTime) && Number.isFinite(rate) && rate > 0;
    // Seeks are signalled explicitly. Also detect a missed event or loop, allowing
    // for a few hundred milliseconds of drift in the player's currentTime.
    const jumped = known && prev?.known && Math.abs(
      mediaTime - prev.mediaTime - (prev.paused ? 0 : (atMs - prev.atMs) * prev.rate / 1_000)
    ) > 0.35 * Math.max(1, prev.rate);

    if (reset || seeking || seeked || prev?.seeking || (prev?.paused && !paused) ||
        (known && prev && (!prev.known || prev.rate !== rate || jumped))) {
      // Drain frames still queued by the tab/audio pipeline across a seek.
      this.#begin(Math.max(this.#fromMs, atMs + (seeked ? 200 : 0)));
    }
    this.#clock = { atMs, mediaTime, rate, paused, seeking, known };
    // Repeated pause events mustn't move the frozen clip along the timeline.
    if (!known) this.#anchor = null;
    else if (!paused || !prev?.paused) this.#anchor = this.#clock;
  }

  push(samples, endMs) {
    if (this.#clock?.paused || this.#clock?.seeking || !Number.isFinite(endMs) ||
        endMs <= this.#fromMs || !samples.length) return;

    const startMs = endMs - samples.length * 1_000 / HZ;
    if (this.#count && startMs - this.#endMs > 500) this.#begin(startMs);

    // Clock events and audio arrive on separate channels. A pending worklet
    // block may be entirely or partially from before seeked/resume.
    const n = Math.min(samples.length, this.#samples.length, Math.floor((endMs - this.#fromMs) * HZ / 1_000));
    if (!n) return;
    const first = Math.min(n, this.#samples.length - this.#next);
    this.#samples.set(samples.subarray(samples.length - n, samples.length - n + first), this.#next);
    if (first < n) this.#samples.set(samples.subarray(samples.length - n + first));
    this.#next = (this.#next + n) % this.#samples.length;
    this.#count = Math.min(this.#samples.length, this.#count + n);
    // The worklet port preserves sample order, but its estimated wall clock
    // may jitter backwards by a render quantum. Keep the samples in that case.
    this.#endMs = Math.max(endMs, this.#endMs);
  }

  latest() {
    if (this.#count < this.#samples.length) return null;
    return this.extract();
  }

  // Manual snapshots can be shorter than a preset. Keep the newest complete
  // milliseconds and leave the live write head and playback clock untouched.
  extract(seconds = DURATIONS.at(-1)) {
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > DURATIONS.at(-1))
      throw new RangeError('请选择 1 至 300 之间的整数秒。');
    const durationMs = Math.min(seconds * 1000, Math.floor(this.bufferedMs));
    if (!durationMs) return null;
    const count = durationMs * HZ / 1000;
    const oldest = (this.#next + this.#samples.length - count) % this.#samples.length;
    const endMs = Math.round(this.#endMs);
    const startMs = endMs - durationMs;
    const range = {
      startMs, endMs, durationMs, segment: this.#segment,
      mediaStart: null, mediaEnd: null, rate: null
    };
    const clock = this.#anchor;
    if (clock && Math.abs(endMs - clock.atMs) <= MAX_CLOCK_SKEW_MS) {
      const mediaEnd = clock.mediaTime + (endMs - clock.atMs) * clock.rate / 1_000;
      range.mediaStart = Math.max(0, mediaEnd - durationMs * clock.rate / 1_000);
      range.mediaEnd = Math.max(0, mediaEnd);
      range.rate = clock.rate;
    }
    return { wav: encodeWav(this.#samples, oldest, count), range };
  }
}
