import { ClipBuffer } from './buffer.js';

// Use the browser's own chooser from a user gesture in a visible extension
// window. Never request microphone access or retain the required video track.
export async function selectFive(signal, progress) {
  const controller = typeof CaptureController === 'function' ? new CaptureController() : null;
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'browser' },
    audio: { suppressLocalAudioPlayback: false },
    ...(controller ? { controller } : {}),
    selfBrowserSurface: 'exclude', systemAudio: 'exclude', monitorTypeSurfaces: 'exclude',
    surfaceSwitching: 'exclude'
  });
  let ctx, timeout, sampler;
  const buffer = new ClipBuffer();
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
      timeout = setTimeout(interrupted, 15000);
      sampler.port.onmessage = ({ data }) => {
        buffer.push(data.samples, Date.now() + (data.end - ctx.currentTime) * 1000);
        progress(buffer.bufferedMs);
        if (buffer.bufferedMs < 5000) return;
        sampler.port.onmessage = null;
        const { wav, range } = buffer.latest();
        let raw = '';
        for (let i = 0; i < wav.length; i += 8192) raw += String.fromCharCode(...wav.subarray(i, i + 8192));
        resolve({ data: btoa(raw), range });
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
