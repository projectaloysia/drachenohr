// The Chrome port lives only for the capture the user explicitly shared.
// One native host can answer several MCP clients, without exporting the key.
let connection;
export function disconnect() {
  const old = connection;
  connection = null;
  old?.port.disconnect();
}
export function nativeState(id) {
  return connection?.id === id && connection.ready ? 'connected' : 'error';
}
export async function connectNative(id, snapshot) {
  disconnect();
  const port = chrome.runtime.connectNative('org.drachenohr.companion');
  const current = connection = { id, port, ready: false };
  const problem = '未连接 Companion。请安装桌面组件，或选择手动配对。';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (connection === current) disconnect();
      reject(new Error(problem));
    }, 5000);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      clearTimeout(timer);
      if (connection === current) connection = null;
      reject(new Error(problem));
    });
    port.onMessage.addListener(async msg => {
      if (connection !== current) return;
      if (msg.type === 'ready') {
        clearTimeout(timer);
        current.ready = true;
        resolve();
      } else if (current.ready && msg.type === 'latest' && typeof msg.id === 'string') {
        try {
          const result = await snapshot(id);
          if (connection === current) port.postMessage({ ...result, id: msg.id });
        } catch {
          if (connection === current) disconnect();
        }
      }
    });
  });
}
