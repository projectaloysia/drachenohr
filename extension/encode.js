import {
  Input, BlobSource, CustomSource, MP4, WEBM, CanvasSink,
  Output, BufferTarget, WebMOutputFormat, VideoSample, VideoSampleSource,
  AudioBufferSource, Quality
} from './media.js';
import { sampleRate } from './timeline.js';

const fps = 15;

// Mediabunny requests half-open byte ranges. Never pass an arbitrary URL
// from a manifest to the demuxer or accept an unbounded full-file response.
export function rangeSource(url) {
  const life = new AbortController();
  let size;
  async function read(start, end) {
    const res = await fetch(url, {
      headers: { Range: 'bytes=' + start + '-' + (end - 1) },
      credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.any([life.signal, AbortSignal.timeout(20_000)])
    });
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('Content-Range'));
    if (res.status !== 206 || !range || +range[1] !== start || +range[2] !== end - 1 ||
        +range[3] < end || +range[3] > 512 * 1024 * 1024 || (size && size !== +range[3]) ||
        Number(res.headers.get('Content-Length')) !== end - start) {
      await res.body?.cancel();
      throw new Error('视频范围不可读');
    }
    size = +range[3];
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length !== end - start) throw new Error('视频范围不完整');
    return bytes;
  }
  return {
    async getSize() {
      if (!size) await read(0, 1);
      return size;
    },
    read,
    dispose: () => life.abort(),
    maxCacheSize: 12 * 1024 * 1024,
    prefetchProfile: 'network'
  };
}

// An input lives for one player/source. Each output has its own encoder,
// initialization data and first key frame, even after a non-keyframe seek.
export function createEncoder(getSource, samples) {
  let input, sink, first;
  const life = new AbortController();
  function reset() {
    input?.dispose();
    input = sink = null;
  }

  async function open(signal) {
    const source = await getSource(signal);
    signal.throwIfAborted();
    const file = new Input({
      formats: [MP4, WEBM],
      source: source instanceof Blob ? new BlobSource(source) : new CustomSource(source)
    });
    input = file;
    const track = await file.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error('不可解码的视频轨');
    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    // DASH often omits the duration in moov. A full computeDuration() would
    // scan every fragment before frame one. For those inputs the BV check
    // already pins duration and CID; check actual frame coverage below.
    const duration = await track.getDurationFromMetadata();
    first = await track.getFirstTimestamp();
    signal.throwIfAborted();
    if (!(width > 0 && height > 0 && width * height <= 4096 * 2160 &&
        (duration == null || Math.abs(duration - samples.length / sampleRate) < 1) && Math.abs(first) < 0.5))
      throw new Error('声画时间轴或画幅不匹配');
    const scale = Math.min(1, 640 / Math.max(width, height), 360 / Math.min(width, height));
    sink = new CanvasSink(track, {
      width: Math.max(2, Math.round(width * scale / 2) * 2),
      height: Math.max(2, Math.round(height * scale / 2) * 2),
      fit: 'contain', poolSize: 3
    });
  }

  async function load({ start, end }, request) {
    const signal = AbortSignal.any([life.signal, request]);
    signal.throwIfAborted();
    const target = new BufferTarget();
    const output = new Output({ format: new WebMOutputFormat(), target });
    let frames = 0;
    const video = new VideoSampleSource({
      codec: 'vp9', quality: new Quality({ bitrate: 240_000 }), latencyMode: 'realtime',
      onEncodedPacket: () => { frames++; }
    });
    // Opus pre-skip is specified in 48 kHz samples, including for 16 kHz PCM.
    const audio = new AudioBufferSource({
      codec: 'opus', quality: new Quality({ bitrate: 32_000 }), transform: { sampleRate: 48_000 }
    });
    output.addVideoTrack(video);
    output.addAudioTrack(audio);
    try {
      if (!sink) await open(signal);
      signal.throwIfAborted();
      await output.start();
      const duration = (end - start) / 1000;
      const pcm = samples.subarray(start * 16, end * 16);
      const buffer = new AudioBuffer({ length: pcm.length, sampleRate, numberOfChannels: 1 });
      buffer.copyToChannel(pcm, 0);
      await audio.add(buffer);
      audio.close();

      // Query by original presentation time, preserving B-frame order. A
      // positive initial PTS is padded with the first image, never subtracted
      // from later frames. The last frame stops at the exact PCM boundary.
      const times = Array.from({ length: Math.ceil((end - start) * fps / 1000) },
        (_, i) => Math.max(first, start / 1000 + i / fps));
      let i = 0;
      for await (const frame of sink.canvasesAtTimestamps(times)) {
        signal.throwIfAborted();
        if (!frame || times[i] - frame.timestamp > Math.max(0.5, frame.duration + 0.1))
          throw new Error('缺少视频帧');
        const timestamp = i++ / fps;
        const sample = new VideoSample(frame.canvas, {
          timestamp, duration: Math.min(1 / fps, duration - timestamp)
        });
        try {
          await video.add(sample, { keyFrame: i === 1 });
        } finally {
          sample.close();
        }
      }
      if (i !== times.length) throw new Error('不完整的视频轨');
      await output.finalize();
      signal.throwIfAborted();
      if (frames !== times.length) throw new Error('编码器丢帧');
      return new Uint8Array(target.buffer);
    } catch (error) {
      await output.cancel().catch(() => {});
      // Discard a failed demuxer so a retry can use a fresh CDN request.
      if (!request.aborted || !sink) reset();
      throw error;
    }
  }
  return {
    load,
    close() {
      life.abort();
      reset();
      samples = getSource = null;
    }
  };
}
