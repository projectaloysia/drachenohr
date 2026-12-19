import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { connect, connectWithEnv } from './client.js';
import { nonce, proof } from '../extension/protocol.js';
import { origin } from '../src/bridge.js';
import { ClipBuffer } from '../extension/buffer.js';
import { encodeAudio, MAX_FRAME_BYTES } from '../extension/duration.js';

test('fixture mode returns both intact WAVs over MCP and exposes no live tools', async t => {
  const client = await connect('--fixtures');
  t.after(() => client.close());
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['hear_fixture']);
  for (const sample of ['01', '02']) {
    const { content } = await client.callTool({ name: 'hear_fixture', arguments: { sample } });
    const wav = await readFile(new URL(`../fixtures/${sample}.wav`, import.meta.url));
    assert.equal(wav.length, 160044);
    assert.equal(content[1].type, 'audio');
    assert.equal(content[1].mimeType, 'audio/wav');
    assert.equal(content[1].data, wav.toString('base64'));
    assert.equal(JSON.parse(content[0].text).durationMs, 5000);
  }
  const invalid = await client.callTool({ name: 'hear_fixture', arguments: { sample: '../KEY' } });
  assert.equal(invalid.isError, true);
});

async function isolatedBridge(t, secret) {
  const home = await mkdtemp(join(tmpdir(), 'drachenohr-mcp-'));
  if (secret) {
    const dir = join(home, '.drachenohr');
    const keyFile = join(dir, 'pairing-key');
    await mkdir(dir);
    await writeFile(keyFile, secret);
    t.after(async () => {
      await unlink(keyFile);
      await rmdir(dir);
    });
  }
  t.after(() => rmdir(home));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const address = '127.0.0.1:' + port;
  const client = await connectWithEnv({ HOME: home, USERPROFILE: home, DRACHENOHR_PORT: String(port) });
  t.after(() => client.close());
  return { client, address };
}

test('live mode rejects web origins and cannot read without a sharing session', async t => {
  const { client, address } = await isolatedBridge(t);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['hear_latest', 'watch_bilibili']);
  const hearing = tools.find(tool => tool.name === 'hear_latest');
  assert.match(hearing.description, /manually enabled MCP audio sharing/);
  assert.match(hearing.description, /Bilibili BV.*Drachenauge WebM/);
  const socket = new WebSocket('ws://' + address, { origin: 'https://example.org' });
  const [error] = await once(socket, 'error');
  assert.match(error.message, /401/);
  const denied = await client.callTool({ name: 'hear_latest', arguments: {} });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /No shared capture/);
  assert.match(denied.content[0].text, /Drachenauge WebM.*no MCP sharing, tab recording or microphone/);
  assert.doesNotMatch(denied.content[0].text, /Start capture/i);
});

test('watch_bilibili binds a one-shot verified file to its BV and session without reading a capture', async t => {
  const { client } = await isolatedBridge(t);
  const url = 'https://www.bilibili.com/video/BV1XAULzKEse/';
  const run = (args) => client.callTool({ name: 'watch_bilibili', arguments: { url, ...args } });
  const ok = async (args) => {
    const r = await run(args);
    assert.ok(!r.isError);
    return JSON.parse(r.content[0].text);
  };
  assert.equal((await ok({})).state, 'needs_page_clip');
  assert.equal((await run({ url: 'https://example.org/' })).isError, true);
  const data = await readFile(new URL('../demo/scenes.webm', import.meta.url));
  const clip = { index: 1, startMs: 0, endMs: 9000, bytes: data.length,
    sha256: createHash('sha256').update(data).digest('hex') };
  assert.equal((await run({ clip: { ...clip, startMs: 9000 } })).isError, true);
  const { receipt, localForm } = await ok({ clip });
  assert.equal((await ok({ receipt })).state, 'waiting');
  assert.equal((await run({ url: url + '?p=2', receipt })).isError, true);
  const body = new URLSearchParams();
  const text = data.toString('base64');
  for (let i = 0; i < text.length; i += 190000)
    body.append('part' + (1 + i / 190000), text.slice(i, i + 190000));
  const res = await fetch(localForm, {
    method: 'POST', headers: { Origin: new URL(localForm).origin, 'Sec-Fetch-Site': 'same-origin',
      'Content-Type': 'application/x-www-form-urlencoded' }, body
  });
  assert.equal(res.status, 200);
  const done = await ok({ receipt });
  assert.equal(done.state, 'ready');
  assert.ok((await readFile(done.path)).equals(data));
  assert.equal((await ok({ receipt, release: true })).state, 'released');
  await assert.rejects(readFile(done.path), { code: 'ENOENT' });
  assert.equal((await run({ receipt })).isError, true);
});

test('manual WebSocket pairing can transfer 300 s to MCP and rejects oversized frames', {
  timeout: 45000
}, async t => {
  const secret = nonce();
  const { client, address } = await isolatedBridge(t, secret);
  const socket = new WebSocket('ws://' + address, { origin });
  t.after(() => socket.terminate());
  const next = async () => JSON.parse((await once(socket, 'message'))[0]);
  await once(socket, 'open');
  const challenge = nonce();
  socket.send(JSON.stringify({ client: challenge }));
  const hello = await next();
  assert.ok(hello.signature === await proof(secret, 'server', challenge, hello.challenge));
  socket.send(JSON.stringify({ signature: await proof(secret, 'extension', challenge, hello.challenge) }));
  assert.ok((await next()).paired);

  // Run the real browser-side encoder at the maximum duration with a synthetic tone.
  const buffer = new ClipBuffer(300);
  const tone = Float32Array.from({ length: 16000 }, (_, i) => Math.sin(i * 2 * Math.PI * 440 / 16000));
  for (let second = 1; second <= 299; second++) buffer.push(tone, second * 1000);
  assert.equal(buffer.latest(), null);
  buffer.push(tone, 300000);
  buffer.clock({ atMs: 300000, mediaTime: 460, rate: 1.5 });
  const { wav, range } = buffer.latest();
  const data = encodeAudio(wav);
  const read = () => client.callTool({ name: 'hear_latest', arguments: {} });
  const pending = read();
  const request = await next();
  assert.equal(request.type, 'latest');
  socket.send(JSON.stringify({ id: request.id, data, range }));
  const result = await pending;
  const metadata = JSON.parse(result.content[0].text);
  assert.equal(metadata.durationMs, 300000);
  assert.equal(metadata.mediaStart, 10);
  assert.equal(result.content[1].mimeType, 'audio/wav');
  assert.ok(result.content[1].data === data);
  const rejected = read();
  await next();
  socket.send(Buffer.alloc(MAX_FRAME_BYTES + 1));
  assert.equal((await rejected).isError, true);
});
