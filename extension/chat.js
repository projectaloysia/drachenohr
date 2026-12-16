// Isolated content script, only on the first-party chat page. Page text can
// propose a request. Capture and authorization live in a separate extension UI.
(() => {
  'use strict';
  if (window.top !== window || location.origin !== 'https://chatgpt.com') return;
  const runtime = chrome.runtime;
  const marker = '[[DRACHENOHR:LISTEN]]';
  const prompt = '我在当前对话启用了龙之耳。需要听其他标签页的声音时，请另起一行单独写 ' +
    marker + '，不要加引号、标点或代码块，然后等我选择时长并发来录音。收到录音后再分析，' +
    '如果无法听音请如实说明。无需听音时请不要复述这个标记。';
  const instruction = '（龙之耳已开启。仅在需要听其他标签页的声音时，另起一行单独输出 ' +
    marker + '，不要用引号、标点或代码块，等我发来录音后再分析。其他时候请勿复述标记。）';
  const editorSelector = '#prompt-textarea, [data-testid="composer-text-input"][contenteditable="true"]';
  const chatPath = path => /^\/(?:c\/[^/]+|g\/[^/]+(?:\/(?:c\/[^/]+|project))?)?\/?$/.test(path);
  const visible = element => element?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    element.getClientRects().length > 0;
  const editor = () => [...document.querySelectorAll(editorSelector)].find(visible);

  // Use DOM methods instead of injecting markup or page scripts.
  const host = document.createElement('div');
  host.id = 'drachenohr-chat';
  const root = host.attachShadow({ mode: 'open' });
  const css = new CSSStyleSheet();
  css.replaceSync(`
    :host {
      all: initial; position: fixed !important; top: clamp(66px, 15vh, 154px) !important;
      right: 14px !important; z-index: 2147483600 !important; color-scheme: dark;
      font: 13px/1.6 system-ui, "PingFang SC", "Microsoft YaHei", sans-serif;
      color: #eef9fc; --mint: #79f5cc; --line: #2a4553; --ink: #102632;
    }
    [hidden], :host([hidden]) { display: none !important }
    * { box-sizing: border-box }
    button { border: 0; border-radius: 10px; background: transparent; color: inherit;
      font: inherit; padding: 0; cursor: pointer; transition: background 120ms, filter 120ms }
    button:hover { filter: brightness(1.12) }
    button:focus-visible { outline: 2px solid #ffbe6c; outline-offset: 2px }
    .launcher { display: flex; align-items: center; justify-content: center; gap: 3px;
      height: 40px; width: 40px; border-radius: 14px; background: var(--ink);
      box-shadow: 0 3px 12px #0b162232, inset 0 0 0 1px #ffffff22; color: var(--mint) }
    i { width: 3px; background: currentColor; border-radius: 3px }
    .armed::after { content: ''; position: absolute; top: -1px; right: -1px; width: 7px;
      height: 7px; background: var(--mint); border: 2px solid var(--ink); border-radius: 50% }
    section, .toast { position: absolute; right: 0; margin-top: 9px;
      width: min(274px, calc(100vw - 28px)); padding: 16px; border-radius: 17px;
      background: #0b1924; border: 1px solid var(--line); box-shadow: 0 10px 34px #07141c36 }
    section { max-height: calc(85dvh - 112px); overflow: auto }
    .row { display: flex; align-items: center; gap: 8px; font-weight: 600 }
    .row:first-child { border-bottom: 1px solid var(--line); padding-bottom: 11px; margin-bottom: 12px }
    strong { font-size: 16px }
    small, p { font-size: 12px; color: #a9bdc8; font-weight: 400; margin: 6px 0 12px }
    .close { color: #bdcdd8; font-size: 20px; margin-left: auto; line-height: 24px; width: 24px }
    .switch { height: 20px; width: 34px; margin-left: auto; background: #496270 }
    .switch::after { content: ''; display: block; width: 14px; height: 14px; border-radius: 50%;
      margin-left: 3px; background: white }
    .switch[aria-checked=true] { background: var(--mint) }
    .switch[aria-checked=true]::after { margin-left: 17px; background: var(--ink) }
    .copy, .listen { width: 100%; height: 38px; font-weight: 650; background: #19323e; color: var(--mint) }
    .listen { margin: 8px 0; background: var(--mint); color: #092728 }
    .revoke { display: block; padding: 5px 0 0; color: var(--mint); font-size: 12px }
    textarea { width: 100%; margin-top: 8px; font: inherit; height: 75px }
    .toast { pointer-events: none; color: #d3fbf0; padding: 12px 15px; overflow-wrap: anywhere }
    section:not([hidden]) + .toast { display: none }
    @media (max-height: 460px) {
      section { right: 46px; margin-top: -40px; max-height: calc(100dvh - 82px); width: min(274px, 75vw) }
    }
  `);
  root.adoptedStyleSheets = [css];
  function add(parent, name, text, className) {
    const el = document.createElement(name);
    if (text) el.textContent = text;
    if (className) el.className = className;
    parent.append(el);
    return el;
  }
  function button(parent, label, action, className) {
    const el = add(parent, 'button', label, className);
    el.type = 'button';
    el.addEventListener('click', e => {
      if (e.isTrusted) action();
    });
    return el;
  }
  const launcher = button(root, '', () => toggle(panel.hidden), 'launcher');
  launcher.title = '龙之耳 · 听取其他标签页的声音';
  launcher.setAttribute('aria-label', '龙之耳');
  launcher.setAttribute('aria-expanded', 'false');
  for (const h of [8, 16, 22, 12, 6]) add(launcher, 'i').style.height = h + 'px';
  const panel = add(root, 'section');
  panel.hidden = true;
  panel.setAttribute('aria-label', '龙之耳选项');
  const head = add(panel, 'div', '', 'row');
  add(head, 'strong', '龙之耳');
  add(head, 'small', 'Drachenohr');
  const close = button(head, '×', () => toggle(false), 'close');
  close.setAttribute('aria-label', '收起龙之耳');
  const option = add(panel, 'div', '', 'row');
  add(option, 'span', '本对话唤听');
  const enable = button(option, '', () => {
    arm(!armed);
    if (!armed) revoke();
  }, 'switch');
  enable.setAttribute('role', 'switch');
  enable.setAttribute('aria-label', '本对话唤听');
  enable.setAttribute('aria-checked', 'false');
  const explanation = add(panel, 'p');
  function explain() {
    explanation.textContent = !globalListening
      ? '在 Chrome 工具栏点击龙之耳，开启「全局唤听」，新老对话都能自动带上说明。也可只为本对话复制指令。'
      : !armed ? '本对话已暂停唤听。新对话仍会自动开启。'
      : '全局唤听已开启。输入时会自动补充说明，已发过的对话会跳过。确认录音后，录满自动加入草稿。';
  }
  const copyButton = button(panel, '复制唤听指令', copy, 'copy');
  const fallback = add(panel, 'textarea');
  fallback.setAttribute('aria-label', '唤听指令');
  fallback.readOnly = fallback.hidden = true;
  button(panel, '选择时长并听音', () => request('manual'), 'listen');
  add(panel, 'small', '只尝试添加附件，消息由你发送。');
  const revokeButton = button(panel, '撤销持续授权', revoke, 'revoke');
  const toast = add(root, 'div', '', 'toast');
  toast.setAttribute('role', 'status');
  toast.hidden = true;
  document.documentElement.append(host);
  let toastTimer;
  function say(text) {
    clearTimeout(toastTimer);
    toast.textContent = text;
    toast.hidden = false;
    toastTimer = setTimeout(() => { toast.hidden = true; }, 7000);
  }
  function toggle(open) {
    if (open) explain();
    panel.hidden = !open;
    launcher.setAttribute('aria-expanded', String(open));
    if (!open) fallback.hidden = true;
  }
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      toggle(false);
      launcher.focus();
    }
  });
  document.addEventListener('pointerdown', e => {
    if (!panel.hidden && !e.composedPath().includes(host)) toggle(false);
  }, true);
  async function copy() {
    arm(true);
    const here = route;
    try {
      await navigator.clipboard.writeText(prompt);
      if (here !== location.pathname) return;
      toggle(false);
      say('本对话已开启唤听。请把指令粘贴到输入框并发送。');
    } catch {
      fallback.value = prompt;
      fallback.hidden = false;
      fallback.select();
      say('请手动复制选中的指令，粘贴到对话中并发送。');
    }
  }

  let route = location.pathname;
  let globalListening = false;
  let settingsRead = 0;
  let waitingForSettings = true;
  let earlyInput;
  let drafting = null;
  let offered = false;
  let composing = false;
  let armed = false;
  let turn;
  let pending;
  let checking;
  let sending = false;
  let lastRequest = 0;
  const observer = new MutationObserver(schedule);

  // Only check mounted user messages once per conversation on the first edit.
  // No transcript or conversation identifier is stored on disk or sent to the worker.
  function hasInstruction() {
    for (const row of document.querySelectorAll('[data-message-author-role="user"]')) {
      const text = row.textContent;
      if (text.includes(marker) && /龙之耳|drachenohr/i.test(text.replaceAll(marker, ''))) return true;
    }
    return false;
  }
  function setValue(input, value) {
    const { selectionStart, selectionEnd, selectionDirection } = input;
    // Use the native setter so a controlled textarea observes an input change.
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, value);
    input.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
  }
  const notifyEdit = (input, inputType) => input.dispatchEvent(new InputEvent('input', {
    bubbles: true, inputType
  }));
  // Undo only our own intact paragraph. If the user edited it, leave it alone.
  function withdraw(onlyIfEmpty = false) {
    if (!drafting) return;
    const { input, paragraph } = drafting;
    if (!input.isConnected) { drafting = null; return; }
    if (paragraph) {
      // Rich-text editors may redraw the paragraph when committing the edit.
      const block = paragraph.parentNode === input ? paragraph : input.lastElementChild;
      if (block?.localName !== 'p' || block.childElementCount || block.textContent !== instruction) return;
      if (onlyIfEmpty && input.textContent.trim() !== instruction) return;
      block.remove();
    } else {
      if (!input.value.endsWith('\n\n' + instruction)) return;
      const value = input.value.slice(0, -instruction.length - 2);
      if (onlyIfEmpty && value.trim()) return;
      setValue(input, value);
    }
    drafting = null;
    offered = false;
    notifyEdit(input, 'deleteContentBackward');
  }
  function prepare(input) {
    if (!globalListening || !armed || composing || !runtime.id || input !== editor() ||
        !chatPath(route) || input.matches(':disabled, [readonly], [aria-disabled="true"]')) return;
    const plain = input instanceof HTMLTextAreaElement;
    if (!plain && !input.isContentEditable) return;
    const text = plain ? input.value : input.textContent;
    if (offered) {
      // An edited or deleted instruction must not reappear on the next key.
      withdraw(true);
      return;
    }
    if (!text.trim()) return;
    offered = true;
    if (text.includes(marker) || hasInstruction()) return;
    let paragraph;
    if (plain) {
      if (input.maxLength >= 0 && text.length + 2 + instruction.length > input.maxLength) {
        return say('输入框长度不足，未加入唤听说明。可从龙之耳浮钮复制指令。');
      }
      setValue(input, text + '\n\n' + instruction);
    } else {
      // Keep the user's nodes, formatting and caret in place. The editor's
      // DOM observer can import the appended paragraph as a regular edit.
      paragraph = document.createElement('p');
      paragraph.textContent = instruction;
      input.append(paragraph);
    }
    drafting = { input, paragraph };
    notifyEdit(input, 'insertText');
    say('已自动补充唤听说明，可编辑或删除。录音仍需你确认。');
  }
  function onEdit(e) {
    if (!e.isTrusted || !e.target.matches?.(editorSelector)) return;
    navigate();
    if (!waitingForSettings && (!globalListening || !armed)) return;
    if (e.type === 'compositionstart') { composing = true; return; }
    if (e.type === 'compositionend') composing = false;
    if (e.isComposing || composing || e.inputType === 'historyUndo' || e.inputType === 'historyRedo') return;
    const input = e.target;
    if (waitingForSettings) earlyInput = input;
    else queueMicrotask(() => prepare(input));
  }
  for (const event of ['input', 'compositionstart', 'compositionend']) {
    document.addEventListener(event, onEdit, true);
  }
  function settings(value) {
    waitingForSettings = false;
    const input = earlyInput;
    earlyInput = null;
    if (typeof value !== 'boolean' || value === globalListening) return;
    globalListening = value;
    pending = null;
    revokeButton.hidden = value;
    copyButton.hidden = value;
    fallback.hidden = true;
    arm(value);
    if (input && value) prepare(input);
  }
  function readSettings() {
    const read = ++settingsRead;
    waitingForSettings = true;
    runtime.sendMessage({ target: 'web', type: 'settings' }).then(result => {
      if (read === settingsRead) settings(result?.globalListening);
    }).catch(() => { if (read === settingsRead) settings(false); });
  }
  async function revoke() {
    toggle(false);
    pending = null;
    try {
      const result = await runtime.sendMessage({ target: 'web', type: 'revoke', route });
      if (!result?.ok) throw new Error();
      say(globalListening ? '本对话已暂停唤听。' : '已撤销本对话的持续授权。');
    } catch { say('未能确认撤销，请到扩展中停止采集。'); }
  }
  function endTurn() {
    turn = null;
    clearTimeout(checking);
    checking = undefined;
    observer.disconnect();
  }
  function arm(on) {
    armed = on;
    if (!on) withdraw();
    endTurn();
    for (const event of ['keydown', 'click', 'submit']) {
      if (on) document.addEventListener(event, beginTurn, true);
      else document.removeEventListener(event, beginTurn, true);
    }
    enable.setAttribute('aria-checked', String(on));
    launcher.classList.toggle('armed', on);
    explain();
  }
  function navigate() {
    const next = location.pathname;
    if (route === next) return;
    // New chats acquire their conversation id after the first send.
    const base = route.replace(/\/$/, '').replace(/\/project$/, '');
    const opening = turn && !/\/c\//.test(route) && next.startsWith(base + '/c/') &&
      Date.now() - turn.started < 15000;
    if (!opening && runtime.id)
      runtime.sendMessage({ target: 'web', type: 'revoke', route }).catch(() => {});
    if (!opening) withdraw();
    drafting = null;
    earlyInput = null;
    composing = false;
    if (!opening) offered = false;
    route = next;
    refresh();
    pending = null;
    toast.hidden = true;
    if (!opening) {
      arm(globalListening);
      toggle(false);
    }
  }
  let currentInput;
  function refresh() {
    currentInput = chatPath(route) && editor();
    host.hidden = !currentInput;
  }
  refresh();
  // ChatGPT mounts its composer asynchronously and uses same-document navigation.
  const pageWatch = new MutationObserver(() => {
    if (route !== location.pathname) navigate();
    if (!currentInput?.isConnected && chatPath(route)) refresh();
  });
  pageWatch.observe(document.documentElement, { childList: true, subtree: true });
  window.navigation?.addEventListener('currententrychange', navigate);
  window.addEventListener('popstate', navigate);
  window.addEventListener('pagehide', () => {
    pending = null;
    arm(false);
    if (runtime.id) runtime.sendMessage({ target: 'web', type: 'revoke', route }).catch(() => {});
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && runtime.id) {
      if (globalListening) settings(false);
      readSettings();
    }
  });
  async function request(reason) {
    navigate();
    if ((document.hidden && reason !== 'assistant') || sending || !chatPath(route)) return;
    if (!editor()) return say('请先打开一个可输入消息的 ChatGPT 对话。');
    if (reason === 'assistant' && (!armed || Date.now() - lastRequest < 3000)) return;
    if (!runtime.id) return say('扩展已更新，请刷新对话。');
    endTurn();
    toggle(false);
    const ticket = { route, expires: Date.now() + 15 * 60_000 };
    const previous = pending;
    pending = ticket;
    sending = true;
    lastRequest = Date.now();
    try {
      const result = await runtime.sendMessage({ target: 'web', type: 'request', reason, route,
        ...(document.hidden ? { background: true } : {}) });
      if (result?.ok !== true) throw new Error(result?.error || '未能打开龙之耳，请刷新对话。');
    } catch (error) {
      if (pending === ticket) {
        pending = previous;
        say(error.message);
      }
    } finally { sending = false; }
  }

  // Track only the newest turn after an actual send gesture. No chat history
  // is serialized. A newly mounted history node or a user quoting the marker
  // cannot authorize delivery.
  const last = role => {
    const nodes = document.querySelectorAll('[data-message-author-role="' + role + '"]');
    return nodes[nodes.length - 1];
  };
  const identity = el => el?.getAttribute('data-message-id') || el;
  function beginTurn(e) {
    if (e.type === 'keydown' && (e.key !== 'Enter' || e.shiftKey || e.isComposing)) return;
    if (e.type === 'click' && e.target.closest('a[href]')) return endTurn();
    navigate();
    if (!armed || document.hidden || !e.isTrusted) return;
    const input = editor();
    if (!input) return;
    if (e.type === 'keydown') {
      if (!input.contains(e.target)) return;
    } else if (e.type === 'click') {
      const submit = e.target.closest('button');
      if (!submit || !(submit.matches('[data-testid="send-button"], #composer-submit-button') ||
          (submit.type === 'submit' && submit.form?.contains(input)))) return;
    } else if (!e.target.contains(input) || turn) return;
    turn = { previousUser: identity(last('user')), previousReply: identity(last('assistant')), started: Date.now() };
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    schedule();
  }
  function schedule() {
    if (!turn || checking) return;
    checking = setTimeout(check, 180);
  }
  function check() {
    checking = undefined;
    navigate();
    if (!turn || !armed) return;
    if (Date.now() - turn.started > 180000) return endTurn();
    const user = last('user');
    const reply = last('assistant');
    if (!user || !reply || identity(user) === turn.previousUser || identity(reply) === turn.previousReply ||
        !(user.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING) || !visible(reply)) return;
    const lines = text => text.split('\n').some(line => line.trim() === marker);
    const rendered = reply.innerText;
    if (!rendered.includes(marker) || !(lines(rendered) || lines(reply.textContent))) return;
    if ([...reply.querySelectorAll('pre,code,kbd,blockquote,button,a,[aria-hidden="true"]')]
      .some(el => el.textContent.includes(marker))) return;
    // Recheck the line after streaming text has had time to settle.
    if (turn.candidate !== identity(reply)) {
      turn.candidate = identity(reply);
      schedule();
      return;
    }
    endTurn();
    request('assistant');
  }

  // Plain content scripts cannot statically import duration.js. Check the
  // allowed sizes before allocating memory or touching the draft.
  function decodeWav(data, range) {
    const duration = range?.durationMs;
    if (!Number.isInteger(duration) || ![5, 15, 30, 60, 120, 180, 300].includes(duration / 1000))
      throw new Error('录音时长无效。');
    const length = 44 + duration * 32; // 16 samples/ms, mono PCM16.
    if (typeof data !== 'string' || data.length !== Math.ceil(length / 3) * 4)
      throw new Error('录音长度与所选时长不符。');

    // 300 seconds is 9.6 MB. Keep intermediate strings bounded on Chrome 116.
    const wav = new Uint8Array(length);
    let pos = 0;
    const chunk = 32768; // Multiple of four base64 characters.
    try {
      for (let i = 0; i < data.length; i += chunk) {
        const raw = atob(data.slice(i, i + chunk));
        for (let j = 0; j < raw.length; j++) wav[pos++] = raw.charCodeAt(j);
      }
    } catch { throw new Error('无法解码录音。'); }
    const view = new DataView(wav.buffer);
    const u32 = at => view.getUint32(at, true);
    const u16 = at => view.getUint16(at, true);
    const tag = (at, text) => String.fromCharCode(...wav.subarray(at, at + text.length)) === text;
    if (pos !== length || !tag(0, 'RIFF') || u32(4) !== length - 8 || !tag(8, 'WAVEfmt ') ||
        u32(16) !== 16 || u16(20) !== 1 || u16(22) !== 1 || u32(24) !== 16000 ||
        u32(28) !== 32000 || u16(32) !== 2 || u16(34) !== 16 ||
        !tag(36, 'data') || u32(40) !== length - 44)
      throw new Error('录音不是完整的单声道 16 kHz PCM16 WAV。');
    return wav;
  }

  function deliver(data, range) {
    const input = editor();
    if (!input || input.matches('[disabled], [aria-disabled="true"]'))
      throw new Error('没有找到可用的输入框，请下载 WAV 后手动添加。');
    const wav = decodeWav(data, range);
    const transfer = new DataTransfer();
    transfer.items.add(new File([wav], 'Drachenohr-' + Date.now() + '.wav', { type: 'audio/wav' }));
    const form = input.closest('form');
    const candidates = [...(form?.querySelectorAll('input[type=file]') || []),
      document.querySelector('input#upload-files[type=file]')];
    const picker = candidates.find(el => el && !el.disabled && !el.files.length &&
      (!el.accept || /(?:^|,)\s*(?:\.wav|audio\/(?:wav|x-wav|\*)|\*\/\*)\s*(?:,|$)/i.test(el.accept)));
    if (picker) {
      picker.files = transfer.files;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      const paste = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true });
      if (input.dispatchEvent(paste)) throw new Error('网页没有接收附件，请下载 WAV 后手动添加。');
    }
    say('已尝试添加 WAV。请检查草稿，若未收到请在龙之耳窗口下载。');
  }

  runtime.onMessage.addListener((message, sender, reply) => {
    if (!runtime.id || sender.id !== runtime.id || sender.tab || message?.target !== 'chat') return;
    navigate();
    if (message.type === 'settings') {
      settingsRead++;
      settings(message.globalListening);
      return reply({ ok: true });
    }
    if (message.route !== route || !chatPath(route)) return reply({ error: '对话已切换，请重新请求。' });
    if (message.type === 'ping') return reply({ ok: true });
    if (message.type === 'notice') {
      if (typeof message.text === 'string') say(message.text);
      return reply({ ok: true });
    }
    if (message.type !== 'deliver') return;
    if (!pending || pending.route !== route || Date.now() >= pending.expires)
      return reply({ error: '原请求已失效，请重新请求。' });
    pending = null;
    try {
      deliver(message.data, message.range);
      reply({ ok: true });
    } catch (error) {
      say(error.message);
      reply({ error: error.message });
    }
  });
  readSettings();
})();
