import { DURATIONS, base64Length, isDuration } from './duration.js';

// A ChatGPT content script can ask for a dialog, never for raw samples.
// Only the extension-owned dialog with this request id can authorize delivery.
// Fixed clips have time for recording and review. On-demand sessions stay
// bound to the original dialog and conversation until explicitly invalidated.
const fixedLifetime = 15 * 60_000;
const origin = 'https://chatgpt.com';
const page = 'listen.html';
const expired = '请求已失效。请从当前对话重新发起。';
const maxSeconds = DURATIONS.at(-1);
const canRemember = r => !r.sessionMode && !r.globalListening && !!r.sessionId && !r.local &&
  /^\/(?:g\/[^/]+\/)?c\/[^/]+\/?$/.test(r.route);

function trustedPage(sender, extensionId) {
  if (!extensionId || sender?.id !== extensionId || sender.frameId !== 0 ||
      !sender.documentId || !Number.isInteger(sender.tab?.id) || sender.tab.id < 0 ||
      (sender.origin !== undefined && sender.origin !== origin)) return null;
  try {
    const original = new URL(sender.url);
    if (original.protocol !== 'https:' || original.origin !== origin) return null;
    // After pushState, Chrome can still report the initial page in sender.url.
    // Validate the document origin and use the tab for the current route.
    const current = sender.tab.url == null ? original : new URL(sender.tab.url);
    return current.protocol === 'https:' && current.origin === origin ? current : null;
  } catch { return null; }
}
export function trustedRequest(m, sender, extensionId) {
  const url = trustedPage(sender, extensionId);
  return !!url && m.type === 'request' &&
    [undefined, 'start', 'stop', 'extract'].includes(m.action) &&
    (m.reason === 'assistant' || (m.reason === 'manual' && sender.tab.active === true &&
      (m.action === undefined || m.action === 'start'))) &&
    (m.seconds === undefined || (m.action === 'extract' && Number.isInteger(m.seconds) &&
      m.seconds >= 1 && m.seconds <= maxSeconds)) &&
    url.pathname === m.route && /^\/(?:c\/[^/]+|g\/[^/]+(?:\/(?:c\/[^/]+|project))?)?\/?$/.test(m.route);
}

// Manual sessions include partial buffers. Use integer milliseconds throughout
// and check the PCM header without decoding the full 5-minute clip twice.
function validExtraction(clip, limit = maxSeconds) {
  const { startMs, endMs, durationMs: ms } = clip?.range || {};
  if (!Number.isInteger(ms) || ms < 1 || ms > limit * 1000 ||
      !Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) ||
      startMs < 0 || endMs - startMs !== ms) return false;
  const bytes = 44 + ms * 32;
  const padding = (3 - bytes % 3) % 3;
  const data = clip.data;
  if (typeof data !== 'string' || data.length !== Math.ceil(bytes / 3) * 4 ||
      !data.endsWith('='.repeat(padding)) || /[^A-Za-z0-9+/]/.test(data.slice(0, data.length - padding))) {
    return false;
  }
  const header = atob(data.slice(0, 60));
  const view = new DataView(Uint8Array.from(header, c => c.charCodeAt(0)).buffer);
  const u16 = i => view.getUint16(i, true);
  const u32 = i => view.getUint32(i, true);
  return header.startsWith('RIFF') && u32(4) === bytes - 8 && header.startsWith('WAVEfmt ', 8) &&
    u32(16) === 16 && u16(20) === 1 && u16(22) === 1 && u32(24) === 16000 &&
    u32(28) === 32000 && u16(32) === 2 && u16(34) === 16 &&
    header.startsWith('data', 36) && u32(40) === bytes - 44;
}

export function matches(grant, request, now) {
  return !!grant && canRemember(request) && grant.sessionId === request.sessionId &&
    grant.route === request.route && grant.documentId === request.documentId &&
    grant.tabId === request.tabId && now < grant.until;
}

export function createRequests(api, snapshot, getSession, time = Date.now) {
  let pending;
  let generation = 0;
  let lastAsk = -Infinity;
  const hasExpired = r => r.expires !== null && time() >= r.expires;
  const globalEnabled = async () => (await api.storage.local.get('globalListening')).globalListening === true;
  const send = (r, type, extra = {}) => api.tabs.sendMessage(r.tabId, {
    target: 'chat', type, route: r.route, ...(r.sessionMode ? { sessionMode: true } : {}), ...extra
  }, { documentId: r.documentId });
  const notice = (r, text, state) => send(r, 'notice', { text, ...(state ? { state } : {}) }).catch(() => {});
  const clear = (r, close = false) => {
    if (!r || pending !== r) return;
    pending = undefined;
    if (r.timer != null) clearTimeout(r.timer);
    r.clip = undefined;
    if (r.sessionMode) void notice(r, '录音会话已关闭。', 'closed');
    if (close && r.windowId != null) api.windows.remove(r.windowId).catch(() => {});
  };
  const revokeGrant = () => api.storage.session.remove('webGrant');
  function revoke() {
    if (pending?.sessionMode) clear(pending, true);
    return revokeGrant();
  }
  function settingsChanged() {
    // Invalidate immediately, including an automatic delivery awaiting a ping.
    generation++;
    if (pending && !pending.local) clear(pending, true);
    return revokeGrant();
  }
  async function activeGrant(id) {
    if (!id || await globalEnabled()) return null;
    const { webGrant } = await api.storage.session.get('webGrant');
    return webGrant?.sessionId === id && time() < webGrant.until ? webGrant : null;
  }

  async function checkSession(r) {
    if (await globalEnabled() !== r.globalListening || pending !== r) {
      clear(r, true);
      throw new Error(expired);
    }
  }

  async function forward(r, m, sender) {
    if (!r?.sessionMode || !r.state || r.tabId !== sender.tab.id ||
        r.documentId !== sender.documentId || r.route !== m.route) throw new Error(expired);
    await checkSession(r);
    const command = { target: 'session', id: r.id, type: m.action };
    if (m.action === 'stop') {
      if (r.state !== 'recording' || r.stopping) throw new Error('录音已停止或正在停止。');
      r.stopping = true;
    } else {
      command.requestId = crypto.randomUUID();
      command.allowExtract = r.allowExtract;
      if (m.seconds !== undefined) command.seconds = m.seconds;
      // Only the latest authorized proposal can produce one automatic result.
      r.extraction = r.allowExtract ? command : null;
    }
    const failed = () => {
      if (pending !== r) return;
      if (command.type === 'stop') r.stopping = false;
      if (r.extraction === command) r.extraction = null;
      void notice(r, '无法转达请求，请在录音窗口中操作。');
    };
    // listen.html is an extension page, not a tab content script. It checks
    // this session id and posts its result back through the same worker queue.
    api.runtime.sendMessage(command).then(reply => {
      if (!reply?.ok) return failed();
      if (pending === r && command.type === 'extract' && !r.allowExtract) {
        void notice(r, '请在龙之耳录音窗中确认或忽略这次提取。', 'review');
        api.windows.update(r.windowId, { focused: true }).catch(() => {});
      }
    }, failed);
    return { ok: true };
  }

  async function deliver(r, clip, remember) {
    if (pending !== r || hasExpired(r) || r.local) throw new Error(expired);
    let result;
    try {
      if (r.sessionId && (await getSession())?.id !== r.sessionId) throw new Error(expired);
      const ready = await send(r, 'ping');
      if (!ready?.ok || (await globalEnabled()) !== r.globalListening ||
          pending !== r || hasExpired(r)) throw new Error(expired);
      // An extraction consumes its own ticket, not the recording session.
      if (!r.sessionMode) clear(r);
      result = await send(r, 'deliver', { data: clip.data, range: clip.range });
    } catch {
      if (!r.sessionMode) clear(r);
      throw new Error('原请求已失效或对话已切换，未能交付。可在此下载 WAV。');
    }
    if (!result?.ok) throw new Error(result?.error || '请下载 WAV 后手动添加。');
    if (remember && canRemember(r) && !await globalEnabled() && r.generation === generation) {
      const { sessionId, tabId, route, documentId } = r;
      await api.storage.session.set({ webGrant: {
        sessionId, tabId, route, documentId, until: time() + 10 * 60_000
      } });
      if (r.generation !== generation) await revokeGrant();
    }
    return { ok: true };
  }

  async function open(m, sender, issued = generation) {
    const local = !sender && !m.type;
    if (m.type === 'settings' && trustedPage(sender, api.runtime.id)) {
      return { globalListening: await globalEnabled() };
    }
    if (m.type === 'revoke' && trustedPage(sender, api.runtime.id)) {
      const { webGrant } = await api.storage.session.get('webGrant');
      if (webGrant?.documentId === sender.documentId && webGrant.tabId === sender.tab.id) await revokeGrant();
      if (pending?.documentId === sender.documentId && pending.tabId === sender.tab.id) clear(pending, true);
      return { ok: true };
    }
    if (!local && !trustedRequest(m, sender, api.runtime.id)) throw new Error('请求来源无效。');
    if (!local && issued !== generation) throw new Error(expired);
    if (pending && hasExpired(pending)) clear(pending, true);
    if (!local && (m.action === 'stop' || m.action === 'extract')) return forward(pending, m, sender);
    if (pending) throw new Error('请先处理已打开的龙之耳请求。');
    if (!local && time() - lastAsk < 3000) throw new Error('请求过于频繁，请稍后重试。');
    if (!local) lastAsk = time();
    const sessionMode = !local && m.action === 'start';
    const r = pending = {
      id: crypto.randomUUID(), local, generation, route: m.route, documentId: sender?.documentId,
      tabId: sender?.tab.id, reason: m.reason, sessionMode,
      expires: sessionMode ? null : time() + fixedLifetime
    };
    if (!sessionMode) r.timer = setTimeout(() => clear(r, true), fixedLifetime);
    try {
      r.globalListening = !local && await globalEnabled();
      if (r.sessionMode) await revokeGrant();
      const session = r.sessionMode ? null : await getSession();
      if (session) {
        // Freeze now. Deliberating over the dialog must not slide the selected clip.
        const clip = await snapshot(session.id);
        if (clip?.data) {
          r.clip = clip;
          r.sessionId = session.id;
          r.source = session.tabTitle;
        }
      }
      if (local && !r.clip) throw new Error('尚未缓存所选时长的完整音频。');
      if (pending !== r) throw new Error(expired);
      if (!local && !r.globalListening && !m.background && sender.tab.active && r.clip &&
          matches(await activeGrant(r.sessionId), r, time())) {
        return await deliver(r, r.clip, false);
      }
      const win = await api.windows.create({
        type: 'popup', focused: true, width: 458, height: r.sessionMode ? 700 : 610,
        url: api.runtime.getURL(page) + '#' + r.id
      });
      r.windowId = win.id;
      if (pending !== r) {
        await api.windows.remove(win.id).catch(() => {});
        throw new Error(expired);
      }
      return { ok: true };
    } catch (err) { clear(r); throw err; }
  }

  async function recording(r, m) {
    if (m.type === 'started' && !r.state) {
      r.state = 'recording';
      r.allowExtract = m.allowExtract === true;
      void notice(r, '已开始录音。可请求停止或提取片段。', r.state);
      return { ok: true };
    }
    if (m.type === 'stopped' && r.state === 'recording') {
      r.state = 'stopped';
      void notice(r, '录音已停止。关闭录音窗口前仍可提取片段。', r.state);
      return { ok: true };
    }
    if (m.type !== 'extract' || !r.state) throw new Error(expired);
    const ticket = r.extraction;
    // Only a click in the bound extension dialog may bypass an automatic ticket.
    if (m.manual !== true && (!r.allowExtract || !ticket || m.requestId !== ticket.requestId))
      throw new Error('请在录音窗口中确认提取。');
    r.extraction = null;
    if (!validExtraction(m.clip, m.manual === true ? maxSeconds : ticket.seconds))
      throw new Error('音频片段不完整或超出请求的时长。');
    return deliver(r, m.clip, false);
  }

  async function dialog(m, sender) {
    const r = pending;
    if (r && hasExpired(r)) {
      clear(r, true);
      throw new Error(expired);
    }
    if (!r || r.id !== m.id || sender?.id !== api.runtime.id ||
        sender.frameId !== 0 || sender.url?.split('#')[0] !== api.runtime.getURL(page) ||
        !sender.documentId || (r.windowId != null && r.windowId !== sender.tab?.windowId) ||
        (r.dialogId && (r.dialogId !== sender.documentId || r.dialogTabId !== sender.tab?.id)))
      throw new Error(expired);
    if (r.sessionMode) await checkSession(r);
    if (m.type === 'init' && !r.dialogId) {
      r.dialogId = sender.documentId;
      r.dialogTabId = sender.tab?.id;
      return { clip: r.clip, local: r.local, source: r.source, reason: r.reason, expires: r.expires,
        globalListening: r.globalListening, sessionMode: r.sessionMode, canRemember: canRemember(r) };
    }
    if (!r.dialogId) throw new Error(expired);
    if (m.type === 'reject') {
      clear(r);
      if (!r.local && !r.sessionMode) await notice(r, '已取消，没有交付音频。');
      return { ok: true };
    }
    if (m.type === 'alive') return { ok: true };
    if (r.sessionMode) return recording(r, m);
    if (m.type === 'accept' && !r.local) {
      const clip = r.clip || m.clip;
      const ms = clip?.range?.durationMs;
      if (!Number.isInteger(ms) || !isDuration(ms / 1000) ||
          typeof clip.data !== 'string' || clip.data.length !== base64Length(ms / 1000)) {
        throw new Error('音频片段不完整。');
      }
      return await deliver(r, clip, m.remember === true);
    }
    throw new Error(expired);
  }
  async function invalidate(tabId, captureId) {
    if (pending && (pending.tabId === tabId || pending.dialogTabId === tabId ||
        (captureId && pending.sessionId === captureId))) {
      clear(pending, true);
    }
    const { webGrant } = await api.storage.session.get('webGrant');
    if (webGrant && (webGrant.tabId === tabId || webGrant.sessionId === captureId)) await revokeGrant();
  }
  function windowClosed(windowId) {
    const r = pending;
    if (r && r.windowId === windowId) {
      clear(r);
      if (!r.local && !r.sessionMode) void notice(r, '请求已关闭。');
    }
  }
  return { open, dialog, invalidate, windowClosed, revoke, activeGrant, settingsChanged,
    get generation() { return generation; } };
}
