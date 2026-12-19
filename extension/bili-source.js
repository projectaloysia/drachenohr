import { attachTimeline, maxDuration, partition, sampleRate } from './timeline.js';
import { attachEye } from './eye.js';

// Only already-requested Bilibili media, never cookies, player globals, or
// page-provided commands. Media URLs stay in this document's isolated world.
function mediaSource(value, pattern) {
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
  const match = pattern.exec(url.pathname);
  return match ? { cid: match[1], url: url.href } : null;
}
export const audioSource = (value) => mediaSource(value, /\/(\d+)-\d+-(30216|30232|30280)\.m4s$/);
export const videoSource = (value) => mediaSource(value, /\/(\d+)-\d+-(30[01]\d\d|100\d{3})\.m4s$/);

export function pageId(href) {
  const url = new URL(href);
  const bv = /^\/video\/(BV[A-Za-z0-9]{10})\/?$/.exec(url.pathname);
  if (url.origin !== 'https://www.bilibili.com' || !bv) return null;
  const part = url.searchParams.get('p') || '1';
  return /^[1-9]\d{0,3}$/.test(part) ? bv[1] + ':' + part : null;
}

// A preload for another episode can have the same length. Confirm the BV
// and part independently before taking any picture from the matching CID.
async function lookupPart(route, signal) {
  const [bv, part] = route.split(':');
  const res = await fetch('https://api.bilibili.com/x/web-interface/view?bvid=' + bv, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)])
  });
  if (!res.ok) throw new Error('无法确认分集');
  const { code, data } = await res.json();
  const episode = data?.pages?.find((p) => p.page === Number(part));
  if (code !== 0 || data?.bvid !== bv || !Number.isSafeInteger(episode?.cid) || !episode.duration)
    throw new Error('无法确认分集');
  return { cid: String(episode.cid), duration: episode.duration };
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
    enabled = false,
    videoClips = false,
    videoOnly = false;
  let player,
    source,
    active,
    panel,
    eye,
    releaseEye,
    audio,
    episode,
    cleanup,
    generation = 0;
  const attempts = new Set();
  const candidates = [];
  const pictures = [];
  function observe(entries) {
    if (!enabled || !route) return;
    for (const entry of entries) {
      if (entry.startTime < since) continue;
      const a = !audio && audioSource(entry.name);
      const media = a || videoSource(entry.name);
      const list = a ? candidates : pictures;
      if (!media || list.some((prev) => prev.url === media.url)) continue;
      list.unshift(media);
      if (list.length > 10) list.pop();
    }
  }
  function closeEye() {
    releaseEye?.();
    releaseEye = null;
    eye?.remove();
    eye = null;
  }
  function displayWav(samples) {
    // Keep a fixed insertion point for the two independent panels. In
    // WebM-only mode no WAV files, previews or text fields are allocated.
    panel.hidden = videoOnly;
    if (videoOnly) {
      cleanup?.();
      cleanup = null;
      panel.removeAttribute('data-drachenohr-track');
      panel.removeAttribute('aria-label');
    } else if (!cleanup) {
      panel.setAttribute('data-drachenohr-track', '');
      panel.setAttribute('aria-label', '视频独立音轨');
      cleanup = attachTimeline(panel, player, samples);
    }
  }
  function displayEye() {
    if (!videoClips || !audio || releaseEye) return;
    if (!eye) {
      eye = document.createElement('aside');
      eye.setAttribute('data-drachenauge', '');
      eye.textContent = '暂未找到与当前原声匹配的视频流。';
      panel.before(eye);
    }
    const { track, length } = audio;
    const { cid } = track;
    if (!pictures.some((p) => p.cid === cid)) return;
    const owner = generation;
    let encoder, attempt = 0;
    async function getSource(signal) {
      const info = episode ?? await lookupPart(route, signal);
      signal.throwIfAborted();
      episode = info;
      if (info.cid !== cid) {
        // If metadata arrived late, don't keep a preloaded episode's WAV.
        clear();
        throw new Error('视频分集不符');
      }
      if (!(Math.abs(info.duration - length / sampleRate) < 1))
        throw new Error('视频时长不符');
      const matches = pictures.filter((p) => p.cid === cid);
      if (!matches.length) throw new Error('没有匹配的视频流');
      return matches[attempt++ % matches.length].url;
    }
    const stop = attachEye(eye, player, partition(Math.floor(length / 16)), async (part, signal) => {
      const { createEncoder, rangeSource } = await import('./encode.js');
      signal.throwIfAborted();
      if (!encoder) {
        // Turning video back on after WAV-only mode must leave the existing
        // WAV fields untouched. Only this transition needs another decode.
        const pcm = audio.samples ?? await decode(track, AbortSignal.any([signal, AbortSignal.timeout(20_000)]));
        signal.throwIfAborted();
        if (pcm.length !== length) throw new Error('音轨已更换');
        audio.samples = pcm;
        encoder = createEncoder(async (request) => rangeSource(await getSource(request)), pcm);
      }
      const bytes = await encoder.load(part, signal);
      if (owner !== generation || !videoClips || pageId(location.href) !== route ||
          !player.isConnected || player.currentSrc !== source || player.ended || player.mediaKeys)
        throw new Error('已换片');
      return bytes;
    });
    releaseEye = () => {
      stop();
      encoder?.close();
    };
  }
  function clear() {
    generation++;
    player?.removeEventListener('ended', clear);
    player?.removeEventListener('emptied', resetSource);
    active?.abort();
    active = null;
    closeEye();
    audio = null;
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
    episode = null;
    since = performance.now();
    candidates.length = pictures.length = 0;
  }
  function changePage() {
    const next = pageId(location.href);
    if (next === route) return;
    resetSource();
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
      resetSource();
    } else if (audio && !panel?.isConnected) clear();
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
    if (audio) {
      if (eye && !eye.isConnected) closeEye();
      displayEye();
      return;
    }
    if (active) return;
    const next = candidates.find((a) => (!episode || a.cid === episode.cid) && !attempts.has(a.url));
    if (!next || attempts.size >= 5) return;
    attempts.add(next.url);
    const owner = generation;
    const request = new AbortController();
    active = request;
    const timer = setTimeout(() => request.abort(), 20000);
    async function prepareAudio() {
      const ambiguous = () => candidates.some((a) => a.cid !== next.cid);
      if (!episode && ((videoClips && pictures.length) || ambiguous())) {
        const info = await lookupPart(route, request.signal).catch(() => null);
        request.signal.throwIfAborted();
        episode = info;
      }
      if (episode ? episode.cid !== next.cid : ambiguous()) throw new Error('音轨分集不符');
      return decode(next, request.signal);
    }
    prepareAudio()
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
        if (!episode && candidates.some((a) => a.cid !== next.cid)) throw new Error('音轨分集不明');
        if (player.ended) return;
        // In normal document flow, never on top of the picture or controls.
        const host =
          player.closest('#playerWrap') ||
          player.closest('#bilibili-player') ||
          player.closest('.bpx-player-container');
        panel = document.createElement('aside');
        if (host?.parentElement) host.after(panel);
        else document.body.append(panel);
        audio = { track: next, length: samples.length, samples: videoClips ? samples : null };
        displayWav(samples);
        displayEye();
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
  function setMode(settings) {
    const value = settings?.globalListening === true;
    const wasVideoOnly = videoOnly;
    videoClips = value && settings?.videoClips === true;
    videoOnly = videoClips && settings?.videoOnly === true;
    if (value === enabled) {
      if (audio && videoOnly !== wasVideoOnly) {
        if (videoOnly || audio.samples) displayWav(audio.samples);
        else clear();
      }
      if (!videoClips) {
        closeEye();
        if (audio) audio.samples = null;
      } else check();
      return;
    }
    clear();
    enabled = value;
    episode = null;
    candidates.length = pictures.length = 0;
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
    candidates.length = pictures.length = 0;
    window.navigation?.removeEventListener('currententrychange', changePage);
    if (chrome.runtime.id) chrome.runtime.onMessage.removeListener(receive);
  }
  let changed = false;
  function receive(m, sender) {
    if (sender.id === chrome.runtime.id && !sender.tab && m?.target === 'bili' && m.type === 'settings') {
      changed = true;
      setMode(m);
    }
  }
  window.navigation?.addEventListener('currententrychange', changePage);
  chrome.runtime.onMessage.addListener(receive);
  chrome.runtime
    .sendMessage({ target: 'bili', type: 'settings' })
    .then((r) => {
      if (!changed) setMode(r);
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
        .then(setMode)
        .catch(shutdown);
  });
}
