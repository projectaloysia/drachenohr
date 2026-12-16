// Only loaded by Playwright on an isolated demo page. Supply the Chrome APIs
// that ordinary pages lack, using the real video's audio as the tab stream.
export function simulateTab() {
  const listeners = new Set();
  const tab = { id: 1, active: true, title: document.title };
  const storage = () => {
    const data = {};
    return {
      setAccessLevel() {},
      get: async key => ({ [key]: data[key] }),
      set: async values => Object.assign(data, values),
      remove: async key => delete data[key]
    };
  };
  let recording = false;
  const chrome = window.chrome;
  chrome.runtime = {
    getContexts: async () => recording ? [{}] : [],
    onMessage: {
      addListener: fn => listeners.add(fn),
      removeListener: fn => listeners.delete(fn)
    },
    sendMessage: message => new Promise(resolve => {
      const sender = message.type === 'clock' ? { tab } : {};
      let pending = false;
      for (const fn of [...listeners]) {
        if (fn(message, sender, resolve)) pending = true;
      }
      if (!pending) resolve();
    })
  };
  chrome.storage = { session: storage(), local: storage() };
  chrome.tabs = {
    get: async () => tab, query: async () => [tab],
    onRemoved: { addListener(fn) { window.closeTab = () => fn(tab.id); } },
    onUpdated: { addListener() {} },
    sendMessage: (_, message) => chrome.runtime.sendMessage(message)
  };
  chrome.action = { setBadgeText() {}, setBadgeBackgroundColor() {} };
  chrome.offscreen = {
    createDocument: async () => { recording = true; },
    closeDocument: async () => { recording = false; }
  };
  chrome.tabCapture = { getMediaStreamId: async () => 'demo' };
  chrome.scripting = { executeScript: async ({ func, args }) => func(...args) };
  navigator.mediaDevices.getUserMedia = async constraints => {
    if (constraints.video || constraints.audio.mandatory.chromeMediaSource !== 'tab' ||
        constraints.audio.mandatory.chromeMediaSourceId !== 'demo') throw new Error('Expected tab audio');
    const stream = document.querySelector('video').captureStream();
    return new MediaStream(stream.getAudioTracks());
  };
}
