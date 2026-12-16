# Drachenohr · 龙之耳

*Give your AI a sense of hearing.*

一起看视频时，台词可以抄下来，停顿、语气和突然出现的音效却很难复述。龙之耳让你从指定的 Chrome 标签页取出五秒原声，试听后决定是否分享。

**0.2.0** · [下载 Browser 扩展](https://github.com/projectaloysia/drachenohr/releases/download/v0.2.0/Drachenohr-Browser-0.2.0.zip) · [可选的 Windows Companion](https://github.com/projectaloysia/drachenohr/releases/download/v0.2.0/Drachenohr-Companion-0.2.0-windows-x64.exe) · [使用指南](GUIDE.md) · [测试记录](EXPERIMENT.md)

## 先在 ChatGPT 网页试一次

1. 解压 Browser 到固定目录。在 Chrome 地址栏输入 `chrome://extensions/`，开启开发者模式，点击「加载已解压的扩展程序」，选中包含 `manifest.json` 的文件夹。源码用户可直接选 [extension/](extension/)。
2. 在同一个 Chrome 配置里打开视频和 [ChatGPT](https://chatgpt.com/)，刷新已有的对话页。点击右侧声波浮钮，选择「复制唤听指令」，把指令粘贴到对话中并发送。
3. 当新回复用单独一行写出 `[[DRACHENOHR:LISTEN]]`，扩展会弹出请求。也可直接点「听 5 秒」。选择正在播放的标签页并共享标签页音频。试听后点「仅这一次，加入草稿」，检查附件再自行发送。

**想听刚才的五秒？** 先在视频页点击扩展并开始本地缓存，保持 MCP 选项关闭。收到请求时龙之耳会保留当时的五秒，等待确认。没有提前缓存时只能录接下来的五秒。网页功能无需 Codex、Node.js、API 密钥或额外服务器。

网页唤听是扩展识别当前会话新回复中的约定标记。它不注册 ChatGPT 云端工具。添加草稿附件时网站就可能上传文件。页面结构、WAV 支持及模型音频能力会影响结果。扩展也提供本地播放和下载。ChatGPT 云浏览器里的标签页不在本机选择器中。

## 可选桌面接入

Windows x64 安装包提供 Browser 和 Companion 两种模式。没找到 Codex 时默认只准备扩展。选择 Companion 可注册当前用户的 Chrome Native Messaging 主机并按需添加本地 Codex MCP 服务。首次授权后无需手输配对码。Chrome 扩展仍需手动加载。

也可使用其他本机 stdio 客户端。详见[桌面安装和升级](windows/Windows.txt)与[构建说明](windows/BUILD.md)。只在你勾选本次 MCP 共享后，客户端才能通过 `hear_latest` 请求音频。请只对可信的本地用户环境和有权分享的内容开启共享。

## Browser quick start

Use desktop Chrome 116 or later. Extract the Browser ZIP, enable developer mode at `chrome://extensions/`, and load the folder containing `manifest.json`. Refresh chatgpt.com. Open the waveform button and choose **听 5 秒** for a manual request. For assistant requests, use **复制唤听指令** and send the copied prompt in the current conversation. An assistant reply with the marker on its own line opens a consent window. Select a playing tab with audio, review the clip and approve adding it to the draft. You send the message yourself.

The extension has no backend dependency. A website can upload attachments immediately. A draft attachment does not guarantee model audio support. You can preview or download the WAV locally. Only local tabs are available.

## Development

Node.js 22.14+ and npm are required for the optional server and tests. The extension loads directly from source.

```sh
npm ci
npm test
npm run test:chat
npm run test:browser
npm run test:extension
```

Set `CHROMIUM` to a Chrome for Testing executable for the browser tests. Run these in sequence. The last test uses a clean temporary profile, an intercepted chat fixture, and the bundled demo. It plays a quiet test tone. See the [experiment log](EXPERIMENT.md) for coverage and limitations.

| Local MCP mode | Command | Tool |
| --- | --- | --- |
| Blind listening | `node /absolute/path/src/server.js --fixtures` | `hear_fixture` with string `sample` of `01` or `02` |
| Live sharing | `node /absolute/path/src/server.js` | `hear_latest` with no arguments |

The live service returns a mono 16 kHz PCM16 WAV and JSON timing. Windows Companion prefers a per-user named pipe. Manual pairing remains available over loopback. For a manual bridge run `npm run pair` and keep the code private. Run `npm run demo` for the two-scene demo. Never expose the loopback ports publicly.
