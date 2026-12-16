import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { WebSocket } from 'ws';
import { address } from '../extension/protocol.js';
import { connect } from './client.js';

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

test('live mode rejects web origins and cannot read without a sharing session', async t => {
  const client = await connect();
  t.after(() => client.close());
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['hear_latest']);
  const socket = new WebSocket('ws://' + address, { origin: 'https://example.org' });
  const [error] = await once(socket, 'error');
  assert.match(error.message, /401/);
  const denied = await client.callTool({ name: 'hear_latest', arguments: {} });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /No shared capture/);
});
