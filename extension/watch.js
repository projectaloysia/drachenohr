import { attachTimeline } from './timeline.js';
const player = document.querySelector('video');
const panel = document.querySelector('aside');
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
let release, loading;
function reset() {
  loading?.abort();
  loading = null;
  release?.();
  release = null;
  panel.replaceChildren();
}

async function prepare() {
  if (player.ended || release || loading) return;
  const request = new AbortController();
  loading = request;
  try {
    const response = await fetch('samples.pcm', { signal: request.signal });
    if (!response.ok) throw new Error();
    const samples = new Float32Array(await response.arrayBuffer());
    if (request.signal.aborted || player.ended) return;
    release = attachTimeline(panel, player, samples);
  } catch {
    if (!request.signal.aborted) panel.textContent = '原声暂不可用';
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
