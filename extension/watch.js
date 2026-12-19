import { attachTimeline, partition, sampleRate } from './timeline.js';
import { attachEye } from './eye.js';
const player = document.querySelector('video');
const panel = document.querySelector('[data-drachenohr-track]');
const eye = document.querySelector('[data-drachenauge]');
const input = document.querySelector('input');
const buttons = document.querySelectorAll('nav button');
function seek(time) {
  if (!Number.isFinite(player.duration) || !Number.isFinite(time)) return;
  player.pause();
  player.currentTime = Math.max(0, Math.min(time, player.duration));
}
buttons[0].onclick = () => seek(0);
buttons[1].onclick = () => seek(player.duration / 2);
buttons[2].onclick = () => seek(player.duration - 4.5);
buttons[3].onclick = () => seek(input.valueAsNumber);
input.onkeydown = (e) => {
  if (e.key === 'Enter') seek(input.valueAsNumber);
};
let release, loading, releaseEye, encoder;
function reset() {
  loading?.abort();
  loading = null;
  releaseEye?.();
  releaseEye = null;
  encoder?.close();
  encoder = null;
  release?.();
  release = null;
  eye.replaceChildren();
  panel.replaceChildren();
}

async function sources(signal) {
  if (player.src.endsWith('/scenes.webm')) {
    // The bundled demo has a single mono Opus track. Reuse the same bytes
    // for video decoding, without a local FFmpeg installation.
    const response = await fetch(player.src, { signal });
    if (!response.ok) throw new Error();
    const blob = await response.blob();
    const context = new OfflineAudioContext(1, 1, sampleRate);
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    return { samples: audio.getChannelData(0), blob };
  }
  const response = await fetch('samples.pcm', { signal });
  if (!response.ok) throw new Error();
  return { samples: new Float32Array(await response.arrayBuffer()) };
}

async function prepare() {
  if (player.ended || release || loading) return;
  const request = new AbortController();
  loading = request;
  try {
    const { samples, blob } = await sources(request.signal);
    if (request.signal.aborted || player.ended) return;
    release = attachTimeline(panel, player, samples);
    const { createEncoder, rangeSource } = await import('./encode.js');
    if (request.signal.aborted || player.ended) return;
    encoder = createEncoder(() => blob ?? rangeSource(player.src), samples);
    const parts = partition(Math.floor((samples.length * 1000) / sampleRate));
    releaseEye = attachEye(eye, player, parts, encoder.load);
  } catch {
    if (!request.signal.aborted) {
      encoder?.close();
      encoder = null;
      if (release) eye.textContent = '声画切片暂不可用。请确认已运行 npm run build 并重启本机服务。';
      else {
        panel.textContent = '原声暂不可用';
        eye.textContent = '音轨未就绪，暂时无法准备声画切片。';
      }
    }
  } finally {
    if (loading === request) loading = null;
  }
}
player.addEventListener('ended', reset);
player.addEventListener('emptied', reset);
player.addEventListener('playing', prepare);
player.addEventListener('seeked', prepare);
window.addEventListener('pagehide', reset);
window.addEventListener('pageshow', prepare);
void prepare();
