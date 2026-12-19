import { DEFAULT_SECONDS, isDuration } from './duration.js';
import { keyPattern } from './protocol.js';
import { connectNative, disconnect, nativeState } from './companion.js';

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
const getSession = async () => (await chrome.storage.session.get('session')).session;
const snapshot = id => recorder('snapshot', { id });

async function status() {
  const { key } = await chrome.storage.local.get('key');
  const state = (await hasRecorder()) ? await recorder('status') : { active: false };
  const session = await getSession();
  if (session?.native && state.active) {
    state.share = true;
    state.connection = nativeState(session.id);
  }
  return { ...state, paired: Boolean(key) };
}

async function stop(tabId) {
  const { session } = await chrome.storage.session.get('session');
  if (tabId != null && tabId !== session?.tabId) return;
  disconnect();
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

async function start({ tabId, key, share, native, seconds = DEFAULT_SECONDS }) {
  if ((await status()).active) throw new Error('请先停止当前采集。');
  if (!isDuration(seconds)) throw new Error('请选择有效的缓存时长。');
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active) throw new Error('请在要采集的标签页中开启。');
  native = Boolean(share && native);
  if (share && !native) {
    key ||= (await chrome.storage.local.get('key')).key;
    if (!keyPattern.test(key)) throw new Error('请输入正确的配对码。');
  }

  const session = { tabId, seconds, id: crypto.randomUUID(), native, tabTitle: tab.title || '已选择的标签页' };
  try {
    if (native) await connectNative(session.id, async id => {
      if ((await getSession())?.id !== id) return { error: 'No shared capture.' };
      return snapshot(id);
    });
    await chrome.storage.session.set({ session });
    await chrome.offscreen.createDocument({
      url: 'offscreen.html', reasons: ['USER_MEDIA'],
      justification: 'Keep a rolling audio buffer of the selected length for the selected tab and preserve playback.'
    });
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    const result = await bounded(recorder('start', {
      streamId, ...session, key: share && !native ? key : null
    }), 5000);
    if (result.error) throw new Error(result.error);
    await chrome.action.setBadgeBackgroundColor({ color: share ? '#bc4621' : '#096765' });
    await chrome.action.setBadgeText({ text: share ? 'MCP' : 'ON' });
    // Pages without script access still have capture timestamps.
    await bounded(chrome.scripting.executeScript({
      target: { tabId }, func: trackPlayer, args: [session.id], injectImmediately: true
    }), 1000).catch(() => {});
    if (share && !native) await chrome.storage.local.set({ key });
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
    if (known && player.ended) {
      chrome.runtime.sendMessage({ target:'worker', type:'player-ended', id }).catch(detach);
      detach();
      return;
    }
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
async function pageSettings() {
  try {
    const settings = await chrome.storage.local.get(['globalListening', 'videoClips', 'videoOnly']);
    const globalListening = settings.globalListening !== false;
    const videoClips = globalListening && settings.videoClips !== false;
    return { globalListening, videoClips, videoOnly: videoClips && settings.videoOnly === true };
  } catch {
    return { globalListening: false, videoClips: false, videoOnly: false };
  }
}
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== 'local' || (!changes.globalListening && !changes.videoClips && !changes.videoOnly)) return;
  const settings = pageSettings();
  enqueue(async () => {
    const message = { target: 'bili', type: 'settings', ...await settings };
    for (const { id } of await chrome.tabs.query({})) {
      if (Number.isInteger(id) && id >= 0)
        chrome.tabs.sendMessage(id, message, { frameId: 0 }).catch(() => {});
    }
  });
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.target === 'bili' && message.type === 'settings' && sender?.id === chrome.runtime.id &&
      sender.frameId === 0 && sender.url?.startsWith('https://www.bilibili.com/video/')) {
    pageSettings().then(respond);
    return true;
  }
  if (message.target === 'worker' && message.type === 'player-ended' && sender?.tab && sender.frameId === 0) {
    enqueue(async () => {
      const session = await getSession();
      if (session && session.id === message.id && session.tabId === sender.tab.id) await stop(session.tabId);
    }).then(() => respond({ok:true}), () => respond({ok:false}));
    return true;
  }
  if (message.target !== 'worker' || (sender.tab && sender.url !== chrome.runtime.getURL('popup.html'))) return;
  enqueue(async () => {
    if (message.type === 'start') await start(message);
    if (message.type === 'stop') await stop();
    if (message.type === 'preview') {
      const session = await getSession();
      if (!session) throw new Error('未开始桌面缓存。');
      return snapshot(session.id);
    }
    if (message.type === 'forget') await chrome.storage.local.remove('key');
    if (message.type === 'ended') {
      const { session } = await chrome.storage.session.get('session');
      if (session?.id === message.id) await stop();
    }
    return status();
  }).then(respond, async error => respond({ ...await status(), error: error.message }));
  return true;
});

async function navigation(tabId, loading) {
  const session = await getSession();
  if (loading || tabId === session?.tabId) await stop(tabId);
}
chrome.tabs.onRemoved.addListener(tabId => enqueue(() => navigation(tabId, true)));
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading' || change.url) enqueue(() => navigation(tabId, change.status === 'loading'));
});
