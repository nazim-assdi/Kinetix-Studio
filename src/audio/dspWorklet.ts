export interface DspWorkletSettings {
  gate?: number;
  drive?: number;
  limiter?: number;
  stereoWidth?: number;
}

export async function createDspWorklet(
  context: AudioContext,
  source: AudioNode,
  destination: AudioNode,
  settings: DspWorkletSettings = {},
): Promise<AudioWorkletNode | null> {
  if (!context.audioWorklet || typeof AudioWorkletNode === 'undefined') return null;
  await context.audioWorklet.addModule('/audio/dsp-processor.js');
  const node = new AudioWorkletNode(context, 'kinetix-dsp', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: {
      gate: settings.gate ?? 0,
      drive: settings.drive ?? 0,
      limiter: settings.limiter ?? 0.96,
      stereoWidth: settings.stereoWidth ?? 1,
    },
  });
  source.connect(node);
  node.connect(destination);
  return node;
}
