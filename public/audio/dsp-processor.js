class KinetixDspProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const settings = options.processorOptions || {};
    this.gate = Math.max(0, Math.min(0.2, settings.gate || 0));
    this.drive = Math.max(0, Math.min(8, settings.drive || 0));
    this.limiter = Math.max(0.1, Math.min(1, settings.limiter || 0.96));
    this.width = Math.max(0, Math.min(2, settings.stereoWidth || 1));
    this.envelope = 0;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !output || !input.length) return true;
    const leftIn = input[0];
    const rightIn = input[1] || input[0];
    const leftOut = output[0];
    const rightOut = output[1] || output[0];
    if (!leftIn || !leftOut) return true;
    const frames = leftOut.length;
    for (let i = 0; i < frames; i++) {
      const l = leftIn[i] || 0;
      const r = rightIn[i] || 0;
      const mid = (l + r) * 0.5;
      const side = (l - r) * 0.5 * this.width;
      let outL = mid + side;
      let outR = mid - side;
      const peak = Math.max(Math.abs(outL), Math.abs(outR));
      this.envelope = Math.max(peak, this.envelope * 0.995);
      const gateGain = this.envelope < this.gate ? 0.08 : 1;
      const drive = this.drive > 0 ? 1 + this.drive : 1;
      outL = Math.tanh(outL * drive) * gateGain;
      outR = Math.tanh(outR * drive) * gateGain;
      const outPeak = Math.max(Math.abs(outL), Math.abs(outR));
      if (outPeak > this.limiter) {
        const gain = this.limiter / outPeak;
        outL *= gain;
        outR *= gain;
      }
      leftOut[i] = outL;
      if (rightOut !== leftOut) rightOut[i] = outR;
    }
    return true;
  }
}
registerProcessor('kinetix-dsp', KinetixDspProcessor);
