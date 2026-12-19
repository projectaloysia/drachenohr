// Optional, one-shot handoff for a desktop browser tool without file output.
// The expected digest and size come from the agent before the server starts.
// No network fetches, upload destination, user-specified file names or GET of media.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const chunkChars = 190000;
const maxBytes = 4 * 1024 * 1024;

export function reconstruct(form, bytes, digest) {
  const chars = 4 * Math.ceil(bytes / 3);
  const count = Math.ceil(chars / chunkChars);
  if (form.size !== count) throw new Error('Missing or extra chunk');
  const parts = [];
  for (let i = 0; i < count; i++) {
    const value = form.get('part' + (i + 1));
    if (value?.length !== Math.min(chunkChars, chars - i * chunkChars)) throw new Error('Bad chunk');
    parts.push(value);
  }
  const encoded = parts.join('');
  const data = Buffer.from(encoded, 'base64');
  if (data.length !== bytes || data.toString('base64') !== encoded ||
      data.readUInt32BE(0) !== 0x1a45dfa3 || createHash('sha256').update(data).digest('hex') !== digest)
    throw new Error('Invalid media');
  return data;
}

export async function receive(bytes, digest, onReady, onClose) {
  if (!Number.isSafeInteger(bytes) || bytes < 32 || bytes > maxBytes || !/^[a-f0-9]{64}$/.test(digest))
    throw new Error('Expected clip byte count and SHA-256');
  const count = Math.ceil(4 * Math.ceil(bytes / 3) / chunkChars);
  const fields = Array.from({ length: count }, (_, i) =>
    '<label>Base64 ' + (i + 1) + '/' + count + '<textarea name="part' + (i + 1) +
    '" autocomplete="off" spellcheck="false" required maxlength="190000"></textarea></label><br>').join('');
  const html = '<!doctype html><meta charset="utf-8"><title>Drachensinn</title>' +
    '<h1>Drachensinn · 本机临时文件</h1><p>' + bytes + ' bytes · SHA-256 ' + digest +
    '</p><form action="/" method="post" autocomplete="off">' + fields +
    '<button>校验并生成 WebM</button></form>';
  let origin, consumed = false, closed = false, expiry, file;
  async function close() {
    if (closed) return;
    closed = true;
    clearTimeout(expiry);
    if (server.listening) server.close();
    server.closeAllConnections();
    onClose?.();
    if (file) await file.remove();
  }
  const server = createServer({ requestTimeout: 15000, headersTimeout: 5000 }, async (req, res) => {
    const reply = (status, body = '') => res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      // The same-origin form POST needs a non-null Origin in Chromium.
      'Referrer-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      Connection: 'close'
    }).end(body);
    if (consumed || req.url !== '/' || 'http://' + req.headers.host !== origin) return reply(404);
    if (req.method === 'GET') return reply(200, html);
    if (req.method !== 'POST' || req.headers.origin !== origin ||
        req.headers['sec-fetch-site'] !== 'same-origin' ||
        req.headers['content-type'] !== 'application/x-www-form-urlencoded') return reply(403);
    const max = bytes * 4 + 1024;
    if (!(Number(req.headers['content-length']) <= max)) return reply(413);
    let data;
    try {
      let body = '';
      req.setEncoding('ascii');
      for await (const piece of req) {
        body += piece;
        if (body.length > max) return reply(413);
      }
      data = reconstruct(new URLSearchParams(body), bytes, digest);
    } catch {
      return reply(400, '校验失败，请核对版本、块号和长度。');
    }
    if (res.destroyed || consumed || !server.listening) return reply(410);
    consumed = true;
    server.close();
    clearTimeout(expiry);
    let dir, path;
    const remove = async () => {
      if (path) await unlink(path).catch(() => {});
      if (dir) await rmdir(dir).catch(() => {});
    };
    try {
      dir = await mkdtemp(join(tmpdir(), 'drachensinn-'));
      path = join(dir, 'clip.webm');
      await writeFile(path, data, { flag: 'wx', mode: 0o600 });
      if (closed) return await remove();
      file = { remove };
      expiry = setTimeout(close, 600000);
      onReady?.({ path, bytes, sha256: digest });
      reply(200, 'SHA-256 一致，已生成 WebM。10 分钟后自动清理。');
    } catch {
      reply(500, '无法写入临时目录');
      file = null;
      await remove();
      await close();
    }
  });
  expiry = setTimeout(close, 300000);
  expiry.unref();
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  origin = 'http://127.0.0.1:' + server.address().port;
  return { url: origin + '/', close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { url, close } = await receive(Number(process.argv[2]), process.argv[3],
    (media) => console.log(JSON.stringify(media)));
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  console.log(url);
}
