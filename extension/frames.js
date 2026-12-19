import { displayTime } from './timeline.js';

function jpeg(canvas) {
  // Preserve the WebM frame's pixel dimensions. Bound the whole URL, prefix included.
  for (const quality of [0.9, 0.78, 0.62, 0.45, 0.3, 0.15]) {
    const url = canvas.toDataURL('image/jpeg', quality);
    if (url.startsWith('data:image/jpeg;base64,') && url.length < 190_000) return url;
  }
  throw new Error('JPEG 过大');
}

function add(parent, tag, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}

// Decode only the selected, verified file. Never sample the page's player.
export function attachFrames(mount, bytes, clip) {
  const life = new AbortController();
  const { signal } = life;
  const durationMs = clip.endMs - clip.startMs;
  const seconds = Array.from({ length: Math.ceil(durationMs / 1000) }, (_, i) => i);
  let revision = 0;
  let input;
  let target;

  add(mount, 'summary', 'WebM 解码画面');
  mount.dataset.state = 'idle';
  mount.dataset.clipSha256 = clip.sha256;
  const controls = add(mount, 'div');
  controls.className = 'eye-nav';
  const label = add(controls, 'label', '片内秒数 ');
  const time = add(label, 'input');
  Object.assign(time, { type: 'number', min: '0', max: (durationMs - 1) / 1000, step: '0.001', required: true, value: '0' });
  time.dataset.frameSeconds = '';
  const seek = add(controls, 'button', '查看单帧');
  const reset = add(controls, 'button', '逐秒画面');
  const retry = add(controls, 'button', '重新解码');
  seek.type = reset.type = retry.type = 'button';
  seek.dataset.frameSeek = '';
  reset.dataset.frameReset = '';
  retry.dataset.frameRetry = '';
  retry.hidden = true;
  const status = add(mount, 'div');
  status.setAttribute('role', 'status');
  const grid = add(mount, 'div');
  grid.className = 'eye-frames';

  function clear() {
    revision++;
    input?.dispose();
    input = null;
    for (const img of grid.querySelectorAll('img')) img.removeAttribute('src');
    grid.replaceChildren();
    status.textContent = '';
    retry.hidden = true;
    mount.dataset.state = 'idle';
  }

  async function render(at) {
    if (!mount.open || signal.aborted) return;
    clear();
    target = at;
    const job = revision;
    const stale = () => revision !== job || !mount.open || signal.aborted;
    mount.dataset.state = 'loading';
    status.textContent = '正在解码第 ' + clip.index + ' 段…';
    try {
      const { BlobSource, Input, WEBM, CanvasSink } = await import('./media.js');
      if (stale()) return;
      const source = new BlobSource(new Blob([bytes], { type: 'video/webm' }));
      input = new Input({ formats: [WEBM], source });
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) throw new Error();
      const first = await track.getFirstTimestamp();
      if (stale()) return;
      const sink = new CanvasSink(track, { poolSize: 1 });
      const times = (at == null ? seconds : [at]).map((t) => Math.max(first, t));
      let count = 0;
      for await (const frame of sink.canvasesAtTimestamps(times)) {
        if (stale()) return;
        // An arbitrary seek generally falls between frames. Label the actual PTS.
        const frameMs = Math.round(frame?.timestamp * 1000);
        if (!(frameMs >= 0 && frameMs < durationMs)) throw new Error();
        const sourceMs = clip.startMs + frameMs;
        const figure = add(grid, 'figure');
        const img = add(figure, 'img');
        const caption = '原片 ' + displayTime(sourceMs) + ' · 片内 ' + frameMs / 1000 + ' 秒';
        img.alt = '第 ' + clip.index + ' 段 · ' + caption;
        Object.assign(img.dataset, { segment: clip.index, generation: clip.generation, frameMs, sourceMs });
        img.src = jpeg(frame.canvas);
        add(figure, 'figcaption', caption);
        await img.decode();
        count++;
      }
      if (stale()) return;
      if (count !== times.length) throw new Error();
      status.textContent = '第 ' + clip.index + ' 段 · ' + (at == null ? '逐秒取帧' : '单帧复查') + ' · ' + count + ' 张 JPEG';
      mount.dataset.state = 'ready';
    } catch {
      if (stale()) return;
      clear();
      mount.dataset.state = 'error';
      status.textContent = '本段画面解码失败，可重新解码。';
      retry.hidden = false;
    } finally {
      if (job === revision) {
        input?.dispose();
        input = null;
      }
    }
  }

  function seekFrame() {
    if (time.reportValidity()) void render(time.valueAsNumber);
  }
  function dispose() {
    if (signal.aborted) return;
    life.abort();
    clear();
    bytes = null;
    mount.replaceChildren();
    delete mount.dataset.clipSha256;
    delete mount.dataset.state;
  }
  time.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      seekFrame();
    }
  }, { signal });
  seek.addEventListener('click', seekFrame, { signal });
  reset.addEventListener('click', () => render(), { signal });
  retry.addEventListener('click', () => render(target), { signal });
  mount.addEventListener('toggle', () => mount.open ? render() : clear(), { signal });
  window.addEventListener('pagehide', dispose, { signal });
  if (mount.open) void render();
  return dispose;
}
