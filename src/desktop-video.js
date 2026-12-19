import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { sourceUrl } from './watch.js';
import { partition } from '../extension/timeline.js';
import { receive } from '../skills/drachensinn/scripts/receive.mjs';

const metadata = z.object({
  index: z.number().int().positive(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive().max(1201000),
  bytes: z.number().int().min(32).max(4194304),
  sha256: z.string().regex(/^[a-f0-9]{64}$/)
});

function result(body, isError = false) {
  return { isError, content: [{ type: 'text', text: JSON.stringify(body) }] };
}

// The MCP server never reads a browser profile or arbitrary paths. A local
// client can retrieve only the file its own session just handed off.
export function registerDesktopVideo(server) {
  const pending = new Map();
  let stopped = false;
  server.registerTool('watch_bilibili', {
    description: 'Watch or hear a user-supplied Bilibili BV video with original sound. ' +
      'Works with the Drachensinn Chrome page clips, independently of hear_latest or recording. ' +
      'URL alone returns the Chrome workflow. With clip metadata, opens a one-use loopback form ' +
      'for that WebM. Query with the returned receipt to get the verified temporary video path. ' +
      'Requires Chrome and video analysis on this computer. Does not download from the source URL.',
    inputSchema: {
      url: z.string().max(2048).describe('Original HTTPS www.bilibili.com/video/BV link, including part if applicable'),
      clip: metadata.optional().describe('Selected ready segment from the page. Omit when using a receipt.'),
      receipt: z.string().uuid().optional(),
      release: z.boolean().optional().describe('Remove this receipt and its temporary clip after analysis.')
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  }, async ({ url, clip, receipt, release }) => {
    let page;
    try { page = sourceUrl(url); } catch { return result({ error: 'Expected a single public BV page.' }, true); }
    if (stopped || (receipt && clip) || (release && !receipt))
      return result({ error: 'Invalid video request.' }, true);
    if (receipt) {
      const entry = pending.get(receipt);
      if (!entry || entry.page !== page || !entry.receiver)
        return result({ error: 'Receipt missing, expired or for another video.' }, true);
      if (release) {
        await entry.receiver.close();
        return result({ state: 'released' });
      }
      if (!entry.media) return result({ state: 'waiting' });
      return result({ state: 'ready', ...entry.clip, path: entry.media.path, mime: 'video/webm',
        next: 'Use this local file with video understanding for frames and audio. Add startMs to the in-clip time in ms.' });
    }
    if (!clip) return result({
      state: 'needs_page_clip', page,
      next: 'Open the original page in connected external Chrome. Pause if playing. Locate Drachenauge 视频片段与原声. ' +
        'Select the requested segment, then read data-clip on [data-drachenauge] when ready. ' +
        'Read each readonly textarea[data-chunk] value separately in the browser tool, checking generation and order. ' +
        'Call watch_bilibili with url and the ready clip metadata, without the payload. No recording is needed.'
    });
    const last = partition(clip.endMs).at(-1);
    if (last.start !== clip.startMs || clip.index !== 1 + last.start / 9000)
      return result({ error: 'Invalid original timeline.' }, true);
    if (pending.size >= 8) return result({ error: 'Release an earlier clip first.' }, true);
    const token = randomUUID();
    const entry = { page, clip };
    pending.set(token, entry);
    try {
      entry.receiver = await receive(clip.bytes, clip.sha256, (data) => { entry.media = data; },
        () => pending.delete(token));
      if (stopped) {
        await entry.receiver.close();
        return result({ error: 'Session closed.' }, true);
      }
      return result({
        state: 'waiting', receipt: token, localForm: entry.receiver.url,
        next: 'On the same computer, open only this localForm in a separate Chrome tab. Verify loopback address, ' +
          'byte count and SHA-256. Fill the matching Base64 fields with the original chunks using the browser tool, ' +
          'submit 校验并生成 WebM, then call watch_bilibili with url and receipt. The form expires in 5 minutes ' +
          'and the file is removed after 10 minutes or earlier on release. Keep all payloads and paths private.'
      });
    } catch {
      pending.delete(token);
      return result({ error: 'Unable to start the local receiver.' }, true);
    }
  });
  return async () => {
    stopped = true;
    await Promise.all([...pending.values()].map((entry) => entry.receiver?.close()));
  };
}
