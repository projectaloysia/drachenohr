const $ = id => document.getElementById(id);
const share = $('share');
const key = $('key');
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

let status;
let changingKey = false;
let busy = false;
let requestId = 0;
let timer;

function updatePairing() {
  const saved = status?.paired;
  const needsKey = share.checked && (!saved || changingKey);
  $('pairing').hidden = !share.checked;
  $('entry').hidden = !needsKey;
  $('saved').hidden = !saved;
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
  $('settings').hidden = active;
  $('session').hidden = !active;
  $('title').textContent = active ? next.tabTitle || '采集中的标签页' : tab?.title || '当前标签页';
  $('title').title = $('title').textContent;
  $('state').textContent = !active ? '未采集' : paused ? '播放暂停' : '采集中';
  $('state').classList.toggle('live', active);
  $('state').classList.toggle('paused', active && paused);
  $('progress').value = active ? bufferedMs : 0;
  $('duration').textContent = (Math.floor($('progress').value / 100) / 10).toFixed(1);
  $('clock').textContent = active ? playerTime(next.mediaTime) : '等待开始';
  updatePairing();

  if (active) {
    const connected = connection === 'connected';
    $('connection').classList.toggle('warning', next.share && !connected);
    $('connection').textContent = !next.share ? '仅本地缓存'
      : connected ? '已连接本地 MCP 客户端'
      : connection === 'error' ? '连接失败' : '正在连接本地 MCP 客户端…';
    $('scope').textContent = !next.share ? '客户端无法读取本次音频。'
      : connected ? '客户端可按需读取最近 5 秒，并可能发送给远程模型。'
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
      timer = setTimeout(() => request('status'), 500);
    }
  }
}

share.addEventListener('change', () => {
  changingKey = false;
  updatePairing();
});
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
    tabId: tab.id,
    share: share.checked,
    key: key.disabled ? '' : key.value
  });
});
request('status');
