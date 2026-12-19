# Drachensinn · 龙之感知

Drachensinn 让 AI 助手按原片时间轴理解视频。项目的目标是让助手能回到同一时刻，既听清一句话的语气，也看见说话时的动作和表情。

| 模块 | 功能 | 进度 |
| --- | --- | --- |
| **Drachenohr · 龙之耳** | 将原声切成带时间戳的独立 WAV 片段，供助手按顺序听取或跳到指定位置复听。 | [0.5.1 已发布](GUIDE.md) |
| **Drachenauge · 龙之眼** | 计划沿用相同的分段边界，提供保留原声、可独立解码的视频切片。 | [原型验证中，尚未发布](DRACHENAUGE.md) |

## 下载 Drachenohr

**Drachenohr 0.5.1** · [Chrome 扩展](https://github.com/projectaloysia/drachensinn/releases/download/v0.5.1/Drachenohr-Browser-0.5.1.zip) · [Windows 安装包](https://github.com/projectaloysia/drachensinn/releases/download/v0.5.1/Drachenohr-Companion-0.5.1-windows-x64.exe) · [使用指南](GUIDE.md) · [测试记录](EXPERIMENT.md)

## 使用 Drachenohr

打开支持的 B 站视频后，扩展会自动准备原声片段。快进或后退只改变当前位置，无需重新提取、复制或手动上传。扩展不在 ChatGPT 网页运行，不解析回复，也不接触剪贴板。

1. 在桌面 Chrome 116+ 的 `chrome://extensions/` 中加载解压后的 Browser 目录或源码 [extension/](extension/)。从旧版升级时重新加载扩展，再刷新已有的 B 站和 ChatGPT 页面，退出旧脚本。
2. 正常播放支持的视频即可。自动原声默认开启，保留之前明确关闭的设置。进度会自动跟随，暂停时保留定位，播放结束、换片或离开页面时释放。
3. 在网页版 ChatGPT 里用官方 Chrome 工具观看同一视频，直接问内容即可。无需特殊提示词。模型对浏览器和原声的访问能力、实际读取了哪些片段，取决于本次任务。

**范围**　支持可直接读取的 B 站 BV 短视频，最长 20 分钟，浏览器音轨最大 48 MiB。静态片段在视频页面可读，网页和获准访问的浏览器工具可能读取它们。仅使用有权分享的内容。读取失败不会自动改录系统、麦克风或标签页。

## 本机同步播放器

原页未提供可读取的音轨时，可以另选独立播放器。使用 B 站原链接不需要这一步。需 Node.js 22.14+、yt-dlp 和 FFmpeg。后两项需自行安装并加入 PATH。

```sh
npm run watch -- "https://www.bilibili.com/video/BV1qJUuzcEoi/"
```

把命令输出的本机播放器地址交给 ChatGPT 的 Chrome 工具。标题和画面旁会显示同一套音轨控件。仅监听 127.0.0.1，使用随机地址，持有地址的本机客户端可读，按 Ctrl+C 停止。详见[限制和隐私](GUIDE.md)。

## 可选桌面接入

Windows x64 安装包提供 Browser 和 Companion 两种模式。没找到 Codex 时默认只准备扩展。选择 Companion 可注册当前用户的 Chrome Native Messaging 主机并按需添加本地 Codex MCP 服务。首次授权后无需手输配对码。Chrome 扩展仍需手动加载。

也可使用其他本机 stdio 客户端。详见[桌面安装和升级](windows/Windows.txt)与[构建说明](windows/BUILD.md)。只在你勾选本次 MCP 共享后，客户端才能通过 `hear_latest` 请求音频。请只对可信的本地用户环境和有权分享的内容开启共享。

## Browser quick start

Drachensinn aims to give AI assistants access to sound and images on a shared video timeline. **Drachenohr** (audio) is available in version 0.5.1. **[Drachenauge](DRACHENAUGE.md)** (video clips with synchronized audio) is still experimental and is not included in this release.

Load the unpacked extension in Chrome 116+ and refresh any old tabs. Supported Bilibili videos get stable, timestamped WAV sources automatically. The current segment follows playback. End of playback, navigation and disabling audio release the sources. Page scripts and authorized browser tools can access these clips. The extension does not run on ChatGPT or write to the clipboard.

The optional local player runs with `npm run watch -- "<public Bilibili BV URL>"` and needs yt-dlp and FFmpeg on PATH. Only clients with access to the loopback address and its random path can open the session. Stop the server with Ctrl+C. Desktop MCP caching is separate, optional and off by default.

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

Set `CHROMIUM` to a Chrome for Testing executable for the browser tests. Run these in sequence. The extension tests use clean temporary profiles, an intercepted chat fixture, and the bundled demo. The browser integration test uses a local demo. See the [experiment log](EXPERIMENT.md) for coverage and limitations.

| Local MCP mode | Command | Tool |
| --- | --- | --- |
| Blind listening | `node /absolute/path/src/server.js --fixtures` | `hear_fixture` with string `sample` of `01` or `02` |
| Live sharing | `node /absolute/path/src/server.js` | `hear_latest` with no arguments |

The live service returns a mono 16 kHz PCM16 WAV and JSON timing. Windows Companion prefers a per-user named pipe. Manual pairing remains available over loopback. For a manual bridge run `npm run pair` and keep the code private. Run `npm run demo` for the two-scene demo. Never expose the loopback ports publicly.
