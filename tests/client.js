import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { MAX_FRAME_BYTES } from '../extension/duration.js';

export function connect(...args) {
  const env = {};
  for (const key of ['DRACHENOHR_PORT', 'HOME', 'USERPROFILE']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return connectWithEnv(env, ...args);
}

export async function connectWithEnv(env, ...args) {
  const client = new Client({ name: 'drachenohr-probe', version: '0.4.0' });
  const server = fileURLToPath(new URL('../src/server.js', import.meta.url));
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [server, ...args], env,
    // A 300-second clip plus JSON-RPC framing exceeds the SDK's 10 MiB default.
    maxBufferSize: MAX_FRAME_BYTES + 65536
  }));
  return client;
}
