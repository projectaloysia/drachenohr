import { base64Length, isDuration } from './duration.js';

// A ChatGPT content script can ask for a dialog, never for raw samples.
// Only the extension-owned dialog with this request id can authorize delivery.
// Leave time to both record and audition a full five minutes before approval.
// This deadline is independent of the shorter opt-in grant for later requests.
const lifetime = 15 * 60_000;
const origin = 'https://chatgpt.com';
const page = 'listen.html';
const expired = '请求已失效。请从当前对话重新发起。';
const canRemember = r => !r.globalListening && !!r.sessionId && !r.local &&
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
    (m.reason === 'assistant' || (m.reason === 'manual' && sender.tab.active === true)) &&
    url.pathname === m.route && /^\/(?:c\/[^/]+|g\/[^/]+(?:\/(?:c\/[^/]+|project))?)?\/?$/.test(m.route);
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
  const globalEnabled = async () => (await api.storage.local.get('globalListening')).globalListening === true;
  const send = (r, type, extra = {}) => api.tabs.sendMessage(r.tabId, {
    target: 'chat', type, route: r.route, ...extra
  }, { documentId: r.documentId });
  const notice = (r, text) => send(r, 'notice', { text }).catch(() => {});
  const clear = (r, close = false) => {
    if (!r || pending !== r) return;
    pending = undefined;
    clearTimeout(r.timer);
    r.clip = undefined;
    if (close && r.windowId != null) api.windows.remove(r.windowId).catch(() => {});
  };
  async function revoke() {
    await api.storage.session.remove('webGrant');
  }
  function settingsChanged() {
    // Invalidate immediately, including an automatic delivery awaiting a ping.
    generation++;
    if (pending && !pending.local) clear(pending, true);
    return revoke();
  }
  async function activeGrant(id) {
    if (!id || await globalEnabled()) return null;
    const { webGrant } = await api.storage.session.get('webGrant');
    return webGrant?.sessionId === id && time() < webGrant.until ? webGrant : null;
  }

  async function deliver(r, clip, remember) {
    if (pending !== r || time() >= r.expires || r.local) throw new Error(expired);
    let result;
    try {
      if (r.sessionId && (await getSession())?.id !== r.sessionId) throw new Error(expired);
      const ready = await send(r, 'ping');
      if (!ready?.ok || (await globalEnabled()) !== r.globalListening ||
          pending !== r || time() >= r.expires) throw new Error(expired);
      // Allow cancellation through the final checks, then consume the request once.
      clear(r);
      result = await send(r, 'deliver', { data: clip.data, range: clip.range });
    } catch {
      clear(r);
      throw new Error('原请求已失效或对话已切换，未能交付。可在此下载 WAV。');
    }
    if (!result?.ok) throw new Error(result?.error || '请下载 WAV 后手动添加。');
    if (remember && canRemember(r) && !await globalEnabled() && r.generation === generation) {
      const { sessionId, tabId, route, documentId } = r;
      await api.storage.session.set({ webGrant: {
        sessionId, tabId, route, documentId, until: time() + 10 * 60_000
      } });
      if (r.generation !== generation) await revoke();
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
      if (webGrant?.documentId === sender.documentId) await revoke();
      if (pending?.documentId === sender.documentId) clear(pending, true);
      return { ok: true };
    }
    if (!local && !trustedRequest(m, sender, api.runtime.id)) throw new Error('请求来源无效。');
    if (!local && issued !== generation) throw new Error(expired);
    if (pending && time() >= pending.expires) clear(pending, true);
    if (pending) throw new Error('请先处理已打开的龙之耳请求。');
    if (!local && time() - lastAsk < 3000) throw new Error('请求过于频繁，请稍后重试。');
    if (!local) lastAsk = time();
    const r = pending = {
      id: crypto.randomUUID(), local, generation, route: m.route, documentId: sender?.documentId,
      tabId: sender?.tab.id, reason: m.reason, expires: time() + lifetime
    };
    r.timer = setTimeout(() => clear(r, true), lifetime);
    try {
      r.globalListening = !local && await globalEnabled();
      const session = await getSession();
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
        type: 'popup', focused: true, width: 458, height: 610,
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

  async function dialog(m, sender) {
    const r = pending;
    if (!r || r.id !== m.id || time() >= r.expires || sender.id !== api.runtime.id ||
        sender.frameId !== 0 || sender.url?.split('#')[0] !== api.runtime.getURL(page) ||
        !sender.documentId || (r.windowId != null && r.windowId !== sender.tab?.windowId) ||
        (r.dialogId && r.dialogId !== sender.documentId)) throw new Error(expired);
    if (m.type === 'init' && !r.dialogId) {
      r.dialogId = sender.documentId;
      return { clip: r.clip, local: r.local, source: r.source, reason: r.reason, expires: r.expires,
        globalListening: r.globalListening, canRemember: canRemember(r) };
    }
    if (!r.dialogId) throw new Error(expired);
    if (m.type === 'reject') {
      clear(r);
      if (!r.local) await notice(r, '已取消，没有交付音频。');
      return { ok: true };
    }
    if (m.type === 'accept' && !r.local) {
      const clip = r.clip || m.clip;
      const ms = clip?.range?.durationMs;
      if (!Number.isInteger(ms) || !isDuration(ms / 1000) ||
          typeof clip.data !== 'string' || clip.data.length !== base64Length(ms / 1000)) {
        throw new Error('音频片段不完整。');
      }
      return await deliver(r, clip, m.remember === true);
    }
    if (m.type === 'alive') return { ok: true };
    throw new Error(expired);
  }
  async function invalidate(tabId, captureId) {
    if (pending && (pending.tabId === tabId || (captureId && pending.sessionId === captureId))) {
      clear(pending, true);
    }
    const { webGrant } = await api.storage.session.get('webGrant');
    if (webGrant && (webGrant.tabId === tabId || webGrant.sessionId === captureId)) await revoke();
  }
  function windowClosed(windowId) {
    const r = pending;
    if (r && r.windowId === windowId) {
      clear(r);
      if (!r.local) void notice(r, '请求已关闭。');
    }
  }
  return { open, dialog, invalidate, windowClosed, revoke, activeGrant, settingsChanged,
    get generation() { return generation; } };
}
