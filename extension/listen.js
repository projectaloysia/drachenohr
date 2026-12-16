import { selectFive } from './selection.js';

const $ = id => document.getElementById(id);
const id = location.hash.slice(1);
const send = async (type, extra = {}) => {
  const result = await chrome.runtime.sendMessage({ target: 'listen', id, type, ...extra });
  if (!result || result.error) throw new Error(result?.error || '请求已关闭。');
  return result;
};
const cancel = new AbortController();
let info, selected, url, heartbeat, expiry, finished = false;
function stop() {
  clearInterval(heartbeat);
  clearTimeout(expiry);
  cancel.abort();
  if (url) URL.revokeObjectURL(url);
}
window.addEventListener('pagehide', stop, { once: true });
function showError(error) {
  $('error').textContent = error.message;
  $('error').hidden = false;
}
function finish() {
  finished = true;
  clearInterval(heartbeat);
  $('approve').hidden = $('choose').hidden = $('grant').hidden = true;
  $('privacy').hidden = true;
  $('deny').textContent = '关闭';
}
function preview(clip) {
  const wav = Uint8Array.from(atob(clip.data), char => char.charCodeAt(0));
  url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
  $('download').href = $('audio').src = url;
  $('download').download = 'Drachenohr-' + clip.range.endMs + '.wav';
  $('meter').hidden = true;
  const canvas = document.querySelector('canvas');
  canvas.hidden = $('download').hidden = $('audio').hidden = false;
  const samples = new Int16Array(wav.buffer, 44);
  const g = canvas.getContext('2d');
  let peak = 0;
  g.fillStyle = '#79f5cc';
  for (let x = 0; x < 136; x++) {
    let high = 0;
    for (let i = Math.floor(x * samples.length / 136); i < (x + 1) * samples.length / 136; i++)
      high = Math.max(high, Math.abs(samples[i]));
    peak = Math.max(peak, high);
    const half = Math.max(1, Math.round(Math.sqrt(high / 32768) * 36));
    g.fillRect(x * 5, 38 - half, 3, half * 2);
  }
  const time = t => new Date(t).toLocaleTimeString('zh-CN', { hour12: false });
  $('time').textContent = time(clip.range.startMs) + ' – ' + time(clip.range.endMs);
  if (peak < 8) showError(new Error('这段录音接近静音，请先试听。'));
}

function privacy() {
  const extended = $('remember').checked;
  $('privacy').classList.toggle('extended', extended);
  $('privacy').textContent = extended
    ? '同一对话再次请求时将自动添加本次缓存的片段，网站可能立即上传。可在龙之耳扩展中撤销。'
    : '添加附件后网站可能立即上传这 5 秒的声音。龙之耳不会点击发送。';
  $('approve').textContent = extended ? '允许本次观看，加入草稿' : '仅这一次，加入草稿';
}
$('remember').onchange = privacy;
$('deny').onclick = async () => {
  cancel.abort();
  if (!finished) await send('reject').catch(() => {});
  window.close();
};
$('choose').onclick = async e => {
  if (!e.isTrusted || finished) return;
  $('choose').disabled = true;
  $('error').hidden = true;
  try {
    selected = await selectFive(cancel.signal, ms => {
      $('heading').textContent = '正在录制所选标签页';
      $('title').textContent = '仅录音频 · 录满自动停止';
      $('meter').value = ms;
      $('time').textContent = (ms / 1000).toFixed(1) + ' / 5 秒';
    });
    if (finished || cancel.signal.aborted) return;
    $('heading').textContent = '允许把这段声音交给 ChatGPT？';
    $('detail').textContent = '采集已停止。可先试听或下载，再决定是否添加附件。';
    $('title').textContent = '刚录制的片段';
    preview(selected);
    $('choose').hidden = true;
    $('approve').hidden = false;
    privacy();
  } catch (err) {
    $('heading').textContent = '选择一个标签页';
    $('choose').disabled = false;
    $('meter').value = 0;
    $('time').textContent = '等待选择';
    showError(err.name === 'NotAllowedError' ? new Error('没有录制。可重新选择，或关闭请求。') : err);
  }
};
$('approve').onclick = async e => {
  if (!e.isTrusted || finished) return;
  finish();
  $('audio').pause();
  try {
    await send('accept', { clip: selected, remember: $('remember').checked });
    $('heading').textContent = '请检查 ChatGPT 草稿';
    $('detail').textContent = '已尝试添加 WAV。请确认附件可用后自行发送。若网页不接受音频，可下载保存。';
  } catch (err) {
    $('heading').textContent = '未能确认交付';
    $('detail').textContent = '可以下载此片段，或在原对话重新请求。';
    showError(err);
  }
};
try {
  info = await send('init');
  expiry = setTimeout(() => window.close(), Math.max(0, info.expires - Date.now()));
  heartbeat = setInterval(() => send('alive').catch(() => { if (!finished) window.close(); }), 12000);
  $('client').textContent = info.local ? '本机试听' : 'chatgpt.com';
  if (info.clip) {
    $('title').textContent = info.source || '已缓存的标签页';
    $('heading').textContent = info.local ? '最近五秒' : '允许分享刚才的五秒吗？';
    $('detail').textContent = info.local ? '此窗口只供试听和下载，不会添加到对话。'
      : (info.reason === 'assistant' ? '检测到新回复中的唤听标记。' : '你从 ChatGPT 网页发起了请求。') +
        '片段已按请求时刻保留。';
    preview(info.clip);
    if (info.local) {
      $('deny').textContent = '关闭';
    } else {
      $('grant').hidden = !info.canRemember;
      $('approve').hidden = false;
      privacy();
    }
  } else {
    $('heading').textContent = info.reason === 'assistant' ? 'ChatGPT 回复请求听音' : '选择一个标签页';
    $('detail').textContent = '没有完整的本地缓存。请在选择器中选中正在播放的标签页，并勾选共享标签页音频。';
    $('privacy').textContent = 'Chrome 会请求画面和音频。扩展立即停止画面轨道，不读取画面。录音后由你确认是否分享。';
    $('choose').hidden = false;
  }
} catch (err) {
  finish();
  $('heading').textContent = '无法读取请求';
  showError(err);
}
