import { encodeWav } from './buffer.js';
import { encodeAudio } from './duration.js';

export const sampleRate = 16_000;
export const maxDuration = 1200;
const blockMs = 9000;

// A single, stable partition of the original track. Avoid a tiny final clip.
export function partition(lengthMs) {
  if (!Number.isInteger(lengthMs) || lengthMs < 1 || lengthMs > (maxDuration + 1) * 1000)
    throw new RangeError('音轨长度无效');
  const sections = [];
  for (let start = 0; start < lengthMs; start += blockMs) {
    const end = lengthMs - start < blockMs + 3000 ? lengthMs : start + blockMs;
    sections.push({ start, end });
    if (end === lengthMs) break;
  }
  return sections;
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
const interval = (part) => displayTime(part.start) + ' – ' + displayTime(part.end);

// Build actual, read-only media sources before anyone opens the index. The
// only thing that changes during playback is the currently highlighted row.
export function attachTimeline(mount, player, samples) {
  const life = new AbortController();
  const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: life.signal });
  const length = Math.floor(samples.length / 16);
  const parts = partition(length);
  const index = document.createElement('div');
  const summary = document.createElement('div');
  summary.className = 'track-summary';
  const list = document.createElement('ol');
  list.setAttribute('aria-label', '按原视频顺序排列的 WAV 原声');
  index.append(summary, list);
  mount.replaceChildren(index);
  const tracks = [];
  let current = -1;
  let ready = false;
  let pending;
  let preview;
  function stopPreview() {
    preview?.pause();
    preview = null;
  }
  function update() {
    if (!ready) return;
    const valid =
      !player.seeking &&
      !player.ended &&
      Number.isFinite(player.currentTime) &&
      Math.abs(player.duration * 1000 - length) < 1000;
    const next = valid
      ? Math.min(parts.length - 1, Math.max(0, Math.floor((player.currentTime * 1000) / blockMs)))
      : -1;
    if (next === current) return;
    list.children[current]?.removeAttribute('aria-current');
    current = next;
    const row = list.children[current];
    if (row) {
      row.setAttribute('aria-current', 'time');
      list.scrollTop = row.offsetTop;
    }
    summary.textContent =
      '视频原声 · WAV　' +
      (current < 0 ? '定位中' : '第 ' + (current + 1) + ' 段 / 共 ' + parts.length + ' 段');
  }
  function close() {
    if (life.signal.aborted) return;
    life.abort();
    clearTimeout(pending);
    stopPreview();
    for (const audio of tracks) {
      audio.removeAttribute('src');
      audio.load();
    }
    tracks.length = 0;
    samples = null;
    index.remove();
  }
  function fill() {
    if (life.signal.aborted) return;
    const deadline = performance.now() + 12;
    do {
      const part = parts[tracks.length];
      const item = document.createElement('li');
      const time = document.createElement('span');
      time.textContent = interval(part);
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'none';
      audio.setAttribute('aria-label', '原声 WAV · ' + time.textContent);
      audio.src = 'data:audio/wav;base64,' + encodeAudio(snapshot(samples, part));
      listen(audio, 'play', () => {
        if (audio !== preview) stopPreview();
        preview = audio;
        if (!player.paused) player.pause();
      });
      tracks.push(audio);
      item.append(time, audio);
      list.append(item);
    } while (tracks.length < parts.length && performance.now() < deadline);
    if (tracks.length < parts.length) {
      pending = setTimeout(fill, 0);
      return;
    }
    samples = null;
    ready = true;
    current = -2;
    update();
  }
  summary.textContent = '正在准备视频原声…';
  for (const event of [
    'timeupdate',
    'playing',
    'pause',
    'seeking',
    'seeked',
    'durationchange',
    'loadedmetadata'
  ])
    listen(player, event, update);
  listen(player, 'playing', stopPreview);
  listen(player, 'seeking', stopPreview);
  listen(player, 'ended', close);
  listen(player, 'emptied', close);
  listen(window, 'pagehide', close);
  fill();
  return close;
}
