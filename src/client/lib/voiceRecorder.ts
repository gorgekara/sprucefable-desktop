/**
 * High-precision browser microphone recorder using an off-main-thread AudioWorklet
 * (with ScriptProcessor fallback) so UI rendering never drops audio frames.
 * Resamples cleanly to 16kHz mono Float32 PCM and supports live rolling snapshots
 * for real-time streaming dictation previews.
 */

const WORKLET_PROCESSOR_NAME = "bldy-pcm-capture-processor";

const WORKLET_PROCESSOR_SOURCE = `
class BldyPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._chunkSize = 2048;
    this._buffer = new Float32Array(this._chunkSize);
    this._offset = 0;
    this.port.onmessage = (ev) => {
      if (ev.data && ev.data.type === "flush") {
        if (this._offset > 0) {
          const tail = this._buffer.slice(0, this._offset);
          this._offset = 0;
          this.port.postMessage({ type: "chunk", data: tail }, [tail.buffer]);
        }
        this.port.postMessage({ type: "flushed" });
      }
    };
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const ch0 = input[0];
    if (!ch0 || ch0.length === 0) return true;
    const chCount = input.length;

    for (let i = 0; i < ch0.length; i++) {
      let sample = ch0[i];
      if (chCount > 1) {
        let sum = sample;
        for (let c = 1; c < chCount; c++) {
          sum += input[c][i] || 0;
        }
        sample = sum / chCount;
      }
      this._buffer[this._offset++] = sample;
      if (this._offset >= this._chunkSize) {
        const out = this._buffer;
        this._buffer = new Float32Array(this._chunkSize);
        this._offset = 0;
        this.port.postMessage({ type: "chunk", data: out }, [out.buffer]);
      }
    }
    return true;
  }
}
registerProcessor("${WORKLET_PROCESSOR_NAME}", BldyPcmCaptureProcessor);
`;

async function resampleTo16k(
  merged: Float32Array<ArrayBuffer>,
  srcRate: number
): Promise<Float32Array> {
  const targetRate = 16000;
  if (merged.length === 0) return new Float32Array(0);
  if (srcRate === targetRate) return merged;

  const targetLength = Math.max(1, Math.round((merged.length * targetRate) / srcRate));
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  if (OfflineCtx) {
    try {
      const offline = new OfflineCtx(1, targetLength, targetRate);
      const audioBuffer = offline.createBuffer(1, merged.length, srcRate);
      audioBuffer.copyToChannel(merged, 0);

      const bufSource = offline.createBufferSource();
      bufSource.buffer = audioBuffer;
      bufSource.connect(offline.destination);
      bufSource.start(0);

      const rendered = await offline.startRendering();
      return new Float32Array(rendered.getChannelData(0));
    } catch {
      // Fall through to anti-aliased JS resampler
    }
  }

  // Anti-aliased windowed box-filter + linear interpolation fallback
  const ratio = srcRate / targetRate;
  const out = new Float32Array(targetLength);
  const halfWin = Math.max(1, Math.floor(ratio * 0.5));
  for (let i = 0; i < targetLength; i++) {
    const center = i * ratio;
    const start = Math.max(0, Math.floor(center - halfWin));
    const end = Math.min(merged.length - 1, Math.ceil(center + halfWin));
    let sum = 0;
    let weightSum = 0;
    for (let j = start; j <= end; j++) {
      const dist = Math.abs(j - center);
      const w = Math.max(0, 1 - dist / (halfWin + 1));
      sum += merged[j] * w;
      weightSum += w;
    }
    out[i] = weightSum > 0 ? sum / weightSum : merged[Math.min(merged.length - 1, Math.round(center))];
  }
  return out;
}

export class LocalVoiceRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private fallbackProcessor: ScriptProcessorNode | null = null;
  private muteGain: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private totalSamples = 0;
  private peakRms = 0;
  private sampleRate = 48000;
  private rafId: number | null = null;
  private recording = false;
  private starting = false;
  private aborted = false;

  public isRecording(): boolean {
    return this.recording;
  }

  public isStarting(): boolean {
    return this.starting;
  }

  public getCapturedDurationSec(): number {
    return this.sampleRate > 0 ? this.totalSamples / this.sampleRate : 0;
  }

  public getPeakRms(): number {
    return this.peakRms;
  }

  public async start(
    onLevels?: (bars: number[], rms: number) => void,
    options?: {
      deviceId?: string;
      echoCancellation?: boolean;
      noiseSuppression?: boolean;
      autoGainControl?: boolean;
      meterOnly?: boolean;
      onAudioLevel?: (rms: number, elapsedMs: number) => void;
      onDeviceEnded?: () => void;
    }
  ): Promise<void> {
    if (this.recording || this.starting) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone access is not available in this browser context.");
    }

    this.starting = true;
    this.aborted = false;

    let ctx: AudioContext | null = null;
    let stream: MediaStream | null = null;
    const cleanupOnAbortOrError = () => {
      this.starting = false;
      if (stream) {
        for (const t of stream.getTracks()) t.stop();
      }
      if (ctx) {
        void ctx.close().catch(() => undefined);
      }
    };

    try {
      // Create AudioContext synchronously inside user gesture for Safari/WKWebView compatibility
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AudioCtx({ latencyHint: "interactive" });

      const audioConstraints: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: options?.echoCancellation ?? false,
        noiseSuppression: options?.noiseSuppression ?? true,
        autoGainControl: options?.autoGainControl ?? true,
        ...(options?.deviceId ? { deviceId: { ideal: options.deviceId } } : {}),
      };
      stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });

      if (this.aborted) {
        cleanupOnAbortOrError();
        return;
      }

      try {
        if (ctx.state === "suspended") {
          await ctx.resume();
        }
      } catch {
        // Continue; some browsers resume when audio nodes connect
      }

      if (this.aborted) {
        cleanupOnAbortOrError();
        return;
      }

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;

      // Route through a zero-gain sink so Safari/Bluetooth headsets never feedback
      const muteGain = ctx.createGain();
      muteGain.gain.value = 0;

      this.chunks = [];
      this.totalSamples = 0;
      this.peakRms = 0;
      this.sampleRate = ctx.sampleRate || 48000;

      const meterOnly = Boolean(options?.meterOnly);
      let workletNode: AudioWorkletNode | null = null;
      let fallbackProcessor: ScriptProcessorNode | null = null;

      if (meterOnly) {
        // Live mic test meter only reads AnalyserNode, so skip AudioWorklet/ScriptProcessor completely
        source.connect(analyser);
        analyser.connect(muteGain);
        muteGain.connect(ctx.destination);
      } else {
        const pushChunk = (chunk: Float32Array) => {
          if (!this.recording || chunk.length === 0) return;
          this.chunks.push(chunk);
          this.totalSamples += chunk.length;
          // Track rolling chunk RMS quickly (strided by 4 for minimal CPU)
          let sumSq = 0;
          let count = 0;
          for (let i = 0; i < chunk.length; i += 4) {
            const v = chunk[i];
            sumSq += v * v;
            count++;
          }
          if (count > 0) {
            const rms = Math.sqrt(sumSq / count);
            if (rms > this.peakRms) this.peakRms = rms;
            options?.onAudioLevel?.(rms, this.getCapturedDurationSec() * 1000);
          }
        };

        // Prefer off-main-thread AudioWorklet so React renders never drop audio frames
        if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
          let blobUrl: string | null = null;
          try {
            const blob = new Blob([WORKLET_PROCESSOR_SOURCE], { type: "application/javascript" });
            blobUrl = URL.createObjectURL(blob);
            await ctx.audioWorklet.addModule(blobUrl);
            if (this.aborted) {
              cleanupOnAbortOrError();
              return;
            }
            workletNode = new AudioWorkletNode(ctx, WORKLET_PROCESSOR_NAME, {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              channelCount: 1,
            });
            workletNode.port.onmessage = (
              ev: MessageEvent<{ type?: string; data?: Float32Array }>
            ) => {
              if (ev.data?.type === "chunk" && ev.data.data instanceof Float32Array) {
                pushChunk(ev.data.data);
              }
            };
          } catch {
            workletNode = null;
          } finally {
            if (blobUrl) URL.revokeObjectURL(blobUrl);
          }
        }

        // Re-check abort flag after AudioWorklet setup (even if addModule threw) so cancelled sessions never leak an open mic
        if (this.aborted) {
          cleanupOnAbortOrError();
          return;
        }

        if (workletNode) {
          source.connect(analyser);
          analyser.connect(workletNode);
          workletNode.connect(muteGain);
          muteGain.connect(ctx.destination);
        } else {
          fallbackProcessor = ctx.createScriptProcessor(2048, 1, 1);
          fallbackProcessor.onaudioprocess = (ev) => {
            if (!this.recording) return;
            const input = ev.inputBuffer.getChannelData(0);
            pushChunk(new Float32Array(input));
          };
          source.connect(analyser);
          analyser.connect(fallbackProcessor);
          fallbackProcessor.connect(muteGain);
          muteGain.connect(ctx.destination);
        }
      }

      // Watch for unplugged microphone or Bluetooth headset disconnect
      for (const track of stream.getTracks()) {
        track.onended = () => {
          if (this.recording) {
            options?.onDeviceEnded?.();
          }
        };
      }

      this.stream = stream;
      this.audioCtx = ctx;
      this.analyser = analyser;
      this.source = source;
      this.workletNode = workletNode;
      this.fallbackProcessor = fallbackProcessor;
      this.muteGain = muteGain;
      this.recording = true;
      this.starting = false;
    } catch (err) {
      cleanupOnAbortOrError();
      throw err;
    }

    if (onLevels && this.analyser) {
      const freq = new Uint8Array(this.analyser.frequencyBinCount);
      const timeDomain = new Float32Array(this.analyser.fftSize);
      const barCount = 14;
      let lastEmit = 0;
      const tick = (now: number) => {
        if (!this.recording || !this.analyser) return;
        // Throttle visual meter updates cleanly to ~24fps
        if (now - lastEmit >= 40) {
          lastEmit = now;
          this.analyser.getByteFrequencyData(freq);
          this.analyser.getFloatTimeDomainData(timeDomain);

          let sumSq = 0;
          for (let i = 0; i < timeDomain.length; i++) {
            const s = timeDomain[i];
            sumSq += s * s;
          }
          const rms = Math.sqrt(sumSq / timeDomain.length);

          // Sample vocal frequency range (~150Hz to ~4.5kHz) for expressive bars
          const maxBin = Math.min(freq.length - 1, Math.max(barCount + 2, Math.floor(freq.length * 0.45)));
          const minBin = 1;
          const span = Math.max(1, maxBin - minBin);
          const bars: number[] = [];
          for (let i = 0; i < barCount; i++) {
            const bin = minBin + Math.floor((i / Math.max(1, barCount - 1)) * span);
            const raw = freq[Math.min(freq.length - 1, bin)] / 255;
            const boosted = Math.pow(raw, 0.78) * 1.25;
            const combined = Math.max(boosted, Math.min(1, rms * 5.2));
            bars.push(Math.max(0.14, Math.min(1, combined)));
          }
          onLevels(bars, rms);
        }
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }
  }

  /**
   * Returns a non-destructive 16kHz mono PCM snapshot of audio captured so far
   * (clamped to the most recent maxSeconds) for live streaming preview.
   */
  public async getSnapshotPcm16k(maxSeconds = 26): Promise<Float32Array> {
    if (!this.recording || this.chunks.length === 0) {
      return new Float32Array(0);
    }
    const srcRate = this.sampleRate;
    const maxSamples = Math.round(maxSeconds * srcRate);
    const snapshotChunks = this.chunks.slice();

    // Keep the trailing maxSamples cleanly
    let kept = 0;
    let startIdx = snapshotChunks.length;
    while (startIdx > 0 && kept < maxSamples) {
      startIdx--;
      kept += snapshotChunks[startIdx].length;
    }
    const selected = snapshotChunks.slice(startIdx);
    const total = selected.reduce((sum, c) => sum + c.length, 0);
    if (total === 0) return new Float32Array(0);

    const merged = new Float32Array(total);
    let offset = 0;
    for (const chunk of selected) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return resampleTo16k(merged, srcRate);
  }

  public cancel(): void {
    this.aborted = true;
    this.recording = false;
    this.starting = false;
    this.chunks = [];
    this.totalSamples = 0;
    this.peakRms = 0;
    this.cleanup();
  }

  public async stopAndGetPcm16k(): Promise<Float32Array> {
    this.aborted = true;

    // Flush the final partial worklet buffer (~20-40ms) so ending words never clip
    if (this.recording && this.workletNode) {
      const node = this.workletNode;
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        const prevHandler = node.port.onmessage;
        node.port.onmessage = (ev: MessageEvent<{ type?: string; data?: Float32Array }>) => {
          if (ev.data?.type === "chunk" && ev.data.data instanceof Float32Array) {
            this.chunks.push(ev.data.data);
            this.totalSamples += ev.data.data.length;
          } else if (ev.data?.type === "flushed") {
            node.port.onmessage = prevHandler;
            finish();
          }
        };
        try {
          node.port.postMessage({ type: "flush" });
        } catch {
          finish();
        }
        setTimeout(finish, 90);
      });
    }

    this.recording = false;
    this.starting = false;
    const recorded = this.chunks;
    const srcRate = this.sampleRate;
    this.chunks = [];
    this.totalSamples = 0;
    this.cleanup();

    const totalSamples = recorded.reduce((sum, c) => sum + c.length, 0);
    if (totalSamples === 0) return new Float32Array(0);

    const merged = new Float32Array(totalSamples);
    let offset = 0;
    for (const chunk of recorded) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }

    return resampleTo16k(merged, srcRate);
  }

  private cleanup(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    try {
      if (this.workletNode) {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      }
    } catch {
      // ignore
    }
    try {
      if (this.fallbackProcessor) {
        this.fallbackProcessor.onaudioprocess = null;
        this.fallbackProcessor.disconnect();
      }
    } catch {
      // ignore
    }
    try {
      this.muteGain?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.analyser?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.source?.disconnect();
    } catch {
      // ignore
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
    }
    void this.audioCtx?.close().catch(() => undefined);
    this.workletNode = null;
    this.fallbackProcessor = null;
    this.muteGain = null;
    this.analyser = null;
    this.source = null;
    this.stream = null;
    this.audioCtx = null;
  }
}
