# Drachenohr · 龙之耳

*Give your AI a sense of hearing.*

一起看视频时，台词可以抄下来，停顿、语气和突然出现的音效却很难复述。龙之耳让 ChatGPT 在需要时请求听音，由你确认录制哪个 Chrome 标签页。**开始、停止、提取可以分开操作。**

**0.4.1** · [下载 Browser 扩展](https://github.com/projectaloysia/drachenohr/releases/download/v0.4.1/Drachenohr-Browser-0.4.1.zip) · [可选的 Windows Companion](https://github.com/projectaloysia/drachenohr/releases/download/v0.4.1/Drachenohr-Companion-0.4.1-windows-x64.exe) · [使用指南](GUIDE.md) · [测试记录](EXPERIMENT.md)

## 先在 ChatGPT 网页试一次

1. 解压 Browser 到固定目录。在 Chrome 地址栏输入 `chrome://extensions/`，开启开发者模式，点击「加载已解压的扩展程序」，选中包含 `manifest.json` 的文件夹。源码用户可直接选 [extension/](extension/)。
2. 在 Chrome 工具栏点龙之耳，打开一次 **「全局唤听」**。刷新已打开的 [ChatGPT](https://chatgpt.com/) 页面。新老对话都能用，无需逐条复制指令。
3. 在 ChatGPT 页打开扩展，看到「当前对话已连接，唤听已开启」即可正常输入问题，例如「帮我听一下隔壁视频里说了什么」。扩展会在草稿末尾自动补充一段可见、可编辑的调用说明。你照常发送，已识别到说明的对话会跳过。
4. 让 ChatGPT「开始录音」。在龙之耳确认窗选择 Chrome 标签页，勾选共享音频。默认按钮授权本次对话在会话内多次提取。若想逐次确认，请先勾选「每次提取前再问我」。
5. 听到关键片段时说「提取最近 20 秒」。也可以先说「停止录音」，随后再说「提取全部缓存」。**停止不会添加附件，提取不会中断录音。** 附件加入原对话草稿时网站可能立即上传，消息由你发送。

| 你可以说 | 助手在新回复中单独写一行 |
| --- | --- |
| 开始录音 | `[[DRACHENOHR:START]]` |
| 提取最近 20 秒 | `[[DRACHENOHR:EXTRACT:20]]` |
| 停止录音 | `[[DRACHENOHR:STOP]]` |
| 提取全部缓存 | `[[DRACHENOHR:EXTRACT]]` |
| 定时录一段或取视频页预先缓存的片段 | `[[DRACHENOHR:LISTEN]]` |

如果对话里只出现了指令，先看网页右侧有没有声波按钮。0.4.1 已适配新版 ChatGPT 的输入框和最终回答。请在扩展管理页重新加载扩展，再刷新对话。历史指令不会重放，请重新发起一次请求。

**按需录音不限时**，滚动保留最近 5 分钟。提取可指定 1 至 300 整秒，未录够时取已有部分。停止后缓存不会定时过期，仍可反复提取。关闭录音窗、切换对话或撤销授权会结束会话并清空缓存。ChatGPT 只能在生成新回复时发出指令，无法在回复结束后自行定时唤醒。要精确把握停点，可以直接用录音窗里的按钮。

**定时录音**默认 30 秒，支持 5、15、30 秒或 1、2、3、5 分钟，录满自动停止。也可以先在视频页开启缓存，再请求听取刚才的声音。网页功能无需 Codex、Node.js、API 密钥或额外服务器。

网页唤听是扩展识别当前会话新回复中的约定标记。它不注册 ChatGPT 云端工具。添加草稿附件时网站就可能上传文件。页面结构、WAV 支持及模型音频能力会影响结果。扩展也提供本地播放和下载。ChatGPT 云浏览器里的标签页不在本机选择器中。

## 可选桌面接入

Windows x64 安装包提供 Browser 和 Companion 两种模式。没找到 Codex 时默认只准备扩展。选择 Companion 可注册当前用户的 Chrome Native Messaging 主机并按需添加本地 Codex MCP 服务。首次授权后无需手输配对码。Chrome 扩展仍需手动加载。

也可使用其他本机 stdio 客户端。详见[桌面安装和升级](windows/Windows.txt)与[构建说明](windows/BUILD.md)。只在你勾选本次 MCP 共享后，客户端才能通过 `hear_latest` 请求音频。请只对可信的本地用户环境和有权分享的内容开启共享。

## Browser quick start

Use desktop Chrome 116 or later. Extract the Browser ZIP, enable developer mode at `chrome://extensions/`, and load the folder containing `manifest.json`. Turn on **全局唤听** in the extension popup once and refresh open chatgpt.com pages. Type normally in a new or existing chat. A visible, editable listening instruction is added to your draft if needed. Send your question as usual. Ask the assistant to start recording, then choose a tab and share its audio. This allows repeated extraction into that chat’s draft unless you select **每次提取前再问我** to approve each request. Ask for the last 20 seconds or the entire buffer during recording or after stopping. On-demand recording has no time limit. The window keeps the latest five minutes of audio, even after you stop. Closing it clears the buffer. You send each message yourself. Timed capture remains available with a 30-second default.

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
