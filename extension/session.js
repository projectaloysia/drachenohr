import { startRecording } from './selection.js';
import { decodeAudio } from './duration.js';

const $ = id => document.getElementById(id);
const lengthText = ms => (ms / 1000).toFixed(2) + ' 秒';

export function setupSession({ id, send, signal, showError }) {
  const choose = $('choose');
  const review = $('confirmEach');
  const extract = $('sessionExtract');
  const tail = $('tail');
  const meter = $('meter');
  let recorder, waiting, url;
  let busy = false, stopped = false, ready = false, allowExtract = false;

  $('heading').textContent = '允许本对话按需录音？';
  $('detail').textContent = '选择 Chrome 标签页并共享音频。请在结束时停止录音。只保留最近 5 分钟，停止后仍可提取。';
  $('title').textContent = '等待选择标签页';
  $('time').textContent = '按需录音不限时';
  $('deadline').textContent = '关窗清空';
  meter.max = 300_000;
  $('confirm-choice').hidden = choose.hidden = false;
  function describe() {
    choose.textContent = review.checked ? '选择标签页并开始录音' : '选择标签页，允许本对话按需提取';
    $('privacy').textContent = '仅保留音频，不读取画面。' + (review.checked
      ? '收到提取请求时会先等你确认。'
      : '本次会话内，助手可以多次提取并自动加入原对话草稿。') +
      '网站可能立即上传附件，消息由你发送。';
  }
  describe();
  review.onchange = describe;

  function progress(ms) {
    meter.value = ms;
    $('time').textContent = '已缓存 ' + lengthText(ms);
    extract.disabled = !ready || busy || ms < 1;
  }
  function didStop() {
    if (stopped || signal.aborted) return;
    stopped = true;
    $('sessionStop').disabled = true;
    $('heading').textContent = '已停止 · 可继续提取';
    $('title').textContent = '已保留最后一段录音';
    if (recorder) progress(recorder.bufferedMs);
    if (ready) send('stopped').catch(showError);
  }
  function download(clip) {
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(new Blob([decodeAudio(clip.data)], { type: 'audio/wav' }));
    $('download').href = url;
    $('download').download = 'Drachenohr-' + clip.range.endMs + '.wav';
    $('download').hidden = false;
  }
  function pending(clip) {
    waiting = clip;
    tail.disabled = !!clip;
    $('skip').hidden = !clip;
    extract.textContent = clip ? '允许提取 ' + lengthText(clip.range.durationMs) + ' 并加入草稿' : '提取并加入草稿';
  }
  async function take(command) {
    if (!ready || signal.aborted || busy || (command && waiting)) return;
    $('error').hidden = true;
    try {
      if (!command && !waiting && !tail.reportValidity()) return;
      const seconds = command ? command.seconds : tail.value ? tail.valueAsNumber : undefined;
      const clip = waiting || recorder.extract(seconds);
      if (!clip) throw new Error('还没有录到声音，请稍后再试。');
      download(clip);
      if (command && (!allowExtract || !command.allowExtract)) {
        pending(clip);
        $('detail').textContent = '本对话请求提取，已保留请求时刻的片段。请确认是否加入草稿。';
        return;
      }
      busy = extract.disabled = true;
      pending(null);
      $('detail').textContent = '正在核对原对话…';
      const approval = command ? { requestId: command.requestId } : { manual: true };
      await send('extract', { ...approval, clip });
      $('detail').textContent = '已尝试添加 ' + lengthText(clip.range.durationMs) + '，请检查原对话草稿。消息由你发送。';
    } catch (error) {
      $('detail').textContent = '未能添加录音。已提取的片段可在此下载。';
      showError(error);
    } finally {
      busy = false;
      progress(recorder.bufferedMs);
    }
  }

  choose.onclick = async e => {
    if (!e.isTrusted || signal.aborted || recorder) return;
    $('error').hidden = true;
    review.disabled = choose.disabled = true;
    allowExtract = !review.checked;
    try {
      recorder = await startRecording(signal, progress, didStop);
      if (signal.aborted) return;
      await send('started', { allowExtract });
      ready = true;
      if (stopped) await send('stopped');
      else {
        $('heading').textContent = '正在录音';
        $('title').textContent = '不限时录音 · 保留最近 5 分钟';
      }
      $('detail').textContent = '提取不会中断录音。留空提取全部缓存，或填写最近 1 至 300 秒。停止不会添加附件。';
      $('confirm-choice').hidden = choose.hidden = true;
      $('deny').textContent = '关闭并清空';
      $('controls').hidden = false;
      progress(recorder.bufferedMs);
    } catch (error) {
      if (recorder) {
        recorder.stop();
        window.close();
        return;
      }
      choose.disabled = review.disabled = false;
      showError(error.name === 'NotAllowedError' ? new Error('未开始录音。可以重新选择。') : error);
    }
  };
  $('skip').onclick = () => {
    pending(null);
    $('detail').textContent = '已忽略本次提取，未添加附件。';
  };
  extract.onclick = e => { if (e.isTrusted) void take(); };
  $('sessionStop').onclick = e => { if (e.isTrusted) recorder?.stop(); };

  // The service worker serializes incoming messages. Acknowledge before the
  // follow-up extraction or stop notification enters the same queue.
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab || message?.target !== 'session' ||
        message.id !== id || !ready || signal.aborted) return;
    if (message.type === 'stop') {
      reply({ ok: true });
      recorder.stop();
    } else if (message.type === 'extract' && message.requestId) {
      if (busy || waiting) return reply({ error: '请先处理上一次提取。' });
      reply({ ok: true });
      void take(message);
    }
  });
  signal.addEventListener('abort', () => {
    waiting = null;
    if (url) URL.revokeObjectURL(url);
  }, { once: true });
}
