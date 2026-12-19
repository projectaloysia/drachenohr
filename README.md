# Drachensinn · 龙之感知

**[下载 Chrome 扩展](https://github.com/projectaloysia/drachensinn/releases/download/v0.6.2/drachensinn-browser-0.6.2.zip)** · [ChatGPT 插件](https://github.com/projectaloysia/drachensinn/releases/download/v0.6.2/drachensinn-plugin-0.6.2.zip) · [Windows x64 安装包](https://github.com/projectaloysia/drachensinn/releases/download/v0.6.2/drachensinn-companion-0.6.2-windows-x64.exe) · [发布说明与校验值](https://github.com/projectaloysia/drachensinn/releases/tag/v0.6.2) · [使用指南](GUIDE.md)

Drachensinn 让多模态 AI 助手在 B 站视频原页看画面、听原声。画面和声音共用原片时间轴，助手可以从头看，也可以跳回一句对白，复查说话时的语气和表情。

**Drachensinn 0.6.2** 默认同时提供带原声的 WebM 视频片段（Drachenauge · 龙之眼）和可单独复听的 WAV 音频片段（Drachenohr · 龙之耳）。网页版和 Windows 桌面端共用同一个 Chrome 扩展。

## 在 ChatGPT 中使用

1. 下载并解压扩展 ZIP。在与 ChatGPT 连接的桌面 Chrome 116+ 中打开 `chrome://extensions/`，开启开发者模式，选择「加载已解压的扩展程序」，选中含 `manifest.json` 的 `drachensinn` 文件夹。已有安装请看[升级说明](GUIDE.md)。
2. **网页版**可以直接使用扩展。**Windows 桌面端**请在新版 ChatGPT 的「设置 → 电脑操作」中确认 Google Chrome 已连接。在「插件」中导入并启用上方的 ChatGPT 插件 ZIP，帮助助手识别 BV 原页的 WebM。插件 ZIP 无需解压。旧版扩展仍可传输文件，使用「WebM 解码画面」需要扩展 0.6.2 或更新版本。[详细步骤与权限](GUIDE.md)
3. 在具备官方 Chrome、临时文件和视频理解能力的 Work 新对话中，直接发一条消息。

> 你看看这个视频 https://www.bilibili.com/video/BV1XAULzKEse/

助手打开原页后，扩展会自动准备首段声画、预取下一段，并生成独立音频列表。无需手动选段、下载或上传视频。首次访问站点时客户端可能请求权限。

**Windows Work 已有用户实测通过。** 普通 BV 链接触发了首段 9 秒的逐秒画面和对应原声。Chrome 负责从 WebM 解码 JPEG，助手同时读取同一时间轴的 WAV。这条路径使用默认的两种输出，无需安装 Node.js、FFmpeg 或 Companion。[实测记录](EXPERIMENT.md)

**遇到「没有共享录音」提示时**，检查助手是否使用了装有扩展的外部 Chrome、是否读到了原页的「独立 WebM 视频片段（含原声）」。这些文件已经包含声音，无需开启录音共享。[Windows Companion](#windows-companion) 是可选的同机文件交接方式。

**能听到声音但没有画面时**，桌面技能可以展开原页的「WebM 解码画面」。Chrome 直接从正在读取的 WebM 逐秒取帧，显示原片时间，也可以定位到某一帧。原播放器可以保持暂停。这个功能按需运行，收起后释放图片。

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

Windows x64 安装器未签名，默认 Browser 模式只解压扩展。选择 Companion 后可在本机使用桌面助手、演示和 MCP 服务。为 Codex 注册 MCP 需要单独勾选。安装器不会自动修改 ChatGPT 账号或安装技能。详见[桌面安装说明](windows/Windows.txt)和[构建说明](windows/BUILD.md)。

当浏览器与文件工具不能直接交换字节时，`watch_bilibili` 在本机接收一段经长度与 SHA-256 核对的 WebM。临时接收页只监听 127.0.0.1，成功后关闭，文件正常情况下保留不超过 10 分钟。只有支持本地工具和本地路径的会话能使用此方式。`hear_latest` 继续只供手动授权的桌面音频共享使用。

## Browser quick start

Drachensinn 0.6.2 combines synchronized WebM video with standalone WAV audio in one Chrome extension. [Download the browser ZIP](https://github.com/projectaloysia/drachensinn/releases/download/v0.6.2/drachensinn-browser-0.6.2.zip), extract it and load the folder containing `manifest.json` in Chrome 116+. Share a supported public Bilibili BV link with a session that has access to the official Chrome tool and video understanding. Both outputs are enabled by default. You can also choose WebM only or WAV only.

On Windows, connect the external Chrome profile to ChatGPT Desktop. The plugin helps Work discover the original audio and video. A user confirmed that a plain BV link produced decoded frames and synchronized WAV audio for the first nine seconds without a local Node.js installation. Local MCP clients can also use Windows Companion for verified temporary file transfer. Tool availability, permissions and automatic skill selection vary by session. See the [test results](EXPERIMENT.md) for coverage.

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
| Chrome WebM handoff | `node /absolute/path/src/server.js` | `watch_bilibili` with a BV URL, then clip metadata and a one-use transfer |
| Live sharing | `node /absolute/path/src/server.js` | `hear_latest` with no arguments |

The live service returns a mono 16 kHz PCM16 WAV and JSON timing. Windows Companion prefers a per-user named pipe. Manual pairing remains available over loopback. For a manual bridge run `npm run pair` and keep the code private. Run `npm run demo` for the two-scene demo. Never expose the loopback ports publicly.
