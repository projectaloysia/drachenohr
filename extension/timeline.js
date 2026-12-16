import { encodeWav } from './buffer.js';
import { encodeAudio } from './duration.js';

export const sampleRate = 16_000;
export const maxDuration = 1200;
export function bounds(time, duration, size = 9) {
  if (
    !Number.isFinite(time) ||
    !Number.isFinite(duration) ||
    duration < 0.001 ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > 30
  )
    throw new RangeError('播放时间或片段长度无效');
  const length = Math.floor(duration * 1000);
  const width = Math.min(length, size * 1000);
  const start = Math.max(0, Math.min(Math.round(time * 1000) - width / 2, length - width));
  return { start, end: start + width };
}
export function snapshot(samples, { start, end }) {
  if (
    !(samples instanceof Float32Array) ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start ||
    end - start > 30000 ||
    end * 16 > samples.length
  )
    throw new RangeError('音轨片段超出范围');
  return encodeWav(samples, start * 16, (end - start) * 16);
}

export const displayTime = (ms) =>
  String(Math.floor(ms / 60000)).padStart(2, '0') + ':' + ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
const interval = (b) => displayTime(b.start) + ' – ' + displayTime(b.end);

// The page and extension use the same timeline and WAV encoder. Expose bytes
// only on demand, with an immutable, timestamped selection for each read.
export function attachTimeline(mount, player, samples, onClose) {
  const life = new AbortController();
  const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: life.signal });
  const el = (type, text, parent = mount) => {
    const n = document.createElement(type);
    if (text) n.textContent = text;
    if (type === 'button') n.type = 'button';
    parent.append(n);
    return n;
  };
  mount.replaceChildren();
  const head = el('div');
  head.className = 'track-row';
  el('strong', '视频原声', head);
  const state = el('span', '跟随播放', head);
  if (onClose)
    listen(el('button', '关闭音轨', head), 'click', (e) => {
      if (e.isTrusted) onClose();
    });
  const current = el('div');
  current.className = 'track-time';
  const items = el('div');
  items.className = 'track-row';
  const size = el('select', null, items);
  size.setAttribute('aria-label', '原声片段时长');
  for (const s of [3, 5, 9, 15, 30]) size.add(new Option(s + ' 秒', s, s === 9, s === 9));
  const open = el('button', '提取当前原声 · WAV 数据', items);
  open.className = 'track-primary';
  const panel = el('div');
  panel.hidden = true;
  const title = el('div', '', panel);
  title.className = 'track-time';
  const bytes = el('textarea', null, panel);
  bytes.readOnly = true;
  bytes.spellcheck = false;
  bytes.setAttribute('aria-label', '独立音轨 WAV · Base64');
  bytes.rows = 2;
  const foot = el('div', null, panel);
  foot.className = 'track-row';
  const download = el('a', '下载此段 WAV', foot);
  const clear = el('button', '收起并清除片段', foot);
  el('small', '独立音轨 · WAV / Base64 · 16 kHz 单声道。片段按播放位置居中，提取后固定，拖动可再取。');
  let url;
  const duration = samples.length / sampleRate;
  const selection = () => bounds(player.currentTime, duration, Number(size.value));
  function update() {
    const good =
      Number.isFinite(player.duration) &&
      Math.abs(duration - player.duration) < 1 &&
      Number.isFinite(player.currentTime) &&
      !player.seeking;
    open.disabled = !good;
    current.textContent = good ? interval(selection()) : '等待播放器同步…';
  }
  function reset() {
    if (url) URL.revokeObjectURL(url);
    url = null;
    bytes.value = '';
    download.removeAttribute('href');
    panel.hidden = true;
    state.textContent = '跟随播放';
    open.textContent = '提取当前原声 · WAV 数据';
  }
  listen(open, 'click', (e) => {
    if (!e.isTrusted || !samples) return;
    update();
    if (open.disabled) return;
    reset();
    const range = selection();
    const wav = snapshot(samples, range);
    url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    download.href = url;
    download.download = 'Drachenohr-' + range.start + '-' + range.end + '.wav';
    title.textContent = '已固定 ' + interval(range) + ' · ' + wav.length + ' 字节';
    bytes.value = encodeAudio(wav);
    state.textContent = '已提取';
    open.textContent = '重新提取当前原声 · WAV 数据';
    panel.hidden = false;
  });
  listen(clear, 'click', reset);
  for (const name of [
    'timeupdate',
    'pause',
    'playing',
    'durationchange',
    'loadedmetadata',
    'seeked',
    'seeking',
    'ratechange',
    'ended'
  ])
    listen(player, name, update);
  listen(size, 'change', update);
  update();
  return () => {
    life.abort();
    reset();
    samples = null;
    mount.replaceChildren();
  };
}
