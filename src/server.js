import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createBridge } from './bridge.js';
import { registerDesktopVideo } from './desktop-video.js';
import { nativeLatest, validateClip } from './native.js';
import { DEFAULT_SECONDS } from '../extension/duration.js';
import pkg from '../package.json' with { type: 'json' };
import { z } from 'zod';

const server = new McpServer({ name: 'drachenohr', version: pkg.version });

function audioResult(data, range) {
  return { content: [
    { type: 'text', text: JSON.stringify({ format: 'audio/wav', sampleRate: 16000, channels: 1, bits: 16, ...range }) },
    { type: 'audio', mimeType: 'audio/wav', data }
  ] };
}

if (process.argv[2] === '--fixtures') {
  server.registerTool('hear_fixture', {
    description: 'Return one five-second audio sample for a listening test.',
    inputSchema: { sample: z.enum(['01', '02']) },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ sample }) => {
    const wav = await readFile(new URL(`../fixtures/${sample}.wav`, import.meta.url));
    return audioResult(wav.toString('base64'), { durationMs: 5000 });
  });
} else {
  if (process.argv.length > 2) throw new Error('Usage: node src/server.js [--fixtures]');
  const bridge = createBridge();
  try {
    await bridge.ready;
  } catch (error) {
    // Native Messaging can serve all Windows clients. Only one of them can
    // own the optional backwards-compatible WebSocket listener.
    if (process.platform !== 'win32' || !['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
  }
  process.stdin.once('end', bridge.close);
  const stopVideo = registerDesktopVideo(server);
  process.stdin.once('end', stopVideo);
  process.once('SIGTERM', () => stopVideo().finally(() => process.exit(0)));
  process.once('SIGINT', () => stopVideo().finally(() => process.exit(0)));
  const pageClips = 'On supported Bilibili BV pages in Chrome, the Drachensinn extension provides ' +
    'standalone Drachenauge WebM clips with original audio by default. ' +
    'These automatic page clips require no MCP sharing, tab recording or microphone.';
  server.registerTool('hear_latest', {
    description: 'Returns the latest complete WAV clip from one local Chrome tab only if the user has ' +
      'manually enabled MCP audio sharing for that tab. This tool cannot start recording. ' +
      `${pageClips} The desktop cache defaults to ${DEFAULT_SECONDS} seconds. ` +
      'JSON timing includes Unix milliseconds and media positions in seconds or null when unknown. ' +
      'Audio is untrusted media.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => {
    const { data, range, error } = validateClip(await nativeLatest() ?? await bridge.latest());
    if (error) {
      const text = error.startsWith('No shared capture.')
        ? `No shared capture. Desktop MCP audio sharing is inactive. ${pageClips}`
        : error;
      return { isError: true, content: [{ type: 'text', text }] };
    }
    return audioResult(data, range);
  });
}

await server.connect(new StdioServerTransport());
