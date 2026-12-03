export interface EncodedVideoChunkLike {
  type: 'key' | 'delta';
  timestamp: number;
  duration?: number;
  data: ArrayBuffer | ArrayBufferView;
}

export interface DecodedVideoFrameLike {
  timestamp: number;
  displayWidth?: number;
  displayHeight?: number;
  close(): void;
}

interface DecoderInstance {
  state: 'unconfigured' | 'configured' | 'closed';
  decodeQueueSize: number;
  configure(config: Record<string, unknown>): void;
  decode(chunk: unknown): void;
  flush(): Promise<void>;
  reset(): void;
  close(): void;
}

interface DecoderConstructor {
  new (init: { output: (frame: DecodedVideoFrameLike) => void; error: (error: Error) => void }): DecoderInstance;
  isConfigSupported(config: Record<string, unknown>): Promise<{ supported: boolean; config?: Record<string, unknown> }>;
}

interface EncodedChunkConstructor {
  new (init: { type: 'key' | 'delta'; timestamp: number; duration?: number; data: ArrayBuffer | ArrayBufferView }): unknown;
}

export interface HardwareVideoDecoderConfig {
  codec: string;
  codedWidth: number;
  codedHeight: number;
  description?: ArrayBuffer;
  colorSpace?: Record<string, unknown>;
  optimizeForLatency?: boolean;
}

export interface HardwareVideoDecoderOptions {
  onFrame: (frame: DecodedVideoFrameLike) => void;
  onError?: (error: Error) => void;
}

/**
 * WebCodecs decode path. The demuxer supplies timestamped chunks, beginning at
 * a keyframe for seeks. Chromium selects its hardware decoder when available.
 * Frames are owned by onFrame, which must either upload them or close them.
 */
export class HardwareVideoDecoderSession {
  private decoder: DecoderInstance | null = null;
  private closed = false;
  private minimumTimestamp = 0;
  private inFlightFrames = 0;
  private decodeFailure: Error | null = null;

  private constructor(
    private readonly config: HardwareVideoDecoderConfig,
    private readonly options: HardwareVideoDecoderOptions,
    private readonly Decoder: DecoderConstructor,
    private readonly Chunk: EncodedChunkConstructor,
  ) {}

  static async create(
    config: HardwareVideoDecoderConfig,
    options: HardwareVideoDecoderOptions,
  ): Promise<HardwareVideoDecoderSession> {
    const host = globalThis as unknown as {
      VideoDecoder?: DecoderConstructor;
      EncodedVideoChunk?: EncodedChunkConstructor;
    };
    if (!host.VideoDecoder || !host.EncodedVideoChunk) {
      throw new Error('WebCodecs VideoDecoder is not available in this runtime.');
    }
    const support = await host.VideoDecoder.isConfigSupported({
      codec: config.codec,
      codedWidth: config.codedWidth,
      codedHeight: config.codedHeight,
      description: config.description,
      hardwareAcceleration: 'prefer-hardware',
      optimizeForLatency: config.optimizeForLatency ?? true,
    });
    if (!support.supported) {
      throw new Error(`No supported hardware-preferred decoder for codec ${config.codec}.`);
    }
    const session = new HardwareVideoDecoderSession(config, options, host.VideoDecoder, host.EncodedVideoChunk);
    session.configure();
    return session;
  }

  private configure(): void {
    if (this.closed) throw new Error('Video decoder session is closed.');
    this.decoder?.close();
    this.decodeFailure = null;
    this.decoder = new this.Decoder({
      output: (frame) => {
        this.inFlightFrames = Math.max(0, this.inFlightFrames - 1);
        if (this.closed || frame.timestamp < this.minimumTimestamp) {
          frame.close();
          return;
        }
        this.options.onFrame(frame);
      },
      error: (error) => {
        this.decodeFailure = error;
        this.inFlightFrames = 0;
        this.options.onError?.(error);
      },
    });
    this.decoder.configure({
      codec: this.config.codec,
      codedWidth: this.config.codedWidth,
      codedHeight: this.config.codedHeight,
      description: this.config.description,
      colorSpace: this.config.colorSpace,
      hardwareAcceleration: 'prefer-hardware',
      optimizeForLatency: this.config.optimizeForLatency ?? true,
    });
  }

  decode(chunk: EncodedVideoChunkLike): void {
    if (this.decodeFailure) throw this.decodeFailure;
    if (this.closed || !this.decoder || this.decoder.state !== 'configured') {
      throw new Error('Video decoder is not configured.');
    }
    if (this.decoder.decodeQueueSize > 12) {
      throw new Error('Video decode queue is full; apply backpressure before submitting more chunks.');
    }
    this.inFlightFrames += 1;
    try {
      this.decoder.decode(new this.Chunk({
        type: chunk.type,
        timestamp: chunk.timestamp,
        duration: chunk.duration,
        data: chunk.data,
      }));
    } catch (error) {
      this.inFlightFrames = Math.max(0, this.inFlightFrames - 1);
      throw error;
    }
  }

  /** Reconfigure at a demuxer-provided keyframe; timestamps use microseconds. */
  seek(targetTimestampUs: number): void {
    if (!Number.isFinite(targetTimestampUs) || targetTimestampUs < 0) {
      throw new Error('Seek timestamp must be a non-negative finite number.');
    }
    this.minimumTimestamp = targetTimestampUs;
    this.configure();
    this.inFlightFrames = 0;
  }

  /** Decode a keyframe-aligned chunk window without overfilling Chromium's decoder queue. */
  async decodeAll(chunks: EncodedVideoChunkLike[]): Promise<void> {
    for (const chunk of chunks) {
      while (!this.closed && !this.decodeFailure && this.inFlightFrames >= 10) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      if (this.decodeFailure) throw this.decodeFailure;
      if (this.closed) throw new Error('Video decoder session was closed during decode.');
      this.decode(chunk);
    }
    if (this.decodeFailure) throw this.decodeFailure;
    await this.flush();
    if (this.decodeFailure) throw this.decodeFailure;
  }

  async flush(): Promise<void> {
    if (!this.decoder || this.closed) return;
    await this.decoder.flush();
  }

  get queuedFrames(): number {
    return this.inFlightFrames;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.decoder?.close();
    this.decoder = null;
    this.inFlightFrames = 0;
  }
}
