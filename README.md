# Drachenohr · 龙之耳

*Give your AI a sense of hearing.*

[中文使用指南](GUIDE.md) · [听辨实验记录](EXPERIMENT.md)

Drachenohr began with a simple wish — to watch Bilibili videos with an AI companion and laugh at the same joke. The assistant could read the chat on screen, but it missed the deadpan delivery, the pause and the perfectly timed sound effect.

**Version 0.1 is a local prototype.** A Chrome extension keeps the last five seconds of audio from one tab in memory. If you enable sharing for that session, a paired Model Context Protocol (MCP) client can request the clip and its timestamps. Your existing browser tools can supply the matching screenshots.

龙之耳让 AI 有机会听见刚才那一幕。扩展只在你选定的标签页缓存最近五秒声音，每次采集都需要单独授权才能分享给 MCP 客户端。建议先用两段合成音频确认模型真的能听见，再试[单标签页演示](GUIDE.md)。

## Try the listening test first

Use Node.js 22.14 or later and npm. Run these commands from the repository root.

```sh
npm ci
npm test
```

Configure a local stdio MCP client to launch the server. The two modes expose different tools. Replace `/path/to/drachenohr` with the absolute path to this checkout.

| Mode | Command the client launches | Tool |
| --- | --- | --- |
| Listening test | `node /path/to/drachenohr/src/server.js --fixtures` | `hear_fixture` accepts `sample` as the string `"01"` or `"02"` |
| Live capture | `node /path/to/drachenohr/src/server.js` | `hear_latest` takes no arguments |

Start with the listening test. It requires no browser or pairing. In a fresh session without access to the answer key, use this prompt.

> Call hear_fixture for samples 01 and 02 in turn. Describe what you hear in each clip, in order. If you can't listen to the audio, say what you received. Don't inspect project files.

Record both answers before checking the [answer key](fixtures/KEY.md). A playable attachment alone cannot establish whether the model heard the audio. If the client only shows text or a file reference, check whether it can forward the MCP audio block to an audio reader.

## Connect one Chrome tab

Use desktop Chrome 116+ with unpacked extensions enabled. Run Chrome and the MCP client on the same computer. A remote chat service cannot connect directly to the local stdio server.

1. Run `npm run pair` locally. Keep the pairing code private and enter it only in the extension.
2. Configure the client for **live capture** using the table above and start a new session. Only one live server can listen on loopback port 4317.
3. Open `chrome://extensions`, enable **Developer mode**, select **Load unpacked**, and choose [extension/](extension/). No build step is needed.
4. Run `npm run demo` and open the local address printed by the terminal. Play the first scene, open the extension, check **允许 MCP 客户端读取本次音频**, enter the pairing code and click **开始采集当前标签页**.
5. Once connected, play scene 01 for about six seconds, then pause. Provide a screenshot and ask the assistant to call `hear_latest` and relate the sound to the action.
6. Jump to scene 02. An immediate read should fail while the buffer refills. After another six seconds, check for a new segment, new timestamps and a different sound. Stop capture and confirm that further reads fail.

## What the client receives

Each successful read returns a five-second mono WAV (16 kHz, PCM16) and JSON timing information. The live tool reports Unix milliseconds for capture time and estimates player positions in seconds when it can observe a single video in the main document.

Pausing holds the last complete clip. Resuming playback, changing speed or seeking starts a fresh window. If the player clock is unavailable, media times are `null` and seeks may go undetected. Restart capture after seeking in that case.

**Sharing is off by default.** The extension captures all sound in the selected tab, including notifications. It requests no microphone, desktop audio or video. While sharing is enabled, the paired client can request clips repeatedly and may forward them to a remote model. Stopping capture clears the local buffer and blocks future reads. It cannot recall copies already sent.

## Verification and limitations

- Both blind listening samples were identified correctly when the host explicitly passed the MCP audio blocks to an audio reader. Native audio delivery in Codex CLI and ChatGPT remains unverified.
- `npm run test:browser` exercises the popup, demo video, Web Audio processing, pairing and MCP reads. It simulates Chrome extension APIs using the video's audio stream. The test uses `/usr/bin/chromium` by default. Set `CHROMIUM` to override it. Keep ports 4317 and 4318 free for tests.
- Native [chrome.tabCapture](https://developer.chrome.com/docs/extensions/reference/api/tabCapture) permissions, audible playback during capture and Bilibili compatibility still need a manual Chrome run. See the [experiment log](EXPERIMENT.md) for the tested client versions and results.
