import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { maxDuration, sampleRate } from '../extension/timeline.js';

export function sourceUrl(value) {
  const url = new URL(value);
  const match = /^\/video\/(BV[A-Za-z0-9]{10})\/?$/.exec(url.pathname);
  if (!match || url.origin !== 'https://www.bilibili.com' || url.username || url.password)
    throw new Error('请输入 B 站 BV 视频页面的 HTTPS 链接。');
  const part = url.searchParams.get('p');
  if (part != null && !/^[1-9]\d{0,3}$/.test(part)) throw new Error('无效分集');
  return url.origin + '/video/' + match[1] + '/' + (part ? '?p=' + part : '');
}

function run(exe, args, signal, cwd) {
  return new Promise((ok, fail) => {
    const p = spawn(exe, args, { cwd, signal, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let output = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (s) => {
      if (output.length < 4000) output += s;
    });
    p.once('error', () => fail(new Error('无法运行 ' + exe + '，请检查安装和 PATH。')));
    p.once('close', (code) =>
      code === 0
        ? ok(output.trim())
        : fail(new Error(exe + ' 处理失败，请确认视频公开可播放且符合长度和大小限制。'))
    );
  });
}

// Only a local CLI argument can initiate a fetch. No URL submission endpoint,
// browser profile, cookies, playlist, arbitrary extractor or remote proxy.
async function prepare(url, dir, signal) {
  const yt = process.env.DRACHENOHR_YTDLP || 'yt-dlp';
  const common = [
    '--ignore-config',
    '--no-playlist',
    '--no-progress',
    '--no-warnings',
    '--socket-timeout',
    '20',
    '--retries',
    '1',
    '--max-filesize',
    '160M',
    '--match-filter',
    'duration <= ' + maxDuration,
    '--print',
    'after_move:%(id)s',
    '--no-simulate'
  ];
  const formats = 'bestaudio[ext=m4a],bestvideo[vcodec^=avc1][height<=720][ext=mp4]';
  let ids;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      ids = await run(yt, [...common, '-f', formats, '-o', 'source.%(ext)s', '--', url], signal, dir);
      break;
    } catch (e) {
      if (signal.aborted || attempt === 3) throw e;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  if (!ids || ids.split(/\r?\n/).some((id) => !id || !url.includes('/' + id + '/')))
    throw new Error('视频超出范围或来源不匹配');
  for (const name of ['source.mp4', 'source.m4a'])
    if ((await stat(join(dir, name))).size > 160 * 1024 * 1024) throw new Error('媒体过大');
  const ff = process.env.DRACHENOHR_FFMPEG || 'ffmpeg';
  const proc = (args) => run(ff, ['-nostdin', '-v', 'error', ...args], signal, dir);
  await proc([
    '-i',
    'source.mp4',
    '-i',
    'source.m4a',
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-map_metadata',
    '-1',
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    'player.mp4'
  ]);
  await proc([
    '-i',
    'source.m4a',
    '-vn',
    '-ac',
    '1',
    '-ar',
    String(sampleRate),
    '-t',
    String(maxDuration + 1),
    '-f',
    'f32le',
    'samples.pcm'
  ]);
  const pcm = await readFile(join(dir, 'samples.pcm'));
  if (!pcm.length || pcm.length > maxDuration * sampleRate * 4) throw new Error('超出可用音轨长度');
  return { video: await readFile(join(dir, 'player.mp4')), pcm };
}

// The fixed demo and each private player share only these static assets.
export function watchAssets({ demo = false, url }) {
  const assets = new Map();
  for (const name of [
    'timeline.js',
    'duration.js',
    'buffer.js',
    'eye.js',
    'frames.js',
    'encode.js',
    'media.js',
    'timeline.css',
    'watch.js',
    'watch.css',
    'watch.html'
  ]) {
    let bytes;
    try {
      bytes = readFileSync(new URL('../extension/' + name, import.meta.url));
    } catch (error) {
      // Keep WAV playback available in a checkout before npm run build.
      if (name === 'media.js' && error.code === 'ENOENT') continue;
      throw error;
    }
    if (name === 'watch.html') {
      const html = bytes
        .toString()
        .replace('SOURCE_URL', demo ? '/' : sourceUrl(url))
        .replace('SOURCE_LABEL', demo ? '听音演示 ↗' : 'B 站原视频 ↗')
        .replace('SOURCE_VIDEO', demo ? '/scenes.webm' : 'player.mp4');
      assets.set('', ['text/html; charset=utf-8', Buffer.from(html)]);
    } else assets.set(name, [name.endsWith('css') ? 'text/css' : 'text/javascript', bytes]);
  }
  return assets;
}

export function watchServer(url, { video, pcm }) {
  const key = '/' + randomBytes(18).toString('hex') + '/';
  const assets = watchAssets({ url });
  assets.set('player.mp4', ['video/mp4', video]);
  assets.set('samples.pcm', ['application/octet-stream', pcm]);
  let host;
  const server = createServer((req, res) => {
    const asset = req.url.startsWith(key) && assets.get(req.url.slice(key.length));
    if (!asset || req.headers.host !== host || !['GET', 'HEAD'].includes(req.method))
      return res.writeHead(404).end();
    const [type, data] = asset;
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
    if (start > end || (req.headers.range && !range))
      return res.writeHead(416, { 'Content-Range': 'bytes */' + data.length }).end();
    const headers = {
      'Content-Type': type,
      'Content-Length': end - start + 1,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"
    };
    if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + data.length;
    res
      .writeHead(range ? 206 : 200, headers)
      .end(req.method === 'HEAD' ? undefined : data.subarray(start, end + 1));
  });
  return {
    start: () =>
      new Promise((ok, fail) => {
        server.once('error', fail);
        server.listen(0, '127.0.0.1', () => {
          host = '127.0.0.1:' + server.address().port;
          ok('http://' + host + key);
        });
      }),
    close() {
      server.close();
      server.closeAllConnections();
      assets.clear();
    }
  };
}

async function main() {
  const url = sourceUrl(process.argv[2]);
  const dir = await mkdtemp(join(tmpdir(), 'Drachenohr-'));
  const controller = new AbortController();
  let server;
  const stop = () => {
    controller.abort();
    server?.close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const parts = await prepare(url, dir, controller.signal);
    if (controller.signal.aborted) return;
    server = watchServer(url, parts);
    console.log('仅本机访问。持有地址的本机客户端可读取媒体，Ctrl+C 关闭。');
    console.log(await server.start());
  } finally {
    // Only the unique, empty-at-creation directory above belongs to this run.
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
