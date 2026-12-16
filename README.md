# Drachenohr

*Give your AI a sense of hearing.*

Drachenohr began with a simple wish — to watch Bilibili videos with an AI companion and laugh at the same joke. The assistant could read the chat on screen, but it missed the deadpan delivery, the pause and the perfectly timed sound effect.

**Status — design stage.** This repository contains the project brief and implementation handoff. No extension or MCP server is available yet.

## What the first version should do

While a video plays, the user activates Drachenohr for that tab. The assistant can then request a short audio clip that matches the moment it just saw. The user keeps hearing the video and can stop capture at any time.

Existing browser controls already provide playback, seeking and sampled screenshots. Drachenohr will focus on audio. Keep speech, music, laughter and silence intact. A transcript alone would lose much of what makes a scene work.

## Implementation handoff

### First experiment — can the model hear the clip?

Start with a small local MCP tool and a known audio fixture. Try local Codex and ChatGPT separately, where a connection is available. Record the client version, connection method, audio format and observed result.

Use a clip with speech and an unexpected nonverbal sound. Keep the sound and its timing out of the filename, metadata and prompt. Ask the model to describe what it heard and in what order. Repeat with a different sound. A successful tool call or a playable attachment alone does not establish that the model received audio.

If a client only exposes text or a file reference, document that limitation. Check whether the client can pass the file to a media reader before building a live bridge. Support for uploaded videos does not establish support for audio returned by MCP.

### Then connect one browser tab

1. Prototype a Chrome extension using [chrome.tabCapture](https://developer.chrome.com/docs/extensions/reference/api/tabCapture) after an explicit user action. Preserve audible playback and show when capture is active.
2. Keep a short rolling buffer locally. Start with five-second clips and expose the latest complete clip through the tested delivery path. Include its format and time range.
3. For a single video player, pair capture time with the player's media time. Start a new segment after a seek. Account for pauses and playback speed. Mark timing as unknown when the player clock is unavailable.
4. Stop on user request or tab closure and clear the buffer. Capture only the selected tab. Leave microphone and desktop audio out of scope. Make any transfer to a remote model explicit.

### First demo

Play a clip with a visible action and a distinctive sound. Ask the assistant to relate the sound to the action, seek to a different scene and repeat. Confirm the second response uses fresh audio and that stopping capture prevents further reads.

Defer continuous streaming, video capture, full-media downloads and additional browser support until this interaction works.

---

## 中文交接摘要

Drachenohr（龙之耳）的起点是和 AI 一起刷 B 站。浏览器已经能控制播放、跳转和截图，首版只补上声音，让模型能把语气、停顿、配乐和音效与当时的画面对上。

**接手后先验证模型能否听见。** 用本地短音频分别测试 Codex 和 ChatGPT 的 MCP 接入，确认模型能辨认提示词里没写出的声音及其先后顺序。记录实测可用的路径和限制，再接 Chrome 单标签页采集。能上传视频、能播放附件、模型能直接理解工具返回的音频，是三件需要分开验证的事。

首个演示只需跑通一段带时间戳的音频与画面对齐，跳转后不串段，停止后不再提供音频。默认本地短暂缓存，由用户明确开启采集并决定是否向远端发送。
