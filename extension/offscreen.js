import { ClipBuffer } from './buffer.js';
import { address, keyPattern, nonce, proof } from './protocol.js';

let session;

function base64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(text);
}

function read(s) {
  const clip = s?.buffer.latest();
  return clip ? { data: base64(clip.wav), range: clip.range }
    : { error: 'No complete clip yet. Play five seconds without seeking.' };
}

function connect(s, key) {
  const socket = s.socket = new WebSocket('ws://' + address);
  const client = nonce();
  let authenticated = false;
  const send = message => socket.send(JSON.stringify(message));
  const timer = setTimeout(() => socket.close(), 5000);
  socket.onopen = () => send({ client });
  socket.onclose = () => {
    clearTimeout(timer);
    if (s !== session) return;
    s.connection = 'error';
    s.retry = setTimeout(() => connect(s, key), 2000);
  };
  socket.onmessage = async event => {
    if (s !== session) return;
    try {
      const msg = JSON.parse(event.data);
      if (!authenticated) {
        if (!keyPattern.test(msg.challenge) ||
            msg.signature !== await proof(key, 'server', client, msg.challenge)) {
          socket.close();
          return;
        }
        authenticated = true;
        send({ signature: await proof(key, 'extension', client, msg.challenge) });
      } else if (msg.paired) {
        clearTimeout(timer);
        s.connection = 'connected';
      } else if (s.connection === 'connected' && msg.type === 'latest') {
        send({ id: msg.id, ...read(s) });
      }
    } catch {
      socket.close();
    }
  };
}

function stop() {
  const s = session;
  session = undefined;
  if (!s) return;
  s.buffer.clear();
  clearTimeout(s.retry);
  s.socket?.close();
  s.stream?.getTracks().forEach(track => track.stop());
  s.playback?.close();
  s.context?.close();
}

async function start({ streamId, id, tabId, key, tabTitle }) {
  const s = session = {
    id, tabId, tabTitle, buffer: new ClipBuffer(), connection: key ? 'connecting' : 'off'
  };
  s.stream = await navigator.mediaDevices.getUserMedia({
    video: false,
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } }
  });
  s.stream.getAudioTracks()[0].onended = () => {
    if (s !== session) return;
    stop();
    chrome.runtime.sendMessage({ target: 'worker', type: 'ended', id });
  };
  // tabCapture diverts the tab output. Play at the device's native rate
  // and downsample only the separate, silent analysis branch.
  const playback = s.playback = new AudioContext();
  playback.createMediaStreamSource(s.stream).connect(playback.destination);
  const ctx = s.context = new AudioContext({ sampleRate: 16000 });
  const source = ctx.createMediaStreamSource(s.stream);
  await Promise.all([ctx.resume(), playback.resume()]);
  await ctx.audioWorklet.addModule('audio.js');
  const sampler = new AudioWorkletNode(ctx, 'sampler', { channelCount: 1, channelCountMode: 'explicit' });
  sampler.port.onmessage = ({ data }) => {
    if (s !== session) return;
    const endMs = Date.now() + (data.end - ctx.currentTime) * 1000;
    s.buffer.push(data.samples, endMs);
  };
  source.connect(sampler).connect(ctx.destination);
  if (s !== session) throw new Error('标签页已停止播放声音。');
  if (key) connect(s, key);
  return {};
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.target !== 'recorder') return;
  const s = session;
  if (message.type === 'clock') {
    if (s && sender.tab?.id === s.tabId && message.id === s.id) {
      s.clock = message.clock;
      s.buffer.clock(s.clock);
    }
    respond({});
    return;
  }
  if (sender.tab) return;
  if (message.type === 'snapshot') {
    respond(session && message.id === session.id ? read(session) : { error: 'Capture ended.' });
    return;
  }
  if (message.type === 'start') {
    start(message).then(respond, error => {
      stop();
      respond({ error: error.message });
    });
    return true;
  }
  if (message.type === 'stop') stop();
  respond(!session ? { active: false } : {
    active: true, share: s.connection !== 'off', connection: s.connection, tabTitle: s.tabTitle,
    bufferedMs: s.buffer.bufferedMs, mediaTime: s.clock?.mediaTime ?? null, paused: !!s.clock?.paused
  });
});
