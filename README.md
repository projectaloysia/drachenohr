# Drachenohr · 龙之耳

*Give your AI a sense of hearing.*

龙之耳把视频原声按播放进度切成可独立读取的 WAV。通过 ChatGPT 的 Chrome 工具看视频时，助手可以在同一轮里取原声、看画面、再跳到下一个位置。**无需复制指令、上传附件或修改输入框。**

**0.5.0** · [Chrome 扩展](https://github.com/projectaloysia/drachenohr/releases/download/v0.5.0/Drachenohr-Browser-0.5.0.zip) · [Windows 安装包](https://github.com/projectaloysia/drachenohr/releases/download/v0.5.0/Drachenohr-Companion-0.5.0-windows-x64.exe) · [使用指南](GUIDE.md) · [实测记录](EXPERIMENT.md)

## 用 Chrome 看 B 站视频

1. 在 Chrome 116+ 的 `chrome://extensions/` 开启开发者模式，加载解压后的 Browser 目录。源码用户选 [extension/](extension/)。升级时可覆盖原目录后重新加载。0.5.0 新增 B 站视频页访问权限，请核对 Chrome 提示。
2. 点扩展并开启「全局唤听」，刷新已打开的 ChatGPT 和 B 站视频页。播放器出现「视频原声」后即可使用。此路径无需 Codex、桌面服务或 API 密钥。
3. 在网页版 ChatGPT 选择官方 Chrome 工具或指定该标签页，正常提问，例如「看看这个视频，结合画面和声音聊聊它的笑点。」使用能操作本机 Chrome、处理音频的模型。助手是否选取片段由其自行决定。

默认以播放点为中心取 **9 秒**，可改为 3、5、15 或 30 秒。跳转会更新候选时间段，已取出的片段保持不变，重新提取即可换段。模型能分段交替分析，无法保证逐秒听完全片。

开启全局唤听后，支持的 B 站视频页会自动读取播放器已经请求的独立音轨。提取的片段以 WAV 和 Base64 数据在该页提供，页面脚本和获准访问的助手均可能读取。关闭音轨或关掉全局开关可释放页面中的缓存。只处理你有权使用和分享的内容。

## 本机同步播放器

需要复现网页版实测，或原页未提供可读取的音轨时，可使用独立播放器。需 Node.js 22.14+、yt-dlp 和 FFmpeg。后两项需自行安装并加入 PATH。

```sh
npm run watch -- "https://www.bilibili.com/video/BV1qJUuzcEoi/"
```

把命令输出的本机播放器地址交给 ChatGPT 的 Chrome 工具。标题和画面旁会显示同一套音轨控件。仅监听 127.0.0.1，使用随机地址，持有地址的本机客户端可读，按 Ctrl+C 停止。详见[限制和隐私](GUIDE.md)。

**实测范围**　网页版 GPT‑6.3 Astra 在同步播放器中自行发现原声控件，用一条自然语言问题取了三段各 9 秒的音频。原 B 站页面另用隔离 Chrome 加载扩展实测。两项测试使用同一视频和同一套切片代码。

## 可选桌面接入

Windows x64 安装包提供 Browser 和 Companion 两种模式。没找到 Codex 时默认只准备扩展。选择 Companion 可注册当前用户的 Chrome Native Messaging 主机并按需添加本地 Codex MCP 服务。首次授权后无需手输配对码。Chrome 扩展仍需手动加载。

也可使用其他本机 stdio 客户端。详见[桌面安装和升级](windows/Windows.txt)与[构建说明](windows/BUILD.md)。只在你勾选本次 MCP 共享后，客户端才能通过 `hear_latest` 请求音频。请只对可信的本地用户环境和有权分享的内容开启共享。

## Browser quick start

Load the Browser ZIP unpacked in Chrome 116+, enable **全局唤听**, and refresh Bilibili and ChatGPT. Ask ChatGPT to watch an eligible BV video using its Chrome tool. A panel on the video page offers timestamped WAV excerpts centered on the playhead. The extension leaves chat drafts alone. The selected audio is readable on that page. Browser access, audio support and the model’s own choice of actions matter.

The optional local player runs with `npm run watch -- "<public Bilibili BV URL>"` and needs yt-dlp and FFmpeg on PATH. Only clients with access to the loopback address and its random path can open the session. Stop the server with Ctrl+C. Previous manual recording and desktop MCP modes remain available.

## Development

Node.js 22.14+ and npm are required for the optional server and tests. The extension loads directly from source.

```sh
npm ci
npm test
npm run test:chat
npm run test:browser
npm run test:timeline
npm run test:extension
```

Set `CHROMIUM` to a Chrome for Testing executable for the browser tests. Run these in sequence. The extension tests use clean temporary profiles, an intercepted chat fixture, and the bundled demo. The last test plays a quiet test tone. Set the environment variable `TEST_SECONDS=300` to exercise a full five-minute capture. See the [experiment log](EXPERIMENT.md) for coverage and limitations.

| Local MCP mode | Command | Tool |
| --- | --- | --- |
| Blind listening | `node /absolute/path/src/server.js --fixtures` | `hear_fixture` with string `sample` of `01` or `02` |
| Live sharing | `node /absolute/path/src/server.js` | `hear_latest` with no arguments |

The live service returns a mono 16 kHz PCM16 WAV and JSON timing. Windows Companion prefers a per-user named pipe. Manual pairing remains available over loopback. For a manual bridge run `npm run pair` and keep the code private. Run `npm run demo` for the two-scene demo. Never expose the loopback ports publicly.
