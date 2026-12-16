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
try {
  const result = await fetch('samples.pcm');
  if (!result.ok) throw new Error();
  const close = attachTimeline(panel, player, new Float32Array(await result.arrayBuffer()));
  window.addEventListener(
    'pagehide',
    (event) => {
      if (!event.persisted) close();
    },
    { once: true }
  );
} catch {
  panel.textContent = '音轨读取失败，请检查本机服务并刷新页面。';
}
