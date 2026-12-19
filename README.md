# Drachensinn · 龙之感知

Drachensinn 让 AI 助手按原片时间轴理解视频。项目的目标是让助手能回到同一时刻，既听清一句话的语气，也看见说话时的动作和表情。

| 模块 | 功能 | 进度 |
| --- | --- | --- |
| **Drachenohr · 龙之耳** | 将原声切成带时间戳的独立 WAV 片段，供助手按顺序听取或跳到指定位置复听。 | [0.5.1 已发布](GUIDE.md) |
| **Drachenauge · 龙之眼** | 在 B 站原页按同一时间轴生成独立 WebM 声画文件，按段读取、跳转或复查。 | [0.6.0 已发布](https://github.com/projectaloysia/drachensinn/releases/tag/v0.6.0) |

## 下载和使用 Drachensinn 0.6.0

**[下载 Chrome 扩展 ZIP](https://github.com/projectaloysia/drachensinn/releases/download/v0.6.0/drachensinn-browser-0.6.0.zip)** · [SHA-256 校验值](https://github.com/projectaloysia/drachensinn/releases/download/v0.6.0/SHA256SUMS.txt) · [使用指南](GUIDE.md)

1. 在桌面 Chrome 的 `chrome://extensions/` 开启开发者模式，选择「加载已解压的扩展程序」，选中 **`dist/drachensinn/`** 或交付 ZIP 解压后含 `manifest.json` 的目录。源码用户先运行 `npm ci` 和 `npm run build`（Node.js 22.14+）。沿用原扩展 ID，旧版升级见[使用指南](GUIDE.md)。
2. 在能使用该 Chrome 和视频理解工具的网页版 GPT 新对话里，只发下面这句话。

> 你看看这个视频 https://www.bilibili.com/video/BV1XAULzKEse/

首次安装默认开启。原页自动准备 WAV 和第一段带原声的视频，预取下一段。播放进度和正在读取的片段互相独立。暂停后仍能读完整片。关闭「同时提供视频片段」可只用 Drachenohr，开启「仅提供 WebM」可只用 Drachenauge，关闭「自动原声」释放两者。原页无需 Node.js 服务、FFmpeg、桌面伴侣或用户上传文件。

**实测结果**　用户已反馈网页版 GPT 实机测试成功。隔离 Chrome 从示例原页读回并独立解码全部 16 段，Codex 视频工具分析了其中第一段。不同会话的工具权限和实际读取范围可能不同。见[五项验收记录](EXPERIMENT.md)与[页面协议](DRACHENAUGE.md)。

**范围**　仅处理有权分享、可直接读取的 BV 视频，最长 20 分钟。音轨最大 48 MiB，画面源最大 512 MiB，需支持范围读取和 WebCodecs。页面脚本和获准使用该页的工具可读取片段。扩展不访问 ChatGPT 页面、不解析聊天、不使用剪贴板，自动模式不会录制麦克风、系统或标签页。

**固定演示**　构建后运行 `npm run demo`，打开 [127.0.0.1:4318/eye/](http://127.0.0.1:4318/eye/)。无需扩展或 B 站访问。只提供仓库已有的演示素材，适合单独验证 Chrome 到助手的传输。

**已发布的音频版**　Drachenohr 0.5.1 · [Chrome 扩展](https://github.com/projectaloysia/drachensinn/releases/download/v0.5.1/Drachenohr-Browser-0.5.1.zip) · [Windows 安装包](https://github.com/projectaloysia/drachensinn/releases/download/v0.5.1/Drachenohr-Companion-0.5.1-windows-x64.exe)。这两个旧包均不含 Drachenauge。

## 本机同步播放器

原页媒体不可读时，可以另选独立播放器。源码构建后，需另装 yt-dlp 和 FFmpeg 并加入 PATH。

```sh
npm run watch -- "https://www.bilibili.com/video/BV1qJUuzcEoi/"
```

把命令输出的本机播放器地址交给 ChatGPT 的 Chrome 工具。画面旁会显示相同的声画和 WAV 控件。仅监听 127.0.0.1，使用随机地址，持有地址的本机客户端可读，按 Ctrl+C 停止。详见[限制和隐私](GUIDE.md)。

## 可选桌面接入

Windows x64 安装包提供 Browser 和 Companion 两种模式。没找到 Codex 时默认只准备扩展。选择 Companion 可注册当前用户的 Chrome Native Messaging 主机并按需添加本地 Codex MCP 服务。首次授权后无需手输配对码。Chrome 扩展仍需手动加载。

也可使用其他本机 stdio 客户端。详见[桌面安装和升级](windows/Windows.txt)与[构建说明](windows/BUILD.md)。只在你勾选本次 MCP 共享后，客户端才能通过 `hear_latest` 请求音频。请只对可信的本地用户环境和有权分享的内容开启共享。

## Browser quick start

Drachensinn 0.6.0 pairs independent WAV tracks with self-contained VP9/Opus WebM clips. [Download the Chrome extension](https://github.com/projectaloysia/drachensinn/releases/download/v0.6.0/drachensinn-browser-0.6.0.zip), extract it and load the folder containing `manifest.json`. Open a supported public Bilibili BV link. The first segment is prepared automatically, including when paused. A user reported a successful test in ChatGPT on the web. Tool availability and coverage vary by session.

Load the unpacked extension in Chrome 116+ and refresh any old tabs. Supported Bilibili videos get stable, timestamped WAV sources automatically. The current segment follows playback. End of playback, navigation and disabling audio release the sources. Page scripts and authorized browser tools can access these clips. The extension does not run on ChatGPT or write to the clipboard.

The optional local player runs with `npm run watch -- "<public Bilibili BV URL>"` and needs yt-dlp and FFmpeg on PATH. Only clients with access to the loopback address and its random path can open the session. Stop the server with Ctrl+C. Desktop MCP caching is separate, optional and off by default.

## Development

Use Node.js 22.14+ and npm to build and test. The build bundles Mediabunny locally, includes its MPL-2.0 license and copies only extension assets to the output directory.

```sh
npm ci
npm run build
npm test
npm run test:chat
npm run test:browser
npm run test:timeline
npm run test:extension
```

Set `CHROMIUM` to a Chrome for Testing executable for the browser tests. Run these in sequence. The extension tests use clean temporary profiles, an intercepted chat fixture, and the bundled demo. The browser integration test uses a local demo. See the [experiment log](EXPERIMENT.md) for coverage and limitations.

| Local MCP mode | Command | Tool |
| --- | --- | --- |
| Blind listening | `node /absolute/path/src/server.js --fixtures` | `hear_fixture` with string `sample` of `01` or `02` |
| Live sharing | `node /absolute/path/src/server.js` | `hear_latest` with no arguments |

The live service returns a mono 16 kHz PCM16 WAV and JSON timing. Windows Companion prefers a per-user named pipe. Manual pairing remains available over loopback. For a manual bridge run `npm run pair` and keep the code private. Run `npm run demo` for the two-scene demo. Never expose the loopback ports publicly.
