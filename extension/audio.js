// A silent analysis branch. The original stereo stream is routed separately.
class Sampler extends AudioWorkletProcessor {
  process(inputs) {
    const samples = inputs[0][0];
    if (samples?.length) {
      this.port.postMessage({ samples, end: (currentFrame + samples.length) / sampleRate });
    }
    return true;
  }
}
registerProcessor('sampler', Sampler);
