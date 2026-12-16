import { durationLabel, initDuration } from './duration.js';

const $ = id => document.getElementById(id);

// A persistent webpage preference, separate from per-capture permissions.
async function initGlobalListening() {
  const local = chrome.storage?.local;
  if (!local) return;
  const toggle = $('globalListening');
  const error = $('global-error');
  let saved;
  function sync(value) {
    saved = value === true;
    toggle.checked = saved;
  }
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes.globalListening) sync(changes.globalListening.newValue);
  });
  try {
    const { globalListening } = await local.get('globalListening');
    if (saved === undefined) sync(globalListening);
    toggle.disabled = false;
  } catch {
    error.textContent = '无法读取唤听设置，请重新打开扩展。';
    error.hidden = false;
    return;
  }
  toggle.addEventListener('change', async () => {
    toggle.disabled = true;
    error.hidden = true;
    try {
      await local.set({ globalListening: toggle.checked });
    } catch {
      toggle.checked = saved;
      error.textContent = '唤听设置未保存，请重试。';
      error.hidden = false;
    } finally {
      toggle.disabled = false;
    }
  });
}
initGlobalListening();

const duration = $('seconds');
initDuration(duration);
duration.onchange = () => setLimit(Number(duration.value));
function setLimit(seconds) {
  $('limit').textContent = seconds;
  $('progress').max = seconds * 1000;
  $('preview').textContent = '试听或下载最近 ' + durationLabel(seconds);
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

// Expose the difference between saving a preference and a live page being
// able to receive commands. Never send message text or tab titles here.
if (tab?.url?.startsWith('https://chatgpt.com/')) {
  const hint = $('web-hint');
  async function checkChat() {
    const result = await chrome.tabs.sendMessage(tab.id, { target: 'chat', type: 'availability' },
      { frameId: 0 }).catch(() => null);
    const status = !result ? '扩展尚未连接，请刷新对话页。'
      : !result.composer ? '未识别输入框，请打开可发消息的对话。'
      : result.armed ? '当前对话已连接，唤听已开启。'
      : $('globalListening').checked ? '本对话已暂停，请点网页声波按钮开启。'
      : '当前对话已连接，请开启全局唤听。';
    hint.textContent = 'v' + chrome.runtime.getManifest().version + ' · ' + status;
  }
  void checkChat();
  setInterval(checkChat, 1500);
}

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
  status = next;
  const { active, paused, connection, bufferedMs = 0 } = next;
  $('revoke').hidden = !next.webUntil;
  if (next.webUntil) $('revoke').textContent = '撤销网页持续授权 · 剩余 ' +
    Math.ceil((next.webUntil - Date.now()) / 60000) + ' 分钟';
  $('settings').hidden = active;
  $('session').hidden = !active;
  $('title').textContent = active ? next.tabTitle || '采集中的标签页' : tab?.title || '当前标签页';
  $('title').title = $('title').textContent;
  $('state').textContent = !active ? '未采集' : paused ? '播放暂停' : '采集中';
  $('state').classList.toggle('live', active);
  $('state').classList.toggle('paused', active && paused);
  setLimit(active ? next.seconds : Number(duration.value));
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
    $('scope').textContent = !next.share ? '未向桌面客户端共享。网页授权单独管理。'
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
    if (typeof next.active === 'boolean') render(next);
  } catch (error) {
    if (id === requestId) showError(error.message);
  } finally {
    if (id === requestId) {
      busy = false;
      for (const button of document.querySelectorAll('button')) button.disabled = false;
      $('start').disabled = !status || !tab;
      duration.disabled = !!status?.active;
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
$('revoke').addEventListener('click', () => request('revokeWeb'));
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
    tabId: tab.id, seconds: Number(duration.value),
    share: share.checked,
    native: share.checked && !manual.checked,
    key: key.disabled ? '' : key.value
  });
});
request('status');
