import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { base64Length, isDuration, MAX_FRAME_BYTES, wavBytes } from '../extension/duration.js';

// Chrome opens this pipe only while the extension is explicitly sharing.
// Null means "no native host". Once connected, never switch to another
// capture in the middle of a request, even if the user revokes permission.
export function nativeLatest() {
  const profile = process.env.USERPROFILE;
  if (process.platform !== 'win32' || !profile) return null;
  const name = createHash('sha256').update(profile).digest('hex').toUpperCase();
  return new Promise(resolve => {
    const socket = createConnection('\\\\.\\pipe\\Drachenohr-v2-' + name);
    const deadline = setTimeout(() => finish({ error: 'Companion timed out.' }), 30_000);
    let connected = false;
    let done = false;
    let size = 0;
    let frame;
    const prefix = Buffer.alloc(4);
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
      // A short error or a missing host should not allocate the largest clip.
      if (!frame) {
        const used = bytes.copy(prefix, size);
        size += used;
        if (size < prefix.length) return;
        const length = prefix.readUInt32LE(0);
        if (!length || length > MAX_FRAME_BYTES) return finish(invalid);
        frame = Buffer.alloc(length);
        size = 0;
        bytes = bytes.subarray(used);
      }
      if (size + bytes.length > frame.length) return finish(invalid);
      bytes.copy(frame, size);
      size += bytes.length;
      if (size !== frame.length) return;
      try {
        const message = JSON.parse(frame.toString('utf8'));
        if (typeof message?.id !== 'string' || !/^[a-f0-9]{32}$/.test(message.id)) return finish(invalid);
        finish(message);
      } catch {
        finish(invalid);
      }
    });
  });
}

// Both transports accept only the WAV and time fields produced by ClipBuffer.
// Do not spread arbitrary bridge-supplied fields into the MCP result.
// Bytes 8–39 are invariant: WAVE, fmt, mono PCM16 / 16000 Hz, data.
const pcmFormat = Buffer.from('57415645666d74201000000001000100803e0000007d00000200100064617461', 'hex');
export function validateClip(message) {
  const invalid = { error: 'Invalid shared audio or timing information.' };
  if (typeof message?.error === 'string' && message.error.length > 0 && message.error.length <= 200)
    return { error: message.error };
  const { data, range } = message ?? {};
  if (typeof data !== 'string' || !Number.isSafeInteger(range?.durationMs)) return invalid;
  const { startMs, endMs, durationMs, segment, mediaStart, mediaEnd, rate } = range;
  const seconds = durationMs / 1000;
  if (!isDuration(seconds) || data.length !== base64Length(seconds) ||
      !Number.isSafeInteger(startMs) || startMs < 0 || !Number.isSafeInteger(endMs) ||
      endMs - startMs !== durationMs || !Number.isSafeInteger(segment) || segment < 1)
    return invalid;
  const media = [mediaStart, mediaEnd, rate];
  if (!media.every(v => v === null) &&
      (!media.every(Number.isFinite) || mediaStart < 0 || mediaEnd < mediaStart || rate <= 0))
    return invalid;
  const wav = Buffer.from(data, 'base64');
  if (wav.length !== wavBytes(seconds) || wav.readUInt32BE(0) !== 0x52494646 ||
      wav.readUInt32LE(4) !== wav.length - 8 || !wav.subarray(8, 40).equals(pcmFormat) ||
      wav.readUInt32LE(40) !== wav.length - 44 || wav.toString('base64') !== data) return invalid;
  return { data, range: { startMs, endMs, durationMs, segment, mediaStart, mediaEnd, rate } };
}
