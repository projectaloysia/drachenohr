import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import manifest from '../extension/manifest.json' with { type: 'json' };
import { address as defaultAddress, keyPattern, nonce, proof } from '../extension/protocol.js';
import { readKey } from './pair.js';
import { MAX_FRAME_BYTES } from '../extension/duration.js';

const id = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex')
  .slice(0, 32).replace(/./g, c => String.fromCharCode(97 + parseInt(c, 16)));
export const origin = 'chrome-extension://' + id;

export function createBridge() {
  // Tests can run against an isolated listener without contacting a live browser.
  const port = Number(process.env.DRACHENOHR_PORT ?? defaultAddress.split(':')[1]);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new RangeError('DRACHENOHR_PORT must be an integer between 1024 and 65535');
  const address = '127.0.0.1:' + port;
  let active;
  const pending = new Map();
  const server = new WebSocketServer({
    host: '127.0.0.1', port, maxPayload: MAX_FRAME_BYTES,
    verifyClient: ({ origin: sender, req }) =>
      sender === origin && req.headers.host === address && req.url === '/'
  });
  const ready = new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  server.on('connection', socket => {
    const timeout = setTimeout(() => socket.terminate(), 4000);
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearTimeout(timeout);
      if (socket !== active) return;
      active = undefined;
      for (const finish of pending.values()) finish({ error: 'Capture disconnected.' });
    });

    // One challenge per connection. A second tab cannot replace a live session.
    let stage = 'hello';
    let expected;
    socket.on('message', async raw => {
      try {
        if (stage !== 'paired' && raw.length > 512) return socket.terminate();
        const msg = JSON.parse(raw);
        if (stage === 'hello' && keyPattern.test(msg.client)) {
          stage = 'busy';
          const key = await readKey();
          const challenge = nonce();
          expected = Buffer.from(await proof(key, 'extension', msg.client, challenge));
          const signature = await proof(key, 'server', msg.client, challenge);
          stage = 'auth';
          socket.send(JSON.stringify({ challenge, signature }));
        } else if (stage === 'auth' && !active && typeof msg.signature === 'string' &&
                   timingSafeEqual(expected, Buffer.from(msg.signature))) {
          clearTimeout(timeout);
          stage = 'paired';
          active = socket;
          socket.send(JSON.stringify({ paired: true }));
        } else if (socket === active && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
        } else {
          socket.terminate();
        }
      } catch {
        socket.terminate();
      }
    });
  });

  function latest() {
    if (active?.readyState !== WebSocket.OPEN) {
      return { error: 'No shared capture. Start capture with MCP sharing enabled in Drachenohr.' };
    }
    if (pending.size >= 4) return { error: 'Too many pending reads.' };
    const id = randomUUID();
    return new Promise(resolve => {
      const timer = setTimeout(() => pending.get(id)?.({ error: 'Capture timed out.' }), 20_000);
      pending.set(id, result => {
        clearTimeout(timer);
        pending.delete(id);
        resolve(result);
      });
      active.send(JSON.stringify({ id, type: 'latest' }));
    });
  }

  function close() {
    for (const socket of server.clients) socket.terminate();
    server.close();
  }
  return { ready, latest, close };
}
