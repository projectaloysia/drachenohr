import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { connectNative, disconnect, nativeState } from '../extension/companion.js';
import { DURATIONS, MAX_FRAME_BYTES } from '../extension/duration.js';
import { origin } from '../src/bridge.js';
import { validateClip } from '../src/native.js';
import { connectWithEnv } from './client.js';

const wav = await readFile(new URL('../fixtures/01.wav', import.meta.url));
const data = wav.toString('base64');
const range = { startMs: 1700000000000, endMs: 1700000005000, durationMs: 5000, segment: 1,
  mediaStart: null, mediaEnd: null, rate: null };

function clip(seconds) {
  const bytes = Buffer.alloc(44 + seconds * 32000);
  wav.copy(bytes, 0, 0, 44);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  bytes.fill(wav.subarray(44), 44);
  return { data: bytes.toString('base64'), range: {
    ...range, durationMs: seconds * 1000, endMs: range.startMs + seconds * 1000
  } };
}

test('MCP accepts canonical PCM only for supported durations and matching timestamps', () => {
  assert.deepEqual(validateClip({ data, range: { ...range, extra: 1 } }), { data, range });
  for (const seconds of DURATIONS) {
    const sample = clip(seconds);
    assert.equal(validateClip(sample).range.durationMs, seconds * 1000);
  }
  for (const offset of [4, 16, 20, 22, 24, 28, 32, 34, 40]) {
    const corrupt = Buffer.from(wav);
    corrupt[offset] ^= 1;
    assert.match(validateClip({ data: corrupt.toString('base64'), range }).error, /Invalid/);
  }
  for (const invalid of [
    {}, clip(7), { data: data.slice(4), range }, { data: 'AAAA' + data.slice(4), range },
    { data, range: { ...range, endMs: range.endMs + 1 } }, { data, range: { ...range, segment: -1 } },
    { data, range: { ...range, rate: 'invalid' } }, { data, range: clip(30).range },
    { data, range: { ...range, mediaStart: 9, mediaEnd: 5, rate: 1 } }
  ]) assert.match(validateClip(invalid).error, /Invalid/);
});

test('the extension ignores requests before the handshake and drops late audio after revocation', async t => {
  const saved = globalThis.chrome;
  let receive;
  let closed = false;
  const sent = [];
  globalThis.chrome = { runtime: { connectNative(name) {
    assert.equal(name, 'org.drachenohr.companion');
    return {
      onDisconnect: { addListener() {} },
      onMessage: { addListener(callback) { receive = callback; } },
      postMessage(value) { sent.push(value); },
      disconnect() { closed = true; }
    };
  } } };
  t.after(() => {
    disconnect();
    if (saved === undefined) delete globalThis.chrome;
    else globalThis.chrome = saved;
  });
  let requests = 0;
  const ready = connectNative('explicit-share', async session => {
    assert.equal(session, 'explicit-share');
    requests++;
    return { data, range };
  });
  await receive({ type: 'latest', id: 'too-early' });
  assert.equal(requests, 0);
  await receive({ type: 'ready' });
  await ready;
  assert.equal(nativeState('explicit-share'), 'connected');
  await receive({ type: 'latest', id: 'allowed' });
  const late = receive({ type: 'latest', id: 'revoked' });
  disconnect();
  await late;
  assert.ok(closed);
  assert.equal(nativeState('explicit-share'), 'error');
  assert.equal(requests, 2);
  assert.deepEqual(sent, [{ id: 'allowed', data, range }]);
});

async function* messages(stream) {
  let buffer = Buffer.alloc(0);
  for await (const bytes of stream) {
    buffer = Buffer.concat([buffer, bytes]);
    while (buffer.length >= 4) {
      const length = buffer.readUInt32LE(0);
      assert.ok(length > 0 && length < 512);
      if (buffer.length < length + 4) break;
      yield JSON.parse(buffer.toString('utf8', 4, 4 + length));
      buffer = buffer.subarray(4 + length);
    }
  }
}

function send(stream, message) {
  const bytes = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(bytes.length);
  stream.write(header);
  stream.write(bytes);
}

const csc = join(process.env.WINDIR || '', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
test('Chrome native host serves simultaneous MCP readers only during explicit sharing', {
  skip: process.platform !== 'win32' || !existsSync(csc), timeout: 60000
}, async t => {
  // A unique profile guarantees we never contact a user's active host.
  const home = await mkdtemp(join(tmpdir(), 'drachenohr-native-'));
  const exe = join(home, 'Drachenohr.NativeHost.exe');
  const source = fileURLToPath(new URL('../windows/NativeHost.cs', import.meta.url));
  const clients = [];
  const blocked = createServer().listen(0, '127.0.0.1');
  let host;
  t.after(async () => {
    await Promise.all(clients.map(client => client.close()));
    blocked.close();
    if (host && host.exitCode === null) {
      const exit = once(host, 'exit');
      host.stdin.end();
      await exit;
    }
    // .NET may also create AppData/Roaming in our temporary profile.
    assert.equal(dirname(resolve(home)), resolve(tmpdir()));
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  });
  await once(blocked, 'listening');
  const env = { HOME: home, USERPROFILE: home, DRACHENOHR_PORT: String(blocked.address().port) };
  const options = { env: { ...process.env, ...env }, windowsHide: true };
  execFileSync(csc, ['/nologo', '/target:exe', '/platform:x64', '/codepage:65001',
    '/reference:System.dll,System.Core.dll,System.Web.Extensions.dll', '/out:' + exe, source],
    { windowsHide: true });
  const launch = (url, input) => spawnSync(exe, [url], { ...options, input, timeout: 3000 });
  const url = origin + '/';
  const refused = launch(url + 'other', '');
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout.length, 0);
  assert.equal(launch(url, Buffer.from([255, 255, 255, 255])).status, 3);
  assert.equal(launch(url, Buffer.from([6, 0, 0, 0, 123])).status, 3);
  const oversized = Buffer.alloc(4);
  oversized.writeUInt32LE(MAX_FRAME_BYTES + 1);
  assert.equal(launch(url, oversized).status, 3);

  clients.push(await connectWithEnv(env), await connectWithEnv(env));
  const read = client => client.callTool({ name: 'hear_latest', arguments: {} });
  assert.equal((await read(clients[0])).isError, true);

  host = spawn(exe, [url, '--parent-window=0'], options);
  const iterator = messages(host.stdout);
  const next = async () => (await iterator.next()).value;
  assert.deepEqual(await next(), { type: 'ready' });
  assert.notEqual(launch(url, '').status, 0, 'A second profile cannot replace the current owner');
  for (const seconds of DURATIONS) {
    const sample = clip(seconds);
    const first = read(clients[0]);
    const request = await next();
    assert.equal(request.type, 'latest');
    // Two clients can wait concurrently. Reverse the replies to verify that
    // the native host routes the longest clip to the right MCP request.
    if (seconds === 300) {
      const second = read(clients[1]);
      const other = await next();
      assert.notEqual(other.id, request.id);
      send(host.stdin, { id: 'unknown', error: 'ignore stale response' });
      send(host.stdin, { id: other.id, data, range });
      assert.ok((await second).content[1].data === data);
    }
    send(host.stdin, { id: request.id, ...sample });
    const result = await first;
    assert.ok(!result.isError);
    assert.equal(result.content[1].mimeType, 'audio/wav');
    assert.equal(JSON.parse(result.content[0].text).durationMs, seconds * 1000);
    assert.ok(result.content[1].data === sample.data);
  }

  const waiting = read(clients[0]);
  send(host.stdin, { id: (await next()).id, error: 'No complete clip yet.' });
  assert.equal((await waiting).isError, true);
  const revoked = read(clients[1]);
  assert.equal((await next()).type, 'latest');
  const exit = once(host, 'exit');
  host.stdin.end();
  assert.equal((await exit)[0], 0);
  assert.equal((await revoked).isError, true);
  assert.equal((await read(clients[0])).isError, true);
});
