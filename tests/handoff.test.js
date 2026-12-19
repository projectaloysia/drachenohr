import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { receive, reconstruct } from '../skills/drachensinn/scripts/receive.mjs';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

test('the desktop plugin declares its public author, display metadata and packaged skill', async () => {
  const source = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
  const plugin = JSON.parse(await source('.codex-plugin/plugin.json'));
  const root = JSON.parse(await source('plugin.json'));
  assert.equal(root.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.deepEqual(root.extensions['com.openai'].interface, plugin.interface);
  for (const key of ['name', 'description', 'version', 'author']) assert.deepEqual(root[key], plugin[key]);
  const version = JSON.parse(await source('package.json')).version;
  assert.equal(plugin.version, version);
  assert.equal(JSON.parse(await source('extension/manifest.json')).version, version);
  assert.equal(plugin.name, 'drachensinn');
  assert.equal(plugin.author.name, 'projectaloysia');
  assert.equal(plugin.interface.developerName, plugin.author.name);
  assert.ok(plugin.description && plugin.interface.displayName &&
    plugin.interface.shortDescription && plugin.interface.longDescription);
  assert.equal(plugin.skills, './skills/');
  const skill = await source('skills/drachensinn/SKILL.md');
  assert.match(skill, /^---\r?\nname: drachensinn\r?\ndescription: .+/);
  assert.ok(await source('skills/drachensinn/references/desktop.md'));
});

test('handoff reconstructs canonical Base64 by chunk number and verifies bytes, header and digest', () => {
  // Synthetic bytes just beyond a 190,000-character boundary. Never POST them.
  const data = Buffer.alloc(142_501, 0xff);
  data.writeUInt32BE(0x1a45dfa3);
  const digest = sha256(data);
  const encoded = data.toString('base64');
  const part1 = encoded.slice(0, 190_000);
  const part2 = encoded.slice(190_000);
  const read = (fields) => reconstruct(new URLSearchParams(fields), data.length, digest);
  assert.deepEqual(read({ part2, part1 }), data);
  for (const fields of [
    { part1 },
    { part1, part2, part3: '' },
    { part1, part3: part2 },
    [['part1', part1], ['part1', part2]],
    { part1: part1.slice(0, -4), part2: part1.slice(-4) + part2 },
    { part1, part2: 'AA==' }, // changed bytes, same length and header
    { part1, part2: '/x==' } // same decoded byte as /w==, noncanonical padding bits
  ]) assert.throws(() => read(fields));
  const form = new URLSearchParams({ part1, part2 });
  assert.throws(() => reconstruct(form, data.length + 1, digest));
  const other = Buffer.alloc(32);
  const badHeader = new URLSearchParams({ part1: other.toString('base64') });
  assert.throws(() => reconstruct(badHeader, 32, sha256(other)));
});

test('handoff refuses invalid size and digest before listening', async () => {
  const digest = '0'.repeat(64);
  const start = (size, hash) => receive(size, hash).then((server) => server.close());
  for (const size of [31, 32.5, 4 * 1024 * 1024 + 1, NaN]) await assert.rejects(start(size, digest));
  for (const hash of ['', digest.slice(1), 'g'.repeat(64)]) await assert.rejects(start(32, hash));
});

test('handoff checks loopback host, request origin and body limits before accepting a form', async (t) => {
  const server = await receive(32, '0'.repeat(64));
  t.after(() => server.close());
  const { origin, hostname } = new URL(server.url);
  assert.equal(hostname, '127.0.0.1');
  // node:http preserves an explicitly supplied Host while connecting only to loopback.
  const send = (headers, body = 'part1=AAAA') => new Promise((resolve, reject) => {
    const req = request(server.url, { method: 'POST', headers }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end(body);
  });
  const headers = {
    origin,
    'sec-fetch-site': 'same-origin',
    'content-type': 'application/x-www-form-urlencoded'
  };
  assert.equal(await send({ ...headers, host: 'example.invalid' }), 404);
  assert.equal(await send({ ...headers, origin: 'https://example.invalid' }), 403);
  assert.equal(await send({ ...headers, 'sec-fetch-site': 'same-site' }), 403);
  assert.equal(await send({ ...headers, 'content-type': 'text/plain' }), 403);
  assert.equal(await send(headers, 'A'.repeat(2048)), 413);
  assert.equal(await send(headers), 400);
  assert.equal((await fetch(new URL('/clip.webm', server.url))).status, 404);
  const form = await fetch(server.url);
  assert.equal(form.status, 200);
  assert.equal(form.headers.get('cache-control'), 'no-store');
  assert.match(await form.text(), /name="part1"/);
});
