import { ClipBuffer } from './buffer.js';
import { encodeAudio, isDuration } from './duration.js';

// Use the browser's own chooser from a user gesture in a visible extension
// window. Never request microphone access or retain the required video track.
export async function selectClip(seconds, signal, progress) {
  if (!isDuration(seconds)) throw new Error('请选择有效的录音时长。');
  const durationMs = seconds * 1000;
  const controller = typeof CaptureController === 'function' ? new CaptureController() : null;
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'browser' },
    audio: { suppressLocalAudioPlayback: false },
    ...(controller ? { controller } : {}),
    selfBrowserSurface: 'exclude', systemAudio: 'exclude', monitorTypeSurfaces: 'exclude',
    surfaceSwitching: 'exclude'
  });
  let ctx, timeout, sampler;
  const buffer = new ClipBuffer(seconds);
  const stop = () => stream.getTracks().forEach(track => track.stop());
  try {
    try { controller?.setFocusBehavior('no-focus-change'); } catch { /* optional */ }
    const [video] = stream.getVideoTracks();
    const surface = video?.getSettings().displaySurface;
    video?.stop();
    if (surface !== 'browser') throw new Error('请只选择 Chrome 标签页，不要选择窗口或整个屏幕。');
    const [audio] = stream.getAudioTracks();
    if (!audio) throw new Error('没有音轨，请选中「同时共享标签页音频」后重试。');
    signal.throwIfAborted();
    ctx = new AudioContext({ sampleRate: 16000 });
    await ctx.resume();
    await ctx.audioWorklet.addModule('audio.js');
    signal.throwIfAborted();
    const source = ctx.createMediaStreamSource(new MediaStream([audio]));
    sampler = new AudioWorkletNode(ctx, 'sampler', { channelCount: 1, channelCountMode: 'explicit' });
    return await new Promise((resolve, reject) => {
      const interrupted = () => reject(new Error('分享已中断，没有取得完整片段。'));
      signal.addEventListener('abort', interrupted, { once: true });
      audio.onended = interrupted;
      if (audio.readyState === 'ended') return interrupted();
      timeout = setTimeout(interrupted, durationMs + 15_000);
      let nextProgress = 0;
      sampler.port.onmessage = ({ data }) => {
        const remaining = (durationMs - buffer.bufferedMs) * ctx.sampleRate / 1000;
        const block = data.samples.subarray(0, remaining);
        const end = data.end - (data.samples.length - block.length) / ctx.sampleRate;
        buffer.push(block, Date.now() + (end - ctx.currentTime) * 1000);
        if (buffer.bufferedMs >= nextProgress || buffer.bufferedMs === durationMs) {
          progress(buffer.bufferedMs);
          nextProgress = buffer.bufferedMs + 100;
        }
        if (buffer.bufferedMs < durationMs) return;
        sampler.port.onmessage = null;
        stop();
        const { wav, range } = buffer.latest();
        resolve({ data: encodeAudio(wav), range });
      };
      source.connect(sampler).connect(ctx.destination);
    });
  } finally {
    stop();
    sampler?.port.close();
    buffer.clear();
    await ctx?.close().catch(() => {});
    clearTimeout(timeout);
  }
}
