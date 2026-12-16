import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';

// Chrome opens this pipe only while the extension is explicitly sharing.
// Null means "no native host". Once connected, never switch to another
// capture in the middle of a request, even if the user revokes permission.
export function nativeLatest() {
  const profile = process.env.USERPROFILE;
  if (process.platform !== 'win32' || !profile) return null;
  const name = createHash('sha256').update(profile).digest('hex').toUpperCase();
  return new Promise(resolve => {
    const socket = createConnection('\\\\.\\pipe\\Drachenohr-v2-' + name);
    const deadline = setTimeout(() => finish({ error: 'Companion timed out.' }), 4000);
    let connected = false;
    let done = false;
    let size = 0;
    let length = 0;
    const frame = Buffer.alloc(220004);
    function finish(result) {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      socket.destroy();
      resolve(result);
    }
    socket.once('connect', () => {
      connected = true;
      socket.write('hear_latest\n');
    });
    socket.once('error', e => finish(!connected && e.code === 'ENOENT' ? null :
      { error: 'Companion not available. Check the current sharing session.' }));
    socket.once('close', () => finish({ error: 'Companion disconnected.' }));
    socket.on('data', bytes => {
      const invalid = { error: 'Invalid Companion message.' };
      if (size + bytes.length > frame.length) return finish(invalid);
      bytes.copy(frame, size);
      size += bytes.length;
      if (size < 4) return;
      if (!length) length = frame.readUInt32LE(0);
      if (length === 0 || length > frame.length - 4 || size > length + 4) return finish(invalid);
      if (size !== length + 4) return;
      try {
        const message = JSON.parse(frame.toString('utf8', 4, size));
        if (!/^[a-f0-9]{32}$/.test(message.id)) return finish(invalid);
        finish(message);
      } catch {
        finish(invalid);
      }
    });
  });
}

// Both transports accept only the WAV and time fields produced by ClipBuffer.
// Do not spread arbitrary bridge-supplied fields into the MCP result.
const header = Buffer.from(
  '524946462471020057415645666d74201000000001000100803e0000007d0000020010006461746100710200', 'hex');
export function validateClip(message) {
  const invalid = { error: 'Invalid shared audio or timing information.' };
  if (typeof message?.error === 'string' && message.error.length > 0 && message.error.length <= 200)
    return { error: message.error };
  const { data, range } = message ?? {};
  if (typeof data !== 'string' || data.length !== 213392 || !range) return invalid;
  const wav = Buffer.from(data, 'base64');
  if (wav.length !== 160044 || !wav.subarray(0, 44).equals(header) || wav.toString('base64') !== data)
    return invalid;
  const { startMs, endMs, durationMs, segment, mediaStart, mediaEnd, rate } = range;
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) ||
      durationMs !== 5000 || endMs - startMs !== durationMs || !Number.isSafeInteger(segment) ||
      segment < 1 || ![mediaStart, mediaEnd, rate].every(v => v === null || Number.isFinite(v)))
    return invalid;
  return { data, range: { startMs, endMs, durationMs, segment, mediaStart, mediaEnd, rate } };
}
