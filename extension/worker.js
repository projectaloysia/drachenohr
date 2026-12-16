import { keyPattern } from './protocol.js';

chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

async function bounded(promise, ms) {
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('采集启动超时，请重试。')), ms);
    });
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function hasRecorder() {
  return (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;
}

const recorder = (type, payload = {}) =>
  chrome.runtime.sendMessage({ target: 'recorder', type, ...payload });

async function status() {
  const { key } = await chrome.storage.local.get('key');
  const state = (await hasRecorder()) ? await recorder('status') : { active: false };
  return { ...state, paired: Boolean(key) };
}

async function stop(tabId) {
  const { session } = await chrome.storage.session.get('session');
  if (tabId != null && tabId !== session?.tabId) return;
  try {
    if (await hasRecorder()) {
      // Destroy the recording context even if the message channel was lost.
      await bounded(recorder('stop'), 500).catch(() => {});
      await chrome.offscreen.closeDocument();
    }
  } finally {
    await chrome.storage.session.remove('session');
    await chrome.action.setBadgeText({ text: '' });
    if (session) chrome.tabs.sendMessage(session.tabId, { type: 'detach', id: session.id }).catch(() => {});
  }
}

async function start({ tabId, key, share }) {
  if ((await status()).active) throw new Error('请先停止当前采集。');
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active) throw new Error('请在要采集的标签页中开启。');
  if (share) {
    key ||= (await chrome.storage.local.get('key')).key;
    if (!keyPattern.test(key)) throw new Error('请输入正确的配对码。');
  }

  const session = { tabId, id: crypto.randomUUID() };
  try {
    await chrome.storage.session.set({ session });
    await chrome.offscreen.createDocument({
      url: 'offscreen.html', reasons: ['USER_MEDIA'],
      justification: 'Keep a five-second audio buffer for the selected tab and preserve playback.'
    });
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    const result = await bounded(recorder('start', {
      streamId, ...session, key: share ? key : null, tabTitle: tab.title
    }), 5000);
    if (result.error) throw new Error(result.error);
    await chrome.action.setBadgeBackgroundColor({ color: share ? '#bc4621' : '#096765' });
    await chrome.action.setBadgeText({ text: share ? 'MCP' : 'ON' });
    // Pages without script access still have capture timestamps.
    await bounded(chrome.scripting.executeScript({
      target: { tabId }, func: trackPlayer, args: [session.id], injectImmediately: true
    }), 1000).catch(() => {});
    if (share) await chrome.storage.local.set({ key });
  } catch (error) {
    await stop();
    throw error;
  }
}

// Runs in an isolated world, only in the explicitly chosen tab's main frame.
function trackPlayer(id) {
  let player;
  let lastKnown = false;
  const events = ['seeking', 'seeked', 'play', 'playing', 'pause', 'waiting',
    'ratechange', 'emptied', 'ended'];
  function sample(event) {
    const videos = document.querySelectorAll('video');
    const next = videos.length === 1 ? videos[0] : null;
    const changed = next !== player;
    if (changed) {
      for (const name of events) {
        player?.removeEventListener(name, sample);
        next?.addEventListener(name, sample);
      }
      player = next;
    }
    const known = !!player && Number.isFinite(player.currentTime) && player.playbackRate > 0;
    if (!known && !lastKnown) return;
    lastKnown = known;
    const clock = {
      atMs: Date.now(), mediaTime: known ? player.currentTime : null,
      rate: known ? player.playbackRate : null,
      paused: known && (player.paused || player.ended || player.readyState < 3),
      seeking: known && player.seeking,
      reset: changed || ['seeking', 'seeked', 'emptied'].includes(event?.type),
      seeked: event?.type === 'seeked'
    };
    chrome.runtime.sendMessage({ target: 'recorder', type: 'clock', id, clock }).catch(detach);
  }
  function detach() {
    clearInterval(timer);
    for (const name of events) player?.removeEventListener(name, sample);
    chrome.runtime.onMessage.removeListener(receive);
  }
  function receive(message) {
    if (message.type === 'detach' && message.id === id) detach();
  }
  const timer = setInterval(sample, 250);
  chrome.runtime.onMessage.addListener(receive);
  sample();
}

// Serialize user actions and cleanup so a second click cannot acquire another tab.
let queue = Promise.resolve();
function enqueue(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.target !== 'worker' || sender.tab) return;
  enqueue(async () => {
    if (message.type === 'start') await start(message);
    if (message.type === 'stop') await stop();
    if (message.type === 'forget') await chrome.storage.local.remove('key');
    if (message.type === 'ended') {
      const { session } = await chrome.storage.session.get('session');
      if (session?.id === message.id) await stop();
    }
    return status();
  }).then(respond, async error => respond({ ...await status(), error: error.message }));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => enqueue(() => stop(tabId)));
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') enqueue(() => stop(tabId));
});
