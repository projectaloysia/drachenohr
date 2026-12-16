import { attachTimeline, maxDuration, sampleRate } from './timeline.js';

// Only already-requested Bilibili audio, never cookies, player globals, or
// page-provided commands. Media URLs stay in this document's isolated world.
export function audioSource(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:' ||
    !['', '4483', '8082'].includes(url.port) ||
    url.username ||
    url.password ||
    !/(?:^|\.)(?:bilivideo\.(?:com|cn)|mountaintoys\.cn)$/.test(url.hostname)
  )
    return null;
  const match = /\/(\d+)-\d+-(30216|30232|30280)\.m4s$/.exec(url.pathname);
  return match ? { cid: match[1], url: url.href } : null;
}
export function pageId(href) {
  const url = new URL(href);
  const bv = /^\/video\/(BV[A-Za-z0-9]{10})\/?$/.exec(url.pathname);
  if (url.origin !== 'https://www.bilibili.com' || !bv) return null;
  return bv[1] + ':' + (url.searchParams.get('p') || '1');
}

async function decode(source, signal) {
  const res = await fetch(source.url, { credentials: 'omit', redirect: 'error', signal, cache: 'no-store' });
  if (!(res.status === 200 || res.status === 206) || !res.body)
    throw new Error('音轨不可读取 HTTP ' + res.status);
  const reader = res.body.getReader();
  const max = 48 * 1024 * 1024;
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel();
      throw new Error('音轨超过 48 MB');
    }
    chunks.push(value);
  }
  const bytes = await new Blob(chunks).arrayBuffer();
  signal.throwIfAborted();
  // Decode to the time base used by WAV. Preserve both stereo channels in
  // the mono mix. This branch never connects to an output device.
  const pcm = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(bytes);
  signal.throwIfAborted();
  if (pcm.duration > maxDuration + 1 || !pcm.numberOfChannels) throw new Error('超出音轨长度');
  const mono = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.numberOfChannels; i++) {
    const s = pcm.getChannelData(i);
    for (let j = 0; j < mono.length; j++) mono[j] += s[j] / pcm.numberOfChannels;
  }
  return mono;
}

export function observePlayer() {
  let route = pageId(location.href),
    since = 0,
    enabled = false;
  let player,
    source,
    active,
    panel,
    cleanup,
    generation = 0;
  const attempts = new Set();
  const candidates = [];
  function observe(entries) {
    if (!enabled || !route || cleanup) return;
    for (const entry of entries) {
      if (entry.startTime < since) continue;
      const a = audioSource(entry.name);
      if (!a || candidates.some((prev) => prev.url === a.url)) continue;
      candidates.unshift(a);
      if (candidates.length > 10) candidates.pop();
    }
  }
  function clear() {
    generation++;
    player?.removeEventListener('ended', clear);
    player?.removeEventListener('emptied', resetSource);
    active?.abort();
    active = null;
    cleanup?.();
    cleanup = null;
    panel?.remove();
    panel = null;
    player = null;
    source = null;
    attempts.clear();
  }
  function resetSource() {
    clear();
    since = performance.now();
    candidates.length = 0;
  }
  function changePage() {
    const next = pageId(location.href);
    if (next === route) return;
    clear();
    since = performance.now();
    candidates.length = 0;
    route = next;
  }
  function check() {
    if (!chrome.runtime.id) {
      shutdown();
      return;
    }
    changePage();
    if (!enabled || !route) return;
    const videos = [...document.querySelectorAll('video')].filter(
      (v) => v.clientWidth > 0 && v.clientHeight > 0
    );
    const current = videos.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    if (player && (current !== player || source !== player.currentSrc)) {
      // A replaced player can still share the same route. Never carry a
      // frozen clip or an old track over to its replacement.
      clear();
      candidates.length = 0;
      since = performance.now();
    } else if (cleanup && !panel?.isConnected) clear();
    if (
      !current ||
      current.ended ||
      !Number.isFinite(current.duration) ||
      current.duration <= 0 ||
      current.duration > maxDuration ||
      current.mediaKeys
    ) {
      if (player) clear();
      return;
    }
    if (!player) {
      player = current;
      source = player.currentSrc;
      player.addEventListener('ended', clear);
      player.addEventListener('emptied', resetSource);
    }
    if (active || cleanup) return;
    const next = candidates.find((a) => !attempts.has(a.url));
    if (!next || attempts.size >= 5) return;
    attempts.add(next.url);
    const owner = generation;
    const request = new AbortController();
    active = request;
    const timer = setTimeout(() => request.abort(), 20000);
    decode(next, request.signal)
      .then((samples) => {
        if (
          owner !== generation ||
          request.signal.aborted ||
          pageId(location.href) !== route ||
          !player.isConnected ||
          player.currentSrc !== source ||
          player.mediaKeys
        )
          return;
        if (Math.abs(samples.length / sampleRate - player.duration) >= 1) throw new Error('时长不符');
        if (player.ended) return;
        // In normal document flow, never on top of the picture or controls.
        const host =
          player.closest('#playerWrap') ||
          player.closest('#bilibili-player') ||
          player.closest('.bpx-player-container');
        panel = document.createElement('aside');
        panel.setAttribute('data-drachenohr-track', '');
        panel.setAttribute('aria-label', '视频独立音轨');
        if (host?.parentElement) host.after(panel);
        else document.body.append(panel);
        cleanup = attachTimeline(panel, player, samples);
      })
      .catch(() => {
        // Unsupported media is silent. Never fall back to recording the tab.
      })
      .finally(() => {
        clearTimeout(timer);
        if (owner === generation) active = null;
      });
  }
  const observer = new PerformanceObserver((list) => observe(list.getEntries()));
  const interval = setInterval(check, 650);
  function setMode(value) {
    if (value === enabled) return;
    clear();
    enabled = value;
    candidates.length = 0;
    observer.disconnect();
    if (enabled) {
      // Read only the media requested by this page.
      observer.observe({ type: 'resource', buffered: true });
      observe(performance.getEntriesByType('resource'));
      check();
    }
  }
  function shutdown() {
    clearInterval(interval);
    observer.disconnect();
    clear();
    candidates.length = 0;
    window.navigation?.removeEventListener('currententrychange', changePage);
    if (chrome.runtime.id) chrome.runtime.onMessage.removeListener(receive);
  }
  let changed = false;
  function receive(m, sender) {
    if (sender.id === chrome.runtime.id && !sender.tab && m?.target === 'bili' && m.type === 'settings') {
      changed = true;
      setMode(m.globalListening === true);
    }
  }
  window.navigation?.addEventListener('currententrychange', changePage);
  chrome.runtime.onMessage.addListener(receive);
  chrome.runtime
    .sendMessage({ target: 'bili', type: 'settings' })
    .then((r) => {
      if (!changed) setMode(r?.globalListening === true);
    })
    .catch(shutdown);
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) shutdown();
    else setMode(false);
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted)
      chrome.runtime
        .sendMessage({ target: 'bili', type: 'settings' })
        .then((r) => setMode(r?.globalListening === true))
        .catch(shutdown);
  });
}
