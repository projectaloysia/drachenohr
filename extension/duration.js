// Each preset produces a mono 16 kHz, 16-bit PCM WAV with a 44-byte header.
export const DURATIONS = Object.freeze([5, 15, 30, 60, 120, 180, 300]);
export const DEFAULT_SECONDS = 30;
export const isDuration = seconds => DURATIONS.includes(seconds);
export const wavBytes = seconds => 44 + seconds * 32_000;
export const base64Length = seconds => 4 * Math.ceil(wavBytes(seconds) / 3);
export const MAX_FRAME_BYTES = base64Length(DURATIONS.at(-1)) + 8192;

export const durationLabel = seconds => seconds < 60 ? seconds + ' 秒' : (seconds / 60) + ' 分钟';
export function initDuration(select) {
  for (const seconds of DURATIONS) select.add(new Option(durationLabel(seconds), seconds));
  select.value = DEFAULT_SECONDS;
}

export function encodeAudio(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  const parts = [];
  // A multiple of three keeps padding confined to the final chunk.
  for (let i = 0; i < bytes.length; i += 0x6000) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000))));
  }
  return parts.join('');
}

export function decodeAudio(data) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data);
  const raw = atob(data);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
