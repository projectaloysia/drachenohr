import { ClipBuffer } from './buffer.js';
import { DURATIONS, encodeAudio, isDuration } from './duration.js';

const interrupted = () => new Error('分享已中断，没有取得完整片段。');

function encode(clip) {
  return clip && { data: encodeAudio(clip.wav), range: clip.range };
}

export async function selectClip(seconds, signal, progress) {
  if (!isDuration(seconds)) throw new Error('请选择有效的录音时长。');
  return record(signal, progress, null, seconds);
}

export async function startRecording(signal, progress, onStop) {
  return record(signal, progress, onStop);
}

// Use the browser's own chooser from a user gesture in a visible extension
// window. Never request microphone access or retain the required video track.
async function record(signal, progress, onStop, seconds) {
  signal.throwIfAborted();
  const controller = typeof CaptureController === 'function' ? new CaptureController() : null;
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'browser' },
    audio: { suppressLocalAudioPlayback: false },
    ...(controller ? { controller } : {}),
    selfBrowserSurface: 'exclude', systemAudio: 'exclude', monitorTypeSurfaces: 'exclude',
    surfaceSwitching: 'exclude'
  });
  const [audio] = stream.getAudioTracks();
  let ctx, sampler, buffer, timeout, complete;
  let stopped = false, manual = false;
  function release() {
    if (stopped) return;
    stopped = true;
    if (audio) audio.onended = null;
    for (const track of stream.getTracks()) if (track.readyState !== 'ended') track.stop();
    if (sampler) {
      sampler.onprocessorerror = null;
      sampler.port.onmessage = null;
      sampler.port.close();
    }
    void ctx?.close().catch(() => {});
    complete?.();
  }
  function stop() {
    if (stopped) return;
    release();
    onStop?.();
  }
  // Keep the abort listener after stop so closing the page also wipes the
  // frozen recording. Never report a discarded recording as ready to use.
  function discard() {
    signal.removeEventListener('abort', discard);
    release();
    buffer?.clear();
    buffer = null;
  }
  try {
    try { controller?.setFocusBehavior('no-focus-change'); } catch { /* optional */ }
    const [video] = stream.getVideoTracks();
    const surface = video?.getSettings().displaySurface;
    video?.stop();
    if (surface !== 'browser') throw new Error('请只选择 Chrome 标签页，不要选择窗口或整个屏幕。');
    if (!audio) throw new Error('没有音轨，请选中「同时共享标签页音频」后重试。');
    signal.throwIfAborted();
    signal.addEventListener('abort', discard, { once: true });
    audio.onended = release;
    if (audio.readyState === 'ended') throw interrupted();
    ctx = new AudioContext({ sampleRate: 16000 });
    await ctx.resume();
    signal.throwIfAborted();
    if (stopped) throw interrupted();
    await ctx.audioWorklet.addModule('audio.js');
    signal.throwIfAborted();
    if (stopped || audio.readyState === 'ended') throw interrupted();
    const capacity = seconds ?? DURATIONS.at(-1);
    buffer = new ClipBuffer(capacity);
    const source = ctx.createMediaStreamSource(new MediaStream([audio]));
    sampler = new AudioWorkletNode(ctx, 'sampler', { channelCount: 1, channelCountMode: 'explicit' });
    const durationMs = capacity * 1000;
    const finished = seconds && new Promise(resolve => { complete = resolve; });
    let lastProgress = -Infinity;
    audio.onended = stop;
    sampler.onprocessorerror = stop;
    sampler.port.onmessage = ({ data }) => {
      if (stopped) return;
      const remaining = (durationMs - buffer.bufferedMs) * ctx.sampleRate / 1000;
      const block = seconds ? data.samples.subarray(0, remaining) : data.samples;
      const end = data.end - (data.samples.length - block.length) / ctx.sampleRate;
      buffer.push(block, Date.now() + (end - ctx.currentTime) * 1000);
      const ms = Math.floor(buffer.bufferedMs);
      if (ms < lastProgress || ms >= lastProgress + 100 || (ms === durationMs && ms !== lastProgress)) {
        progress?.(ms);
        lastProgress = ms;
      }
      if (seconds && ms === durationMs) stop();
    };
    source.connect(sampler).connect(ctx.destination);
    if (!seconds) {
      manual = true;
      return {
        stop,
        extract: seconds => buffer ? encode(buffer.extract(seconds)) : null,
        get bufferedMs() { return buffer ? Math.floor(buffer.bufferedMs) : 0; }
      };
    }

    // Fixed-duration requests still require the full clip, including when
    // sharing ends early. They keep neither partial samples nor a live stream.
    timeout = setTimeout(stop, durationMs + 15_000);
    await finished;
    const clip = buffer?.latest();
    if (!clip) throw interrupted();
    return encode(clip);
  } finally {
    clearTimeout(timeout);
    if (!manual) discard();
  }
}
