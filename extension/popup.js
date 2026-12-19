import { durationLabel, DEFAULT_SECONDS } from './duration.js';

const $ = id => document.getElementById(id);

// Persistent page settings are independent of desktop capture permissions.
async function initPageSettings() {
  const local = chrome.storage?.local;
  if (!local) return;
  const names = ['globalListening', 'videoClips', 'videoOnly'];
  const enabled = (name, value) => name === 'videoOnly' ? value === true : value !== false;
  const master = $('globalListening');
  const video = $('videoClips');
  const videoOnly = $('videoOnly');
  const error = $('global-error');
  const saved = {};
  let saving = false;
  function sync() {
    master.checked = saved.globalListening;
    master.disabled = saving;
    // Show effective settings without overwriting the underlying preferences.
    video.checked = master.checked && saved.videoClips;
    video.disabled = saving || !master.checked;
    videoOnly.checked = video.checked && saved.videoOnly;
    videoOnly.disabled = saving || !video.checked;
  }
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const name of names) {
      if (changes[name]) saved[name] = enabled(name, changes[name].newValue);
    }
    if (names.every(name => name in saved)) sync();
  });
  try {
    const initial = await local.get(names);
    for (const name of names) saved[name] ??= enabled(name, initial[name]);
    sync();
  } catch {
    error.textContent = '无法读取声画设置，请重新打开扩展。';
    error.hidden = false;
    return;
  }
  for (const name of names) $(name).addEventListener('change', async () => {
    saving = true;
    master.disabled = video.disabled = videoOnly.disabled = true;
    error.hidden = true;
    const value = $(name).checked;
    try {
      await local.set({ [name]: value });
      saved[name] = value;
    } catch {
      error.textContent = '声画设置未保存，请重试。';
      error.hidden = false;
    } finally {
      saving = false;
      sync();
    }
  });
}
initPageSettings();

function setLimit(seconds) {
  $('limit').textContent = seconds;
  $('progress').max = seconds * 1000;
  $('preview').textContent = '试听最近 ' + durationLabel(seconds);
}
const share = $('share');
const key = $('key');
const manual = $('manual');
// Native APIs can be hidden before the first request for this optional permission.
const supportsNative = !!chrome.permissions?.request &&
  chrome.runtime.getManifest().optional_permissions?.includes('nativeMessaging') &&
  (await chrome.runtime.getPlatformInfo()).os === 'win';
manual.checked = !supportsNative;
$('mode').hidden = !supportsNative;
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

let status;
let changingKey = false;
let busy = false;
let requestId = 0;
let timer;

function updatePairing() {
  const saved = status?.paired;
  const needsKey = share.checked && manual.checked && (!saved || changingKey);
  $('pairing').hidden = !share.checked;
  $('entry').hidden = !needsKey;
  $('saved').hidden = !saved || !manual.checked;
  $('auto').hidden = manual.checked;
  $('change').textContent = changingKey ? '取消更换' : '更换';
  key.disabled = !needsKey;
  key.required = needsKey;
  if (!needsKey) key.value = '';
}

function playerTime(seconds) {
  if (!Number.isFinite(seconds)) return '播放器时间未知';
  const minutes = Math.floor(seconds / 60);
  const pad = value => String(value).padStart(2, '0');
  const hours = minutes >= 60 ? Math.floor(minutes / 60) + ':' : '';
  return '播放 ' + hours + pad(minutes % 60) + ':' + pad(Math.floor(seconds % 60));
}

function showError(message) {
  $('error').hidden = !message;
  $('error').textContent = message || '';
}

function render(next) {
  if (status?.active !== next.active || !next.paired) changingKey = false;
  // Consent is per capture. Never carry it over when a session ends.
  if (next.active || status?.active) {
    share.checked = false;
    key.value = '';
  }
  const { active, paused, connection, bufferedMs = 0 } = next;
  $('settings').hidden = active;
  if (active && !status?.active) $('desktop').open = true;
  if (!active && !$('sample').hidden) {
    $('sample').pause();
    $('sample').removeAttribute('src');
    $('sample').load();
    $('sample').hidden = true;
  }
  $('session').hidden = !active;
  status = next;
  $('title').textContent = active ? next.tabTitle || '采集中的标签页' : tab?.title || '当前标签页';
  $('title').title = $('title').textContent;
  $('state').textContent = active ? (paused ? '播放暂停' : '采集中')
    : chrome.runtime.getManifest ? 'v' + chrome.runtime.getManifest().version : '桌面缓存关闭';
  $('state').classList.toggle('live', active);
  $('state').classList.toggle('paused', active && paused);
  setLimit(active ? next.seconds : DEFAULT_SECONDS);
  $('progress').value = active ? bufferedMs : 0;
  $('duration').textContent = (Math.floor($('progress').value / 100) / 10).toFixed(1);
  $('clock').textContent = active ? playerTime(next.mediaTime) : '等待开始';
  updatePairing();

  if (active) {
    const connected = connection === 'connected';
    $('connection').classList.toggle('warning', next.share && !connected);
    $('connection').textContent = !next.share ? '仅本地缓存'
      : connected ? '已连接本地 MCP 服务'
      : connection === 'error' ? '连接失败' : '正在连接本地 MCP 客户端…';
    $('scope').textContent = !next.share ? '未向桌面客户端共享。'
      : connected ? '客户端可按需读取最近 ' + durationLabel(next.seconds) + '，并可能发送给远程模型。'
      : '请检查 MCP 服务是否已启动。停止采集后可更换配对码。';
  }
}

async function request(type, options = {}) {
  // Ignore any pending poll when the user starts or stops capture.
  const id = ++requestId;
  clearTimeout(timer);
  const action = type !== 'status';
  if (action) {
    busy = true;
    showError('');
    for (const button of document.querySelectorAll('button')) button.disabled = true;
  }
  try {
    if (type === 'start' && options.native) {
      const allowed = await chrome.permissions.request({ permissions: ['nativeMessaging'] });
      if (!allowed) throw new Error('未允许连接本机应用。可以取消勾选 MCP，继续使用网页版。');
    }
    const next = await chrome.runtime.sendMessage({ target: 'worker', type, ...options });
    if (id !== requestId) return;
    if (!next) throw new Error('无法读取采集状态，请重新打开扩展。');
    if (next.error) showError(next.error);
    if (type === 'preview' && next.data) {
      $('sample').src = 'data:audio/wav;base64,' + next.data;
      $('sample').hidden = false;
    }
    if (typeof next.active === 'boolean') render(next);
  } catch (error) {
    if (id === requestId) showError(error.message);
  } finally {
    if (id === requestId) {
      busy = false;
      for (const button of document.querySelectorAll('button')) button.disabled = false;
      $('start').disabled = !status || !tab;
      $('preview').disabled = !(status?.active && status.bufferedMs >= status.seconds * 1000);
      timer = setTimeout(() => request('status'), 500);
    }
  }
}

share.addEventListener('change', () => {
  changingKey = false;
  updatePairing();
});
manual.addEventListener('change', () => { changingKey = false; updatePairing(); });
$('preview').addEventListener('click', () => request('preview'));
key.addEventListener('input', () => { key.value = key.value.trim(); });
$('change').addEventListener('click', () => {
  changingKey = !changingKey;
  updatePairing();
  if (changingKey) key.focus();
});
$('forget').addEventListener('click', () => request('forget'));
$('stop').addEventListener('click', () => request('stop'));
$('settings').addEventListener('submit', event => {
  event.preventDefault();
  if (!busy && tab) request('start', {
    tabId: tab.id, seconds: DEFAULT_SECONDS,
    share: share.checked,
    native: share.checked && !manual.checked,
    key: key.disabled ? '' : key.value
  });
});
request('status');
