import fs from "node:fs";

interface KokoroRawAudio {
  audio: Float32Array;
  sampling_rate: number;
}

interface KokoroInstance {
  generate: (
    text: string,
    opts?: { voice?: string; speed?: number }
  ) => Promise<KokoroRawAudio>;
}

interface WorkerWarmupRequest {
  id: number;
  type: "warmup";
}

interface WorkerSynthesizeRequest {
  id: number;
  type: "synthesize";
  text: string;
  voice: string;
  speed: number;
  outWavPath?: string;
}

type WorkerRequest = WorkerWarmupRequest | WorkerSynthesizeRequest;

interface WorkerResponse {
  id: number;
  ok: boolean;
  ready?: boolean;
  durationSec?: number;
  voice?: string;
  wavBytes?: Uint8Array;
  error?: string;
}

const KOKORO_MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";

let ttsInstance: KokoroInstance | null = null;
let loadingPromise: Promise<KokoroInstance> | null = null;
let requestChain: Promise<void> = Promise.resolve();

async function ensureLoaded(): Promise<KokoroInstance> {
  if (ttsInstance) return ttsInstance;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    try {
      // Kokoro owns its Transformers v3 cache. Importing the app's v4 runtime
      // here also loads a second native ONNX binding and breaks generation.
      const mod = (await import("kokoro-js")) as unknown as {
        KokoroTTS: {
          from_pretrained: (
            modelId: string,
            opts?: { dtype?: string; device?: string }
          ) => Promise<KokoroInstance>;
        };
      };
      const instance = await mod.KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
        dtype: "q8",
        device: "cpu",
      });
      ttsInstance = instance;
      return instance;
    } finally {
      loadingPromise = null;
    }
  })();

  return loadingPromise;
}

/**
 * Splits narration text into clean <=280-char sentence chunks so Kokoro-82M
 * never truncates at its 510-phoneme window.
 */
function splitNarrationSentences(text: string, maxChars = 280): string[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const rawSentences = normalized.split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = "";

  const pushOversized = (sentence: string) => {
    const words = sentence.split(/\s+/);
    let part = "";
    for (const w of words) {
      if (part && part.length + 1 + w.length > maxChars) {
        chunks.push(part);
        part = w;
      } else {
        part = part ? `${part} ${w}` : w;
      }
    }
    if (part) chunks.push(part);
  };

  for (const s of rawSentences) {
    if (s.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      pushOversized(s);
    } else if (current && current.length + 1 + s.length > maxChars) {
      chunks.push(current);
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Encodes mono Float32 PCM (-1..1) into a standard 16-bit PCM WAV buffer.
 */
function encodeMonoPcm16Wav(samples: Float32Array, sampleRate: number): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = samples.length * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), offset);
    offset += 2;
  }
  return buf;
}

function reply(msg: WorkerResponse): void {
  if (typeof process.send === "function" && process.connected) {
    process.send(msg);
  }
}

async function handleRequest(req: WorkerRequest): Promise<void> {
  try {
    if (req.type === "warmup") {
      await ensureLoaded();
      reply({ id: req.id, ok: true, ready: true });
      return;
    }

    if (req.type === "synthesize") {
      const tts = await ensureLoaded();
      const clean = req.text.trim();
      const voice = req.voice;
      const speed = Math.max(0.75, Math.min(1.35, req.speed));
      const sentences = splitNarrationSentences(clean);
      const chunks: Float32Array[] = [];
      let sampleRate = 24000;

      for (const sentence of sentences) {
        const piece = await tts.generate(sentence, { voice, speed });
        if (piece?.audio?.length) {
          sampleRate = piece.sampling_rate || 24000;
          chunks.push(piece.audio);
        }
      }

      if (chunks.length === 0) {
        const fallback = await tts.generate(clean, { voice, speed });
        sampleRate = fallback.sampling_rate || 24000;
        chunks.push(fallback.audio);
      }

      // Concatenate sentence chunks with a natural 180ms pause between sentences
      const gapSamples = Math.round(sampleRate * 0.18);
      const totalLength =
        chunks.reduce((sum, c) => sum + c.length, 0) +
        Math.max(0, chunks.length - 1) * gapSamples;
      const merged = new Float32Array(totalLength);
      let cursor = 0;
      for (let i = 0; i < chunks.length; i++) {
        merged.set(chunks[i], cursor);
        cursor += chunks[i].length;
        if (i < chunks.length - 1) {
          cursor += gapSamples;
        }
      }

      const wavBuffer = encodeMonoPcm16Wav(merged, sampleRate);
      const durationSec = merged.length / sampleRate;

      if (req.outWavPath) {
        fs.writeFileSync(req.outWavPath, wavBuffer);
        reply({ id: req.id, ok: true, ready: true, durationSec, voice });
      } else {
        reply({
          id: req.id,
          ok: true,
          ready: true,
          durationSec,
          voice,
          wavBytes: new Uint8Array(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength),
        });
      }
      return;
    }
  } catch (err) {
    reply({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

process.on("message", (msg: unknown) => {
  if (!msg || typeof msg !== "object" || typeof (msg as { id?: unknown }).id !== "number") {
    return;
  }
  const req = msg as WorkerRequest;
  requestChain = requestChain
    .then(() => handleRequest(req))
    .catch((err) => {
      reply({
        id: req.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
});

process.on("disconnect", () => {
  process.exit(0);
});
