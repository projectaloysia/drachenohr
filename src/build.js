import { build } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

// Keep the MV3 extension self-contained. Only MP4/WebM input and WebM
// output are used. No remote code, WASM, runtime npm or helper process.
const pkg = JSON.parse(await readFile('node_modules/mediabunny/package.json', 'utf8'));
const origin = 'https://registry.npmjs.org/mediabunny/-/mediabunny-' + pkg.version + '.tgz';
await build({
  stdin: {
    contents: `export { Input, BlobSource, CustomSource, MP4, WEBM, CanvasSink,
      Output, BufferTarget, WebMOutputFormat, VideoSample, VideoSampleSource,
      AudioBufferSource, Quality } from 'mediabunny';`,
    resolveDir: process.cwd()
  },
  bundle: true,
  format: 'esm',
  target: 'chrome116',
  minifyWhitespace: true,
  banner: { js: '// Mediabunny ' + pkg.version + ' (MPL-2.0), see MEDIABUNNY-LICENSE.txt' },
  outfile: 'extension/media.js'
});
await writeFile('extension/MEDIABUNNY-LICENSE.txt',
  'Mediabunny ' + pkg.version + ' by Vanilagy\nSource code: ' + origin + '\n\n' +
  await readFile('node_modules/mediabunny/LICENSE', 'utf8'));

const dir = 'dist/drachensinn';
await mkdir(dir, { recursive: true });
const files = [
  'manifest.json', 'icon.svg', 'icon16.png', 'icon32.png', 'icon48.png', 'icon128.png',
  'bili.js', 'bili-source.js', 'timeline.js', 'timeline.css', 'eye.js', 'frames.js', 'encode.js',
  'media.js', 'MEDIABUNNY-LICENSE.txt', 'buffer.js', 'duration.js', 'audio.js',
  'companion.js', 'offscreen.html', 'offscreen.js', 'popup.css', 'popup.html',
  'popup.js', 'protocol.js', 'worker.js'
];
for (const file of files) await copyFile('extension/' + file, dir + '/' + file);
console.log('Load unpacked in Chrome: ' + dir);
