import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { watchAssets } from '../src/watch.js';

const host = '127.0.0.1:4318';
const demoAssets = new Map([
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/demo.css', 'demo.css', 'text/css'],
  ['/logo.svg', 'logo.svg', 'image/svg+xml'],
  ['/demo.js', 'demo.js', 'text/javascript'],
  ['/scenes.webm', 'scenes.webm', 'video/webm'],
].map(([route, file, type]) => [route, { type, data: readFileSync(new URL(file, import.meta.url)) }]));

export function createDemo(extraAssets = []) {
  const assets = new Map(demoAssets);
  for (const [name, [type, data]] of watchAssets({ demo: true })) {
    assets.set('/eye/' + name, { type, data });
  }
  for (const [url, path] of extraAssets) {
    assets.set(url, { type: 'text/javascript', data: readFileSync(path) });
  }
  return createServer((req, res) => {
    const asset = assets.get(req.url);
    if (req.headers.host !== host || !asset || !['GET', 'HEAD'].includes(req.method)) {
      return res.writeHead(404).end();
    }
    const { type, data } = asset;
    res.setHeader('Content-Type', type);
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'");
    res.setHeader('Accept-Ranges', 'bytes');
    // Chromium requests byte ranges when seeking inside a video.
    const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1;
      if (start > end) return res.writeHead(416, { 'Content-Range': `bytes */${data.length}` }).end();
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${data.length}`,
        'Content-Length': end - start + 1,
      });
      return res.end(data.subarray(start, end + 1));
    }
    res.writeHead(200, { 'Content-Length': data.length }).end(data);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createDemo().listen(4318, '127.0.0.1', () => {
    console.log(`Drachenauge 声画切片  http://${host}/eye/`);
    console.log(`Drachenohr 听音演示  http://${host}/`);
  });
}
