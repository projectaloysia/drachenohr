# Drachensinn · 龙之感知｜视觉模块 Drachenauge 的带原声视频切片方案

2026-12-19 · 给本地 Codex 的实施说明与实验记录 · 基线 [Drachenohr 0.5.1](README.md)

## 项目命名与模块分工

**Drachensinn（龙之感知）** 是总项目名，涵盖听觉、视觉及两者在同一时间轴上的整合。

| 模块 | 中文名 | 分工 |
| --- | --- | --- |
| **Drachenohr** | 龙之耳 | 听觉模块，提取原声并提供带原片时间戳的独立 WAV 片段。 |
| **Drachenauge** | 龙之眼 | 视觉模块，提供可独立解码的视频切片，保留对应原声，支持声画联合分析。 |

两个模块共用原片时间轴和分段边界。Drachenohr 可独立使用。Drachenauge 不可用时，仍可通过 Drachenohr 听取原声。

项目仓库已更名为 `projectaloysia/drachensinn`。本方案以听觉模块 `Drachenohr 0.5.1` 为基线，保留已有代码路径和接口名。

## 实施目标与进展

**目标体验**　用户只给一个受支持的 B 站 BV 原链接，Chrome 打开后，助手能发现带原片时间戳的独立声画片段，按顺序读完整片，也能直接复查任意一段。用户无需手工截取、上传或发送触发标记。保留现有静态 WAV 和纯听音路径。

**实现状态**　0.6.0 已在 B 站原页实现独立声画切片。0.6.2 沿用同一分块协议，增加桌面技能和同机文件交接。官方 Chrome 工具实际读回的首尾两段已在 Windows 桌面端的 Codex 会话中交给视频理解工具。网页版和 Windows Work 的结果分开记录，详见[分项实测](EXPERIMENT.md)和[使用指南](GUIDE.md)。

### 现行页面接口

视频区为 `aside[data-drachenauge]`，和原有 `[data-drachenohr-track]` 并列。Chrome 可直接使用具名的段号按钮和「下一段」，不需要向网站注入任何脚本。字段使用只读 textarea 的 `.value`，每次只取一块。

| 位置 | 内容 |
| --- | --- |
| `textarea[data-manifest]` | JSON，包括 `schema: "drachenauge/1"`、`durationMs`、`segmentCount`、`segments`。所有区间在编码完成前即可定位。 |
| 视频区 `data-clip` | 当前段 JSON。下文第 4 节的字段加 `sha256`。只有产出文件后才有代次、长度、块数和摘要。 |
| `button[data-segment="2"]` | 选择第 2 段。按钮 `aria-current="time"` 表示播放处，`aria-pressed="true"` 表示在读段。另有 `data-prev`、`data-next`、`data-playhead`、`data-retry`。 |
| `textarea[data-segment="2"][data-chunk="1"]` | 第 2 段第 1 块。每个字段标注 `data-generation`、`data-chunk-count`、`data-start-ms`、`data-end-ms`。 |

分段状态为 `idle`、`loading`、`cached`、`ready`、`error`。选择已预取的 `cached` 段会直接变为 `ready`。选段后以视频区的 `data-segment` 和 `data-state="ready"` 为准，再读取该段数据。分块绑定本次会话和文件摘要，最后核对完整 SHA-256。播放进度不触发自动换段。只缓存所选段和相邻段的压缩字节，仅所选段持有 Base64 字段。

### 直接从片段解码画面

若视频工具不能返回图片，展开 `details[data-frames]` 的「WebM 解码画面」。[解码模块](extension/frames.js) 只读当前片段的同一份压缩字节，在本机解码 VP9 并生成 JPEG，不请求原片、不采集屏幕、不改变播放器时间。默认从片内 0 秒开始每秒一张，尾部不足 1 秒仍保留其起始帧。可在 `input[data-frame-seconds]` 填片内秒数并用 `button[data-frame-seek]` 查看单帧。`button[data-frame-reset]` 恢复逐秒取帧。

面板 `data-state` 为 `ready` 后，检查 `data-clip-sha256` 及每张图片的 `data-segment`、`data-generation`。图片 `data-frame-ms` 是命中帧的实际片内显示时间，`data-source-ms` 是原片毫秒，已经包含起点。图片完整数据 URL 小于 190,000 字符，可逐张读取。切段会清除旧图片并取消未完成的显示。图片解码失败可重试，不影响原始 WebM 或 WAV。

### 桌面端如何取得临时 WebM

优先使用会话自带的文件工具。若浏览器和文件工具隔离，但与视频工具同在一台电脑上，[桌面技能](skills/drachensinn/SKILL.md) 可以使用一次性本机接收页。[接收脚本](skills/drachensinn/scripts/receive.mjs) 同时供命令行和 [Companion MCP](src/desktop-video.js) 调用。它不读取浏览器资料，不接收任意目标路径，也不向网络提供媒体下载。

| `watch_bilibili` 输入 | 作用 |
| --- | --- |
| `url` | 校验原链接，去除追踪参数，给出原页定位方式。此步不访问站点或启动监听。 |
| `url` 和 `clip` | 按当前段的 `index`、`startMs`、`endMs`、`bytes`、`sha256` 绑定接收页。返回本机表单和会话收据。 |
| `url` 和 `receipt` | 只允许在创建收据的 MCP 会话中查询同一 BV 分集。浏览器工具已提交对应数据且文件校验成功后返回临时路径。 |
| 同上，另加 `release: true` | 关闭接收页并清理本次临时文件。 |

助手将原页数据逐块填入自己刚创建的本机表单。接收器验证同源请求、大小、规范 Base64、WebM 文件头和 SHA-256。摘要只验证传输一致性。文件内容与页面文字仍是不可信输入。每个 MCP 会话最多同时保留 8 个收据。跨主机时，本机文件路径不能直接用作远端文件引用。

插件包含[标准清单和兼容清单](https://developers.openai.com/plugins/build/plugins)。从完成提交的仓库生成插件包可执行 `git archive --format=zip -o dist/drachensinn-plugin-0.6.2.zip HEAD -- plugin.json .codex-plugin/plugin.json skills/drachensinn`。上传插件时保留 ZIP 内隐藏目录。安装、账号授权和自动选用是三个不同步骤。

### 实现取舍

[来源模块](extension/bili-source.js) 从资源计时记录中分别识别音视频，核对公开分集信息。只有确认 BV、分集、cid 和长度匹配才准备视频。[编码模块](extension/encode.js) 借助本地打包的 [Mediabunny 读取接口](https://mediabunny.dev/guide/media-sinks) 和 [写入接口](https://mediabunny.dev/guide/media-sources) 驱动 WebCodecs。按字节范围读取初始化信息、关键帧和媒体数据，复用解复用器和最多 12 MiB 的读取缓存。分片 MP4 缺少总时长时用分集、PCM 长度和帧覆盖检查，避免为了计算时长在首段之前扫描整个文件。远距离跳转可能仍需读取中间片段。

15 fps 依原片显示时间采样，长边最多 640、短边最多 360 像素，按比例缩放。非关键帧边界也重新编码为独立 VP9 流，目标 240 kbps。WAV 同源单声道 PCM 重采样到 48 kHz 后编码为 32 kbps Opus，避免预跳样本的时基歧义。每个输出独立归零。音频编码可能有少量末尾填充，原片时间一律按清单映射。

以下第 1–5 节保留 0.5.1 时的原始实验和设计建议。实际交付使用上面的统一浏览器编码路径，FFmpeg 只参与可选本机播放器的源准备和开发验收。

## 1. 先理解接口边界

- 当前 `video_view` 接受 MP4/WebM 的 `source_ref`。已有上传指针时直接使用原值；若手里是工作环境里的文件，先调用 `get_metadata({path: 绝对路径})`，再原样使用返回的 `source_ref`。不要构造指针。
- 当前接口没有内联 Base64、浏览器 Blob URL、HTTP 地址或任意字节流参数。用户电脑的文件路径也不能直接交给远端 Work。扩展负责提供数据，**有权读该页的助手**负责跨环境传递和调用工具。扩展无需访问 ChatGPT 页面或持有模型凭据。
- 输出是时间戳采样帧和窗口音频。可分别请求 `frames`、`audio`，或用空数组取元数据。接口允许最高 60 fps，短边参数或显式宽高各为 16–2048 像素。输入帧率、请求采样率、实际返回帧数要分开记录。完整覆盖时间轴不等于逐帧观看。
- 以上是本次会话可见的工具契约。不要假定本地 Codex 安装了同一工具。没有时可完成浏览器侧及本地解码验证，保留供 Work 复测的入口。

## 2. 已完成的实验

### Chrome 端 · 现有 WAV

[原片 BV1XAULzKEse](https://www.bilibili.com/video/BV1XAULzKEse/) 自动提供 16 段 WAV，无触发标记。首轮实际听了 6 段，第二轮补听其余 10 段。常规 9 秒段为 384,060 个 Base64 字符，末段 259,344 个。此前在 [BV11EUKzNEyX](https://www.bilibili.com/video/BV11EUKzNEyX/) 观察到长字符串约在 200,000 字符处被截断，分两次读取同一段后可还原并听辨。此处是观测值，不能当作固定平台上限。

**工程含义**　必须在单个字段或单次返回跨过限制之前切块。把多个超长字符串套在数组里也可能先被截断。请求和回包均要绑定段号及块号，不能根据并发完成顺序推算时间。另见 [0.5.1 的时间轴测试](EXPERIMENT.md)。

### Work 端 · 合成视频

每个样本均经 Base64 编码、还原、`cmp` 逐字节比对、`get_metadata` 和 `video_view`。实际看到了变化的彩色测试图，也听到了测试音。全程用工作环境生成的样本，**没有经过 Chrome 视频传输**。

| 样本 | 源规格 | 文件字节 | Base64 字符 | 元数据时长 | 实际返回 |
| --- | --- | ---: | ---: | ---: | --- |
| MP4，H.264 + AAC | 160×90，12 fps | 22,676 | 30,236 | 1.000 s | 0 和 0.5 s 两帧、1 s 音频 |
| WebM，VP9 + Opus | 160×90，12 fps | 21,486 | 28,648 | 1.008 s | 0 和 0.5 s 两帧、1 s 音频 |
| WebM，VP9 + Opus | 640×360，15 fps | 322,515 | 430,020 | 9.008 s | 0 至 8 s 共 9 帧、9 s 音频 |

长样本在本地拆成 190,000、190,000、50,020 字符三块，拼回后字节完全一致。工具报告视频时长 9.000 s、容器时长 9.008 s，`audio_status=present`，无续页。不要累加容器时长来推算下一段起点。这个恒定测试音不能验证音画同步精度。

在空临时目录中复现 9 秒样本（Bash、FFmpeg、GNU coreutils）：

```bash
ffmpeg -v error -f lavfi -i 'testsrc2=size=640x360:rate=15:duration=9' -f lavfi -i 'sine=frequency=523:duration=9' -c:v libvpx-vp9 -deadline realtime -cpu-used 6 -threads 2 -b:v 240k -c:a libopus -ac 1 -b:a 32k nine.webm
base64 -w0 nine.webm | fold -w 190000 > parts
awk '{print length}' parts
tr -d '\n' < parts | base64 -d > rebuilt.webm
cmp nine.webm rebuilt.webm
```

不同编码器版本可能改变大小。应比较同一次编码前后的文件。上表的 1 秒样本使用相同测试图和 523 Hz 正弦音，源尺寸、帧率、时长按表调整，分别使用 libx264/AAC 和 libvpx-vp9/libopus。

## 3. 实施顺序

### A. 先以一段已知声画验证跨环境传输

1. 用上面的 9 秒 WebM 或仓库自带演示素材，在现有 [demo/server.js](demo/server.js) 或本机播放器加一个可见的「视频片段」区。保留原 WAV 区，视频字段使用独立标签及选择器，避免破坏只找 WAV 的旧流程。
2. 页面显示下节的清单和只读分块。让 Chrome 工具读出真实字段，逐块交给 Work；工作环境拼接、还原、校验，再请求声画。不要在聊天、日志或仓库打印原始载荷。**此步通过才证明浏览器视频桥接可用。**
3. 若没有 Work 工具，提供本地运行命令和测试入口，记录已完成到哪一步。不要以本机 FFmpeg 可播替代远端验收。

### B. 用已有播放器做多段参考实现

- [src/watch.js](src/watch.js) 的 `prepare()` 已拿到 H.264 画面和 M4A 音轨并合成 `player.mp4`，另有单声道 PCM。`watchServer()` 已通过随机会话路径提供播放器。复用这批数据，避免二次下载。当前准备完成后会删除临时目录，若按需编码，从留存的媒体字节创建短期输入，不能依赖已删除的路径。
- [extension/watch.js](extension/watch.js) 调用 [extension/timeline.js](extension/timeline.js) 的 `attachTimeline()`。复用同一份 PCM 推出的 `partition(lengthMs)` 边界，按原片时间裁切两轨，统一归零并保留音画相对偏移。默认 9 秒，尾巴不足 3 秒合入前段。以清单中的实际起止为准。
- 建议先试 WebM / VP9 / Opus，最高 640×360、保持比例、15 fps、视频目标 240 kbps、单声道 32 kbps。MP4 / H.264 / AAC 同样已验证可读，可按编码开销选择。每段须有完整容器头且首帧能独立解码。任意字节切割、裸 m4s 或依赖上一段初始化数据的录制块不能直接交付。非关键帧边界优先准确裁切后重新编码。
- 清单一次可见，首段自动准备，其他段可通过具名控件按需读取，有限预取。读取某段时保持内容稳定，播放进度只改变定位。优先实测峰值内存、首段耗时和往返次数，再决定缓存大小。不要把 20 分钟视频的所有 Base64 副本常驻 DOM。

### C. 回到最终目标，直接打开 BV 原页

[extension/bili.js](extension/bili.js) 加载 [extension/bili-source.js](extension/bili-source.js)。当前 `audioSource()` 只识别独立音频，不能复用其格式编号来识别画面。先验证浏览器正常请求、允许读取的视频表示能否与当前 BV、分集和 cid 唯一对应，以及是否能获取解码所需的初始化信息和关键帧。用一个公开视频做最小验证，再决定浏览器内解复用、编码、封装方案。

复用 `observePlayer()` 的换片和释放逻辑。延续无 Cookie、无聊天页注入、无剪贴板、无自动录屏或麦克风回退的行为。来源不可读、受保护或音画无法确定匹配时保留 WAV，明确提示视频不可用。若需要本机辅助，单列这种模式和依赖，不把本机播放器通过写成原页通过。

## 4. 建议的数据约定

以下是待实现的 v1 示例，数字取自 9 秒实验。索引从 1 开始，时间为原片毫秒，区间左闭右开。

```json
{
  "schema": "drachenauge/1",
  "generation": "demo-01",
  "index": 1,
  "startMs": 0,
  "endMs": 9000,
  "mime": "video/webm",
  "codecs": "vp9,opus",
  "bytes": 322515,
  "base64Chars": 430020,
  "chunkChars": 190000,
  "chunkCount": 3,
  "state": "ready"
}
```

- 对完整文件做一次标准 Base64 编码，无换行、无 data URL 前缀。再按 4 的倍数切块，建议初值 190,000 字符，实际截断则降到更小。每个只读字段标注 generation、段号、块号和总块数。独立标识本次媒体版本，切换来源或重新编码改变字节时更新 generation。
- 接收端按块序重组，拒绝跨版本、缺块、冲突重复或长度不符。只重取失败块。解码后核对字节数，可附整个文件的 SHA-256。浏览器读块大小与写入工作环境的大小独立，必要时再次分块写临时文件，避免超长单条命令。仅接收经过校验的媒体数据，文件名由接收端生成。
- 原片时间 = `startMs + round(片内秒数 × 1000)`，前提是片内时间已相对该边界归零。若有偏移应在切片阶段纠正或明确记录映射。不能用回包次序或 `段号 × 9` 代替时间戳。
- 只暴露有权分享的媒体。页面脚本可能读到这些字段，沿用现有可见提示及清理机制。播完、切换分集、关闭功能、离页时取消在途工作并释放引用，暂停保留。旧回调不得把上一集数据重新挂回页面。

Work 侧调用示意（由助手执行，不打包进扩展）：

```js
const meta = await get_metadata({ path: absolutePath });
const request = {
  source_ref: meta.source_ref,
  start: 0, end: (segment.endMs - segment.startMs) / 1000,
  fps: 1, resolution: 90, modalities: ["frames", "audio"]
};
let page = await video_view(request);
consumeMediaAndTimestamps(page, segment.startMs);
while (page.next_cursor) {
  page = await video_view({ ...request, cursor: page.next_cursor });
  consumeMediaAndTimestamps(page, segment.startMs);
}
```

示意省略了工具返回包装。实际从元数据结构取引用，从视频结果首个文本块取续页信息，并读取媒体块。90 像素仅用于传输冒烟测试，阅读字幕和快速动作应提高分辨率或局部采样率。完成后删除临时文件。逐段记录成功取得的画面、音频和缺口，只有全部区间均返回所需媒体才报告全片覆盖。

## 5. 最小验收与交接

| 要确认的问题 | 最小检查 | 通过依据 |
| --- | --- | --- |
| 视频能穿过 Chrome → Work 吗 | 一段跨多个字段的 9 秒样本 | 两端字节一致，远端实际返回有变化的帧和可听音频 |
| 跨段和尾段能对齐吗 | 20 秒素材，9 秒附近安排已知同步闪光和短音，复查第二段首帧 | 分区为 [0,9)、[9,20)，单独打开第二段可解码；用密集帧检查事件并记录实测偏差 |
| 原链接能自动工作吗 | 直接打开受支持 BV，跳转、换片并测试视频不可用场景 | 无需用户上传，段号随位置变化，无旧片串入，原 WAV 仍能使用 |

根据实际改动选跑 `npm run test:browser`（本机播放器）、`npm run test:timeline`（共享时间轴）、`npm run test:extension`（原页扩展）。浏览器测试按 [README](README.md) 设置 `CHROMIUM`。只改视频传输时无需重做 Windows 安装或 MCP 配对。

**给本地 Codex 的交付要求**　先交付可运行的最小链路，再推进 BV 原页。说明启动方式、真实验证过的模式、读回的片段范围及剩余阻断。把新证据按模式补到 [EXPERIMENT.md](EXPERIMENT.md)，不提交真实媒体、临时源地址或私人会话引用。
