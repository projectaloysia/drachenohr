import { selectClip } from './selection.js';
import { decodeAudio, durationLabel, initDuration } from './duration.js';
import { setupSession } from './session.js';

const $ = id => document.getElementById(id);
const id = location.hash.slice(1);
const duration = $('seconds');
const review = $('review');
let info, selected, url, heartbeat, expiry, finished = false;
const attachAfterRecording = () => info.globalListening && !info.local && !info.clip && !review.checked;
initDuration(duration);
function describeChoice() {
  const seconds = Number(duration.value);
  const auto = attachAfterRecording();
  $('meter').max = seconds * 1000;
  $('choose').textContent = auto
    ? '选择标签页，录满 ' + durationLabel(seconds) + '后加入草稿'
    : '选择标签页，录制接下来 ' + durationLabel(seconds);
  $('privacy').textContent = 'Chrome 会请求画面和音频。扩展立即停止画面轨道，不读取画面。' +
    (auto ? '录满后自动加入原对话草稿，网站可能立即上传。消息由你发送。' : '录音后由你确认是否分享。');
}
duration.onchange = review.onchange = describeChoice;
const send = async (type, extra = {}) => {
  const result = await chrome.runtime.sendMessage({ target: 'listen', id, type, ...extra });
  if (!result || result.error) throw new Error(result?.error || '请求已关闭。');
  return result;
};
const cancel = new AbortController();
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
  $('approve').hidden = $('choose').hidden = $('grant').hidden = $('review-choice').hidden = true;
  $('privacy').hidden = true;
  $('deny').textContent = '关闭';
}
function preview(clip) {
  duration.hidden = true;
  $('length').hidden = false;
  $('length').textContent = durationLabel(clip.range.durationMs / 1000);
  const wav = decodeAudio(clip.data);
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
  return peak >= 8;
}

const remember = () => !$('remember').disabled && $('remember').checked;
function privacy() {
  const extended = remember();
  $('privacy').classList.toggle('extended', extended);
  $('privacy').textContent = extended
    ? '同一对话再次请求时将自动添加本次缓存的片段，网站可能立即上传。可在龙之耳扩展中撤销。'
    : (info.globalListening ? '全局唤听每次都需确认。' : '') +
      '添加附件后网站可能立即上传这段 ' + $('length').textContent + ' 的音频。龙之耳不会点击发送。';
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
  const seconds = Number(duration.value);
  if (Date.now() + (seconds + 15) * 1000 >= info.expires) {
    showError(new Error('请求即将过期，请关闭后重新发起，或选择更短的时长。'));
    return;
  }
  // Bind the consent shown on this click to this one chooser and recording.
  const auto = attachAfterRecording();
  duration.disabled = review.disabled = $('choose').disabled = true;
  $('error').hidden = true;
  try {
    selected = await selectClip(seconds, cancel.signal, ms => {
      $('meter').value = ms;
      $('time').textContent = (ms / 1000).toFixed(1) + ' / ' + seconds + ' 秒';
      if ($('choose').hidden) return;
      $('choose').hidden = $('review-choice').hidden = true;
      $('deny').textContent = '取消录制并关闭';
      $('heading').textContent = '正在录制所选标签页';
      $('detail').textContent = auto
        ? '保持标签页播放，录满后自动加入原对话草稿。现在取消不会添加附件。'
        : '保持标签页播放，录满后会自动停止。试听后由你决定是否添加到草稿。';
      $('title').textContent = '仅录音频';
    });
    if (finished || cancel.signal.aborted) return;
    $('title').textContent = '刚录制的片段';
    const audible = preview(selected);
    if (auto && audible) return attach();
    $('heading').textContent = '允许把这段声音交给 ChatGPT？';
    $('detail').textContent = '采集已停止。可先试听或下载，再决定是否添加附件。';
    $('deny').textContent = '拒绝并关闭';
    $('approve').hidden = false;
    privacy();
  } catch (err) {
    if (cancel.signal.aborted) return;
    $('heading').textContent = '选择一个标签页';
    duration.disabled = review.disabled = $('choose').disabled = $('choose').hidden = false;
    $('review-choice').hidden = !info.globalListening;
    $('deny').textContent = '拒绝并关闭';
    $('title').textContent = '尚未选择声音来源';
    $('detail').textContent = '请在选择器中选中正在播放的标签页，并勾选共享标签页音频。';
    $('meter').value = 0;
    $('time').textContent = '等待选择';
    describeChoice();
    showError(err.name === 'NotAllowedError' ? new Error('没有录制。可重新选择，或关闭请求。') : err);
  }
};
async function attach() {
  if (finished || cancel.signal.aborted) return;
  finish();
  $('audio').pause();
  $('heading').textContent = '正在添加附件…';
  $('detail').textContent = '正在核对原对话。消息由你发送。';
  try {
    await send('accept', { clip: selected, remember: remember() });
    $('heading').textContent = '请检查 ChatGPT 草稿';
    $('detail').textContent = '已尝试添加 WAV。请确认附件可用后自行发送。若网页不接受音频，可下载保存。';
  } catch (err) {
    $('heading').textContent = '未能确认交付';
    $('detail').textContent = '可以下载此片段，或在原对话重新请求。';
    showError(err);
  }
}
$('approve').onclick = e => { if (e.isTrusted) void attach(); };
try {
  info = await send('init');
  if (!info.sessionMode) {
    expiry = setTimeout(() => window.close(), Math.max(0, info.expires - Date.now()));
    $('deadline').textContent = new Date(info.expires).toLocaleTimeString('zh-CN', { hour12: false }) + ' 关闭';
  }
  heartbeat = setInterval(() => send('alive').catch(() => { if (!finished) window.close(); }), 12000);
  $('client').textContent = info.local ? '本机试听' : info.globalListening ? 'chatgpt.com · 全局唤听' : 'chatgpt.com';
  $('remember').checked = false;
  if (info.sessionMode) {
    setupSession({ id, send, signal: cancel.signal, showError });
  } else if (info.clip) {
    $('title').textContent = info.source || '已缓存的标签页';
    const label = durationLabel(info.clip.range.durationMs / 1000);
    $('heading').textContent = info.local ? '最近 ' + label : '允许分享刚才的 ' + label + ' 吗？';
    $('detail').textContent = info.local ? '此窗口只供试听和下载，不会添加到对话。'
      : (info.reason === 'assistant' ? '检测到新回复中的唤听标记。' : '你从 ChatGPT 网页发起了请求。') +
        '片段已按请求时刻保留。';
    preview(info.clip);
    if (info.local) {
      $('deny').textContent = '关闭';
    } else {
      $('grant').hidden = $('remember').disabled = info.globalListening || !info.canRemember;
      $('approve').hidden = false;
      privacy();
    }
  } else {
    $('heading').textContent = info.reason === 'assistant' ? 'ChatGPT 回复请求听音' : '选择一个标签页';
    $('detail').textContent = '没有完整的本地缓存。请在选择器中选中正在播放的标签页，并勾选共享标签页音频。';
    $('review-choice').hidden = !info.globalListening;
    describeChoice();
    duration.hidden = $('choose').hidden = false;
  }
} catch (err) {
  finish();
  $('heading').textContent = '无法读取请求';
  showError(err);
}
