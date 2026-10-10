/**
 * lib/audio/pcm.ts
 *
 * Converts Web Audio float samples into the 16-bit little-endian PCM Deepgram expects.
 * With several channels, samples are interleaved frame by frame (L R L R ...).
 */
export function floatChannelsToInt16(channels: Float32Array[]): Int16Array {
  const channelCount = channels.length;
  if (channelCount === 0) return new Int16Array(0);
  const frames = Math.min(...channels.map(c => c.length));
  const out = new Int16Array(frames * channelCount);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channelCount; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      out[i * channelCount + c] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
  }
  return out;
}

/**
 * AudioWorklet that hands raw samples to the main thread in ~100 ms blocks, one Float32Array
 * per channel. Runs off the main thread, unlike the deprecated ScriptProcessorNode, so React
 * re-renders can't cause audio glitches. Loaded from a Blob URL so it needs no public/ file.
 */
export const PCM_CAPTURE_WORKLET = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.channels = options.processorOptions.channels;
    this.blockFrames = options.processorOptions.blockFrames;
    this.buffers = Array.from({ length: this.channels }, () => new Float32Array(this.blockFrames));
    this.filled = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const frames = input[0].length;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < this.channels; c++) {
        this.buffers[c][this.filled] = input[c] ? input[c][i] : 0;
      }
      this.filled++;
      if (this.filled === this.blockFrames) {
        this.port.postMessage(this.buffers.map(b => b.slice()));
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor("pcm-capture", PcmCaptureProcessor);
`;
