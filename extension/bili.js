// Content scripts load isolated modules from the packaged extension only.
if (window.top === window && location.origin === 'https://www.bilibili.com') {
  import(chrome.runtime.getURL('bili-source.js')).then((module) => module.observePlayer());
}
