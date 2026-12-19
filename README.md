# Drachensinn · 龙之感知

**[下载 Chrome 扩展 v0.6.0](https://github.com/projectaloysia/drachensinn/releases/download/v0.6.0/drachensinn-browser-0.6.0.zip)** · [发布说明](https://github.com/projectaloysia/drachensinn/releases/tag/v0.6.0) · [SHA-256 校验值](https://github.com/projectaloysia/drachensinn/releases/download/v0.6.0/SHA256SUMS.txt) · [使用指南](GUIDE.md)

Drachensinn 让多模态 AI 助手在 B 站视频原页看画面、听原声。画面和声音共用原片时间轴，助手可以从头看，也可以跳回一句对白，复查说话时的语气和表情。

**Drachensinn 0.6.0 是一个整合声画的 Chrome 扩展。** 它默认同时提供带原声的 WebM 视频片段（Drachenauge · 龙之眼）和可单独复听的 WAV 音频片段（Drachenohr · 龙之耳）。

## 在网页版 ChatGPT 中使用

1. 下载并解压扩展 ZIP。在与 ChatGPT 连接的桌面 Chrome 116+ 中打开 `chrome://extensions/`，开启开发者模式，选择「加载已解压的扩展程序」，选中含 `manifest.json` 的 `drachensinn` 文件夹。已有安装请看[升级说明](GUIDE.md)。
2. 在网页版 ChatGPT 中新建能使用官方 Chrome 工具和视频理解工具的对话，直接发一条消息即可。

> 你看看这个视频 https://www.bilibili.com/video/BV1XAULzKEse/

助手打开原页后，扩展会自动准备首段声画、预取下一段，并生成独立音频列表。无需手动选段、下载或上传视频，也无需安装本机服务。

**Windows 用户**也可以在桌面 Chrome 中按以上步骤使用网页版 ChatGPT。项目尚未发布 **ChatGPT Windows App** 专用版本，也未验证该客户端能否直接使用此工作流。旧版 [Windows Companion](#windows-companion) 用于本机音频共享。

## 按需选择输出

| 用法 | 原页提供的文件 | 扩展工具栏设置 |
| --- | --- | --- |
| 看画面，也能单独复听 | 带原声的 WebM 和独立 WAV | 默认开启，无需调整 |
| 只需要带原声的视频 | WebM，省去整片 WAV 列表 | 开启「仅提供 WebM」 |
| 只听原声 | WAV，无需额外读取画面流 | 关闭「同时提供视频片段」 |

每段通常为 9 秒，短于 3 秒的尾段并入上一段。两种格式的分段边界完全一致。比如复查原片 8.5–10 秒时，助手可以连续读取第一段末尾和第二段开头。暂停后仍可取用其他片段，快进或后退不会改写正在读取的数据。播完、换片、离页或关闭「自动原声」总开关时释放片段。

## 支持范围和隐私

- 支持可直接读取的 B 站 BV 视频，最长 20 分钟。音轨上限 48 MiB，画面源上限 512 MiB。浏览器需要支持相应的 WebCodecs 编解码器，画面源需要支持按字节范围读取。
- 仅处理有权分享的内容。页面脚本和获准使用该页面的工具可以读取片段。扩展不访问 ChatGPT 页面，不解析聊天，不使用剪贴板。自动模式不录制麦克风、系统或标签页。
- 已有用户反馈网页版 ChatGPT 实机测试成功。开发测试中，我们用隔离 Chrome 读回两条公开 BV 的全部 23 段，再用 FFmpeg 逐段独立解码。助手实际分析了哪些区间取决于会话能力和任务。详见[实验记录](EXPERIMENT.md)和[页面数据协议](DRACHENAUGE.md)。

## 本机演示和备用播放器

从源码运行时，请先安装 Node.js 22.14+，在仓库根目录依次运行 `npm ci` 和 `npm run build`。构建好的 Chrome 扩展位于 `dist/drachensinn/`。

- **本机演示**　运行 `npm run demo`，打开[声画演示页](http://127.0.0.1:4318/eye/)。使用仓库自带素材，无需访问 B 站或安装扩展。
- **同步播放器**　原页媒体不可读时，可另装 yt-dlp 和 FFmpeg 并加入 PATH，再运行以下命令。

```sh
npm run watch -- "https://www.bilibili.com/video/BV1qJUuzcEoi/"
```

把命令输出的本机播放器地址交给 ChatGPT 的 Chrome 工具。服务仅监听 127.0.0.1，持有随机地址的本机客户端可读取媒体。请勿公开该地址，使用完按 Ctrl+C 停止服务。

## Windows Companion

[旧版 Drachenohr 0.5.1 安装包](https://github.com/projectaloysia/drachensinn/releases/tag/v0.5.1) 提供可选的 Windows x64 音频桥接程序。它通过 Chrome Native Messaging 连接本地 MCP 服务，供 Codex 或其他兼容的 stdio 客户端使用。只有手动开启共享后，客户端才能通过 `hear_latest` 读取音频。该安装包内置的是旧版音频扩展，不含 0.6.0 的声画切片。详见[桌面安装说明](windows/Windows.txt)。

## Browser quick start

Drachensinn 0.6.0 combines synchronized WebM video with standalone WAV audio in one Chrome extension. [Download the ZIP](https://github.com/projectaloysia/drachensinn/releases/download/v0.6.0/drachensinn-browser-0.6.0.zip), extract it and load the folder containing `manifest.json` in Chrome 116+. In ChatGPT on the web, share a supported public Bilibili BV link with a session that has access to the official Chrome tool and video understanding. Both outputs are enabled by default. You can also choose WebM only or WAV only.

On Windows, use Chrome with ChatGPT on the web. There is no dedicated release for the ChatGPT Windows app. Compatibility with that client remains unverified. The optional legacy Windows Companion provides audio sharing for local MCP clients.

Page scripts and authorized browser tools can read the clips. Use only media you have permission to share. The extension does not run on ChatGPT pages or use the clipboard.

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
