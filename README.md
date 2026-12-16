# Drachenohr · 龙之耳

*Give your AI a sense of hearing.*

一起看视频时，台词可以抄下来，停顿、语气和突然出现的音效却很难复述。龙之耳让 ChatGPT 在需要时请求听音，由你确认录制哪个 Chrome 标签页。**默认 30 秒，最长 5 分钟。**

**0.3.0** · [下载 Browser 扩展](https://github.com/projectaloysia/drachenohr/releases/download/v0.3.0/Drachenohr-Browser-0.3.0.zip) · [可选的 Windows Companion](https://github.com/projectaloysia/drachenohr/releases/download/v0.3.0/Drachenohr-Companion-0.3.0-windows-x64.exe) · [使用指南](GUIDE.md) · [测试记录](EXPERIMENT.md)

## 先在 ChatGPT 网页试一次

1. 解压 Browser 到固定目录。在 Chrome 地址栏输入 `chrome://extensions/`，开启开发者模式，点击「加载已解压的扩展程序」，选中包含 `manifest.json` 的文件夹。源码用户可直接选 [extension/](extension/)。
2. 在 Chrome 工具栏点龙之耳，打开一次 **「全局唤听」**。刷新已打开的 [ChatGPT](https://chatgpt.com/) 页面。新老对话都能用，无需逐条复制指令。
3. 正常输入问题，例如「帮我听一下隔壁视频里说了什么」。扩展会在草稿末尾自动补充一段可见、可编辑的调用说明。你照常发送，已识别到说明的对话会跳过。
4. 当助手的新回复独占一行写出 `[[DRACHENOHR:LISTEN]]` 时，龙之耳会弹窗。确认时长并在 Chrome 里选择共享音频的标签页，录满自动尝试加入原对话草稿。网站这时可能立即上传音频。可预先勾选「先试听再决定」。**消息仍由你发送。**

**可以选 5、15、30 秒或 1、2、3、5 分钟。** 看 YouTube 时可以等广告结束，再选播放页，录制接下来的内容。录满自动停止，途中可以取消。5 分钟的 WAV 约 9.6 MB。

**想听刚才的声音？** 提前在视频页点击扩展，选好缓存时长，保持 MCP 选项关闭并开始采集。缓存满后，收到请求时龙之耳会保留那一刻之前的完整片段，等待确认。网页功能无需 Codex、Node.js、API 密钥或额外服务器。

网页唤听是扩展识别当前会话新回复中的约定标记。它不注册 ChatGPT 云端工具。添加草稿附件时网站就可能上传文件。页面结构、WAV 支持及模型音频能力会影响结果。扩展也提供本地播放和下载。ChatGPT 云浏览器里的标签页不在本机选择器中。

## 可选桌面接入

Windows x64 安装包提供 Browser 和 Companion 两种模式。没找到 Codex 时默认只准备扩展。选择 Companion 可注册当前用户的 Chrome Native Messaging 主机并按需添加本地 Codex MCP 服务。首次授权后无需手输配对码。Chrome 扩展仍需手动加载。

也可使用其他本机 stdio 客户端。详见[桌面安装和升级](windows/Windows.txt)与[构建说明](windows/BUILD.md)。只在你勾选本次 MCP 共享后，客户端才能通过 `hear_latest` 请求音频。请只对可信的本地用户环境和有权分享的内容开启共享。

## Browser quick start

Use desktop Chrome 116 or later. Extract the Browser ZIP, enable developer mode at `chrome://extensions/`, and load the folder containing `manifest.json`. Turn on **全局唤听** in the extension popup once and refresh open chatgpt.com pages. Type normally in a new or existing chat. A visible, editable listening instruction is added to your draft if needed. Send your question as usual. A new assistant reply with the marker on its own line opens a consent window. Choose a playing tab and share its audio. Once you confirm, a recording of 5 seconds to 5 minutes (30 seconds by default) is attached to the original draft. Check **先试听再决定** if you want to review it first. You send the message yourself.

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

Set `CHROMIUM` to a Chrome for Testing executable for the browser tests. Run these in sequence. The last test uses a clean temporary profile, an intercepted chat fixture, and the bundled demo. It plays a quiet test tone. Set the environment variable `TEST_SECONDS=300` to exercise a full five-minute capture. See the [experiment log](EXPERIMENT.md) for coverage and limitations.

| Local MCP mode | Command | Tool |
| --- | --- | --- |
| Blind listening | `node /absolute/path/src/server.js --fixtures` | `hear_fixture` with string `sample` of `01` or `02` |
| Live sharing | `node /absolute/path/src/server.js` | `hear_latest` with no arguments |

The live service returns a mono 16 kHz PCM16 WAV and JSON timing. Windows Companion prefers a per-user named pipe. Manual pairing remains available over loopback. For a manual bridge run `npm run pair` and keep the code private. Run `npm run demo` for the two-scene demo. Never expose the loopback ports publicly.
