import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

export async function connect(...args) {
  const client = new Client({ name: 'drachenohr-probe', version: '0.1.0' });
  const server = fileURLToPath(new URL('../src/server.js', import.meta.url));
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server, ...args] }));
  return client;
}
