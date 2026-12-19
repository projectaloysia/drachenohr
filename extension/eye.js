import { encodeAudio } from './duration.js';
import { displayTime } from './timeline.js';
import { attachFrames } from './frames.js';

const chunkChars = 190_000;
const schema = 'drachenauge/1';
const interval = ({ start, end }) => displayTime(start) + ' – ' + displayTime(end);

function add(parent, tag, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}

function field(parent, label, value) {
  const node = add(parent, 'textarea');
  node.readOnly = true;
  node.spellcheck = false;
  node.rows = 2;
  node.setAttribute('aria-label', label);
  node.value = value;
  return node;
}

// The playhead is a bookmark. Only an explicit selection replaces the data
// being read, even when the player seeks or a speculative encode finishes.
export function attachEye(mount, player, parts, load) {
  const life = new AbortController();
  const generation = crypto.randomUUID();
  const durationMs = parts.at(-1).end;
  const segmentCount = parts.length;
  const describe = ({ start, end }, i) => ({
    index: i + 1,
    startMs: start,
    endMs: end,
    mime: 'video/webm',
    codecs: 'vp9,opus',
    chunkChars,
    state: 'idle'
  });
  const segments = parts.map(describe);
  const cache = new Map();
  let selected = 0;
  let request;
  let current;

  function button(parent, label, action) {
    const node = add(parent, 'button', label);
    node.type = 'button';
    node.addEventListener('click', action, { signal: life.signal });
    return node;
  }
  mount.replaceChildren();
  mount.setAttribute('aria-label', 'Drachenauge 视频片段与原声');
  Object.assign(mount.dataset, { schema, durationMs, segmentCount });
  const header = add(mount, 'div');
  header.className = 'eye-header';
  const title = add(header, 'strong');
  title.id = 'drachenauge-title-' + generation;
  title.setAttribute('role', 'heading');
  title.setAttribute('aria-level', '2');
  title.setAttribute('aria-live', 'polite');
  add(header, 'span', displayTime(durationMs) + ' · 共 ' + segmentCount + ' 段 · VP9 + Opus');
  const follow = button(header, '', () => select(current));
  follow.dataset.playhead = '';
  const help = add(mount, 'div', '本页的只读 Base64 分块可还原为独立视频文件，无需录音或 MCP 共享。');
  help.id = 'drachenauge-help-' + generation;
  mount.setAttribute('aria-describedby', title.id + ' ' + help.id);
  const rail = add(mount, 'div');
  rail.className = 'eye-rail';
  rail.setAttribute('role', 'group');
  rail.setAttribute('aria-label', '按原片时间读取独立声画片段');
  const buttons = parts.map((part, i) => {
    const node = button(rail, String(i + 1), () => select(i));
    Object.assign(node.dataset, { segment: i + 1, startMs: part.start, endMs: part.end });
    node.title = '读取视频第 ' + (i + 1) + ' 段 · 原片 ' + interval(part);
    node.setAttribute('aria-label', node.title);
    return node;
  });
  const nav = add(mount, 'div');
  nav.className = 'eye-nav';
  const prev = button(nav, '上一段', () => select(selected - 1));
  prev.dataset.prev = '';
  const next = button(nav, '下一段', () => select(selected + 1));
  next.dataset.next = '';
  const range = add(nav, 'span');
  const retry = button(nav, '重试本段', () => select(selected));
  retry.dataset.retry = '';
  const index = add(mount, 'details');
  index.dataset.index = '';
  add(index, 'summary', '视频分段清单 · 原片时间与校验值（只读 JSON）');
  const manifest = field(index, '视频分段清单 · drachenauge/1', '');
  manifest.dataset.manifest = '';
  const frames = add(mount, 'details');
  frames.dataset.frames = '';
  frames.hidden = true;
  let disposeFrames;
  const payload = add(mount, 'details');
  payload.dataset.payload = '';
  const status = add(payload, 'summary');
  const fields = add(payload, 'div');

  function locate() {
    const ms = player.currentTime * 1000;
    const i = parts.findIndex(({ start, end }) => ms >= start && ms < end);
    if (i === current) return;
    buttons[current]?.removeAttribute('aria-current');
    current = i;
    buttons[i]?.setAttribute('aria-current', 'time');
    follow.disabled = i < 0;
    follow.textContent = i < 0 ? '定位中' : '读取播放处 #' + (i + 1);
  }
  function clearFields() {
    disposeFrames?.();
    disposeFrames = undefined;
    frames.hidden = true;
    frames.replaceChildren();
    for (const node of fields.querySelectorAll('textarea')) node.value = '';
    fields.replaceChildren();
  }
  function show() {
    const clip = segments[selected];
    const { state, generation, index, chunkCount, bytes } = clip;
    const label = state === 'ready' ? '已就绪' : state === 'error' ? '暂不可用' : '准备中';
    const heading = '独立 WebM 视频片段（含原声）· 第 ' + index + ' 段' + label;
    if (title.textContent !== heading) title.textContent = heading;
    mount.dataset.state = state;
    mount.dataset.clip = JSON.stringify({ schema, ...clip });
    retry.hidden = state !== 'error';
    if (state !== 'ready') {
      status.textContent = state === 'error'
        ? '本段声画暂不可用，可重试或换段'
        : '正在准备独立 WebM 声画文件与只读 Base64 分块…';
      return;
    }
    mount.dataset.generation = generation;
    frames.hidden = false;
    disposeFrames = attachFrames(frames, cache.get(selected), clip);
    status.textContent = '独立 WebM 声画文件 · 只读 Base64 · ' + bytes + ' 字节 · ' + chunkCount + ' 块';
    const text = encodeAudio(cache.get(selected));
    add(fields, 'div', '按块号拼接并解码为 .webm 文件。片内 0 秒对应原片 ' + displayTime(clip.startMs) + '。');
    for (let i = 0; i < chunkCount; i++) {
      const label = '视频第 ' + index + ' 段 · Base64 块 ' + (i + 1) + '/' + chunkCount;
      add(fields, 'div', label);
      const node = field(fields, label + ' · ' + generation, text.slice(i * chunkChars, (i + 1) * chunkChars));
      Object.assign(node.dataset, {
        generation, segment: index, chunk: i + 1, chunkCount, startMs: clip.startMs, endMs: clip.endMs
      });
    }
  }
  function publish() {
    manifest.value = JSON.stringify({ schema, durationMs, segmentCount, segments });
    buttons.forEach((node, i) => {
      if (node.dataset.state !== segments[i].state) node.dataset.state = segments[i].state;
      const pressed = String(i === selected);
      if (node.getAttribute('aria-pressed') !== pressed) node.setAttribute('aria-pressed', pressed);
    });
  }

  // One encoder at a time. Keep only the selected file and its immediate
  // neighbours as bytes. Only the selected file has Base64 fields in the DOM.
  async function prepare(i) {
    const job = new AbortController();
    request = { i, job };
    const clip = segments[i];
    clip.state = 'loading';
    if (i === selected) show();
    publish();
    try {
      const bytes = await load(parts[i], job.signal);
      job.signal.throwIfAborted();
      if (!(bytes instanceof Uint8Array) || !bytes.length) throw new Error();
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      job.signal.throwIfAborted();
      const sha256 = Array.from(hash, (n) => n.toString(16).padStart(2, '0')).join('');
      const base64Chars = 4 * Math.ceil(bytes.length / 3);
      cache.set(i, bytes);
      Object.assign(clip, {
        generation: generation + '-' + sha256.slice(0, 16),
        sha256,
        bytes: bytes.length,
        base64Chars,
        chunkCount: Math.ceil(base64Chars / chunkChars),
        state: i === selected ? 'ready' : 'cached'
      });
    } catch {
      clip.state = job.signal.aborted ? 'idle' : 'error';
    }
    request = null;
    if (life.signal.aborted) return;
    if (i === selected) show();
    publish();
    schedule();
  }
  function schedule() {
    if (request) return;
    if (segments[selected].state === 'idle') void prepare(selected);
    else if (segments[selected].state === 'ready' && segments[selected + 1]?.state === 'idle')
      void prepare(selected + 1);
  }
  function select(i) {
    if (!segments[i] || (selected === i && ['ready', 'loading'].includes(segments[i].state))) return;
    if (request && request.i !== i) request.job.abort();
    clearFields();
    delete mount.dataset.generation;
    selected = i;
    mount.dataset.segment = String(i + 1);
    prev.disabled = i === 0;
    next.disabled = i === segmentCount - 1;
    range.textContent = '#' + (i + 1) + ' · 原片 ' + interval(parts[i]);
    rail.scrollLeft = buttons[i].offsetLeft - (rail.clientWidth - buttons[i].offsetWidth) / 2;
    for (const j of cache.keys()) {
      if (Math.abs(i - j) > 1) {
        cache.delete(j);
        segments[j] = describe(parts[j], j);
      } else segments[j].state = i === j ? 'ready' : 'cached';
    }
    if (segments[i].state === 'error') segments[i].state = 'idle';
    show();
    publish();
    schedule();
  }
  function close() {
    if (life.signal.aborted) return;
    life.abort();
    request?.job.abort();
    cache.clear();
    clearFields();
    manifest.value = '';
    mount.removeAttribute('aria-describedby');
    mount.replaceChildren();
    for (const key of ['schema', 'durationMs', 'segmentCount', 'state', 'segment', 'generation', 'clip'])
      delete mount.dataset[key];
  }
  for (const event of ['timeupdate', 'seeked', 'loadedmetadata'])
    player.addEventListener(event, locate, { signal: life.signal });
  player.addEventListener('ended', close, { signal: life.signal });
  player.addEventListener('emptied', close, { signal: life.signal });
  window.addEventListener('pagehide', close, { signal: life.signal });
  locate();
  select(0);
  return close;
}
