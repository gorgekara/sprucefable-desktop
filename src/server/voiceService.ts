import fs from "node:fs";
import path from "node:path";
import type { VoiceModelOption, VoiceStatus } from "../shared/types.js";
import { getAppDataDir, HarnessDb } from "./db.js";
import type { WsHub } from "./wsHub.js";

export interface InternalVoiceModelSpec extends VoiceModelOption {
  dtype: Record<string, string>;
  cacheCheckFile: string;
}

const VOICE_MODEL_SPECS: InternalVoiceModelSpec[] = [
  {
    id: "onnx-community/whisper-large-v3-turbo",
    name: "Whisper Large v3 Turbo (Best Accuracy)",
    description: "OpenAI flagship local model: handles accents, fast speech, code terms, and 99 languages",
    sizeLabel: "~725 MB",
    dtype: { encoder_model: "q4", decoder_model_merged: "q4" },
    cacheCheckFile: "onnx/encoder_model_q4.onnx",
  },
  {
    id: "onnx-community/distil-small.en",
    name: "Distil-Whisper Small (Fast English)",
    description: "Sub-second local English dictation distilled from Whisper Large (~650ms per clip)",
    sizeLabel: "~410 MB",
    dtype: { encoder_model: "fp32", decoder_model_merged: "q8" },
    cacheCheckFile: "onnx/encoder_model.onnx",
  },
  {
    id: "onnx-community/whisper-small",
    name: "Whisper Small (Multilingual)",
    description: "Balanced multilingual local transcription with full-precision encoder",
    sizeLabel: "~485 MB",
    dtype: { encoder_model: "fp32", decoder_model_merged: "q8" },
    cacheCheckFile: "onnx/encoder_model.onnx",
  },
  {
    id: "onnx-community/whisper-base.en",
    name: "Whisper Base (Light English)",
    description: "Lightweight local English dictation (~400ms per clip, lower RAM)",
    sizeLabel: "~130 MB",
    dtype: { encoder_model: "fp32", decoder_model_merged: "q8" },
    cacheCheckFile: "onnx/encoder_model.onnx",
  },
  {
    id: "onnx-community/whisper-tiny.en",
    name: "Whisper Tiny (Ultra-Light)",
    description: "Smallest fallback footprint for constrained machines",
    sizeLabel: "~75 MB",
    dtype: { encoder_model: "fp32", decoder_model_merged: "q8" },
    cacheCheckFile: "onnx/encoder_model.onnx",
  },
];

export const LOCAL_VOICE_MODELS: VoiceModelOption[] = VOICE_MODEL_SPECS.map(
  ({ id, name, description, sizeLabel }) => ({ id, name, description, sizeLabel })
);

const DEFAULT_VOICE_MODEL_ID = "onnx-community/whisper-large-v3-turbo";
const FAST_PREVIEW_CANDIDATES_EN = [
  "onnx-community/whisper-base.en",
  "onnx-community/distil-small.en",
  "onnx-community/whisper-small",
];
const FAST_PREVIEW_CANDIDATES_MULTI = ["onnx-community/whisper-small"];

// Complete Whisper supported ISO 639-1 / Whisper language codes (99 languages + auto)
export const VALID_WHISPER_LANGUAGES = new Set<string>([
  "auto", "en", "zh", "de", "es", "ru", "ko", "fr", "ja", "pt", "tr", "pl", "ca", "nl", "ar",
  "sv", "it", "id", "hi", "fi", "vi", "he", "uk", "el", "ms", "cs", "ro", "da", "hu", "ta",
  "no", "th", "ur", "hr", "bg", "lt", "la", "mi", "ml", "cy", "sk", "te", "fa", "lv", "bn",
  "sr", "az", "sl", "kn", "et", "mk", "br", "eu", "is", "hy", "ne", "mn", "bs", "kk", "sq",
  "sw", "gl", "mr", "pa", "si", "km", "sn", "yo", "so", "af", "oc", "ka", "be", "tg", "sd",
  "gu", "am", "yi", "lo", "uz", "fo", "ht", "ps", "tk", "nn", "mt", "sa", "lb", "my", "bo",
  "tl", "mg", "as", "tt", "haw", "ln", "ha", "ba", "jw", "su",
]);

const WHISPER_LANG_ALIASES: Record<string, string> = {
  yue: "zh",
  cmn: "zh",
  jv: "jw",
  nb: "no",
  fil: "tl",
  iw: "he",
  in: "id",
  ji: "yi",
};

type AsrPipeline = ((
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<{ text?: string } | Array<{ text?: string }>>) & {
  dispose?: () => Promise<void> | void;
  processor?: (audio: Float32Array) => Promise<Record<string, unknown>>;
  tokenizer?: {
    decode: (ids: number[], opts?: { skip_special_tokens?: boolean }) => string;
  };
  model?: {
    generate?: (args: Record<string, unknown>) => Promise<{ tolist: () => Array<Array<number | bigint>> }>;
    generation_config?: {
      decoder_start_token_id?: number;
      is_multilingual?: boolean;
    };
  };
};

async function detectWhisperLanguage(pipe: AsrPipeline, pcm: Float32Array): Promise<string | null> {
  try {
    const startId = pipe.model?.generation_config?.decoder_start_token_id;
    if (typeof startId !== "number" || !pipe.processor || !pipe.model?.generate || !pipe.tokenizer) {
      return null;
    }
    // Use up to the first 12s of speech for fast 1-token language-ID classification
    const probePcm = pcm.length > 12 * 16000 ? pcm.subarray(0, 12 * 16000) : pcm;
    const inputs = await pipe.processor(probePcm);
    const out = await pipe.model.generate({
      ...inputs,
      max_new_tokens: 1,
      decoder_input_ids: [[startId]],
    });
    const rows = out.tolist();
    const langTokenId = rows?.[0]?.[1];
    if (langTokenId === undefined) return null;
    const decoded = pipe.tokenizer.decode([Number(langTokenId)], { skip_special_tokens: false });
    const match = decoded.match(/<\|([a-z]{2,3})\|>/i);
    if (!match) return null;
    const rawCode = match[1].toLowerCase();
    const normalized = WHISPER_LANG_ALIASES[rawCode] ?? rawCode;
    return normalized !== "auto" && VALID_WHISPER_LANGUAGES.has(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

async function buildWhisperDecodeOptions(
  pipe: AsrPipeline,
  modelId: string,
  language: string,
  useChunking: boolean,
  pcm: Float32Array
): Promise<Record<string, unknown>> {
  const isEnglishOnly = modelId.endsWith(".en");
  const chunkOpts = useChunking ? { chunk_length_s: 30, stride_length_s: 5 } : {};
  if (isEnglishOnly) {
    return chunkOpts;
  }
  const resolvedLang = WHISPER_LANG_ALIASES[language] ?? language;
  if (resolvedLang && resolvedLang !== "auto" && VALID_WHISPER_LANGUAGES.has(resolvedLang)) {
    return { ...chunkOpts, task: "transcribe", language: resolvedLang };
  }
  // 2-step language-ID: detect spoken language with a 1-token probe, then run full Whisper decode
  // with explicit language + task: "transcribe" so <|transcribe|> and <|notimestamps|> are always respected.
  const detected = await detectWhisperLanguage(pipe, pcm);
  if (detected) {
    return { ...chunkOpts, task: "transcribe", language: detected };
  }
  // Safe fallback: explicit task + language avoids suppress_tokens blocking <|transcribe|>
  return { ...chunkOpts, task: "transcribe", language: "en" };
}

function getSpecForModel(modelId: string): InternalVoiceModelSpec {
  return VOICE_MODEL_SPECS.find((m) => m.id === modelId) ?? VOICE_MODEL_SPECS[0];
}

function isModelCachedLocally(modelId: string): boolean {
  const spec = getSpecForModel(modelId);
  const fullPath = path.join(getAppDataDir(), "models", modelId, spec.cacheCheckFile);
  try {
    return fs.existsSync(fullPath) && fs.statSync(fullPath).size > 1_000_000;
  } catch {
    return false;
  }
}

export class LocalVoiceService {
  private activeModelId: string;
  private language: string;
  private loadedModelId: string | null = null;
  private asrPipeline: AsrPipeline | null = null;
  private loadingModelId: string | null = null;
  private loadingPromise: Promise<AsrPipeline> | null = null;

  // Lightweight live-preview sidecar (used only if already cached locally while a heavier model is active)
  private previewModelId: string | null = null;
  private previewPipeline: AsrPipeline | null = null;
  private previewLoadingPromise: Promise<AsrPipeline | null> | null = null;
  private previewQueue: Promise<unknown> = Promise.resolve();

  private inferenceQueue: Promise<unknown> = Promise.resolve();
  private activeFinalCount = 0;
  private progress: number | null = null;
  private progressLabel: string | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly db: HarnessDb,
    private readonly wsHub: WsHub
  ) {
    const saved = db.getSetting("voice_model_id");
    const migrated = db.getSetting("voice_model_migrated_v2") === "1";

    // Upgrade legacy installs stuck on the low-accuracy whisper-tiny.en default
    if (!migrated && (!saved || saved === "onnx-community/whisper-tiny.en")) {
      const upgraded = isModelCachedLocally(DEFAULT_VOICE_MODEL_ID)
        ? DEFAULT_VOICE_MODEL_ID
        : isModelCachedLocally("onnx-community/distil-small.en")
          ? "onnx-community/distil-small.en"
          : DEFAULT_VOICE_MODEL_ID;
      this.activeModelId = upgraded;
      db.setSetting("voice_model_id", upgraded);
      db.setSetting("voice_model_migrated_v2", "1");
    } else {
      this.activeModelId =
        saved && LOCAL_VOICE_MODELS.some((m) => m.id === saved) ? saved : DEFAULT_VOICE_MODEL_ID;
      if (!migrated) {
        db.setSetting("voice_model_migrated_v2", "1");
      }
    }
    const savedLang = (db.getSetting("voice_language") || "auto").trim().toLowerCase();
    const normSaved = WHISPER_LANG_ALIASES[savedLang] ?? savedLang;
    this.language = VALID_WHISPER_LANGUAGES.has(normSaved) ? normSaved : "auto";
  }

  public getStatus(): VoiceStatus {
    return {
      activeModelId: this.activeModelId,
      language: this.language,
      ready: Boolean(this.asrPipeline && this.loadedModelId === this.activeModelId),
      loading: Boolean(this.loadingPromise),
      progress: this.progress,
      progressLabel: this.progressLabel,
      models: LOCAL_VOICE_MODELS,
      lastError: this.lastError,
    };
  }

  /**
   * Gently preloads the active model on startup when its weights are already cached on disk
   * so the user's very first voice dictation starts with zero load latency.
   */
  public warmupIfCached(): void {
    if (isModelCachedLocally(this.activeModelId)) {
      void this.ensureLoaded().catch(() => undefined);
    }
  }

  private broadcastStatus(): void {
    this.wsHub.broadcast({ type: "voice.status", status: this.getStatus() });
  }

  public setLanguage(language: string): VoiceStatus {
    const raw = language.trim().toLowerCase() || "auto";
    // Normalize BCP-47 tags (e.g. pt-br, zh-cn) and standard ISO aliases (yue->zh, jv->jw, nb->no, fil->tl, iw->he)
    const rawBase = raw === "auto" ? "auto" : raw.split(/[-_]/)[0];
    const base = WHISPER_LANG_ALIASES[rawBase] ?? rawBase;
    if (!VALID_WHISPER_LANGUAGES.has(base)) {
      throw new Error(`Unsupported Whisper language code: ${language}`);
    }
    this.language = base;
    this.db.setSetting("voice_language", base);
    this.broadcastStatus();
    return this.getStatus();
  }

  public async setModel(modelId: string, preload = true, language?: string): Promise<VoiceStatus> {
    if (language !== undefined) {
      this.setLanguage(language);
    }
    if (!modelId) {
      return this.getStatus();
    }
    if (!LOCAL_VOICE_MODELS.some((m) => m.id === modelId)) {
      throw new Error(`Unknown local voice model: ${modelId}`);
    }
    this.activeModelId = modelId;
    this.db.setSetting("voice_model_id", modelId);
    this.db.setSetting("voice_model_migrated_v2", "1");

    if (this.loadedModelId !== modelId && this.asrPipeline) {
      const oldPipeline = this.asrPipeline;
      this.asrPipeline = null;
      this.loadedModelId = null;
      // Drain active inference queue before disposing old ONNX session to prevent mid-inference crashes
      this.inferenceQueue = this.inferenceQueue
        .catch(() => undefined)
        .then(() => Promise.resolve(oldPipeline.dispose?.()).catch(() => undefined));
    }

    this.lastError = null;
    this.broadcastStatus();

    if (preload) {
      void this.ensureLoaded().catch(() => undefined);
    }
    return this.getStatus();
  }

  private async ensureFastPreviewPipeline(): Promise<{ pipe: AsrPipeline; modelId: string } | null> {
    const wantMultilingual = Boolean(this.language && this.language !== "en");

    // If active model itself is fast and supports the selected language, reuse it directly
    if (
      this.activeModelId !== "onnx-community/whisper-large-v3-turbo" &&
      this.asrPipeline &&
      this.loadedModelId === this.activeModelId &&
      (!wantMultilingual || !this.activeModelId.endsWith(".en"))
    ) {
      return { pipe: this.asrPipeline, modelId: this.activeModelId };
    }

    if (
      this.previewPipeline &&
      this.previewModelId &&
      (!wantMultilingual || !this.previewModelId.endsWith(".en"))
    ) {
      return { pipe: this.previewPipeline, modelId: this.previewModelId };
    }

    // Only load a preview sidecar if its weights are ALREADY cached locally (never surprise-download!)
    // For non-English or auto-detect, prefer multilingual whisper-small over .en sidecars
    const candidates = wantMultilingual ? FAST_PREVIEW_CANDIDATES_MULTI : FAST_PREVIEW_CANDIDATES_EN;
    const candidate = candidates.find((id) => isModelCachedLocally(id));
    if (!candidate) {
      // If language is "auto" and English fast preview is cached, only allow it when active model is English-only
      if (this.language === "auto" && this.activeModelId.endsWith(".en")) {
        const enFallback = FAST_PREVIEW_CANDIDATES_EN.find((id) => isModelCachedLocally(id));
        if (!enFallback) return null;
      } else {
        return null;
      }
    }
    const chosenCandidate =
      candidate ?? FAST_PREVIEW_CANDIDATES_EN.find((id) => isModelCachedLocally(id));
    if (!chosenCandidate) return null;

    if (!this.previewLoadingPromise) {
      this.previewLoadingPromise = (async () => {
        try {
          const transformers = await import("@huggingface/transformers");
          const cacheDir = path.join(getAppDataDir(), "models");
          fs.mkdirSync(cacheDir, { recursive: true });
          transformers.env.cacheDir = cacheDir;
          const spec = getSpecForModel(chosenCandidate);
          const pipe = (await transformers.pipeline("automatic-speech-recognition", chosenCandidate, {
            dtype: spec.dtype as Record<string, "fp32" | "fp16" | "q8" | "q4">,
          })) as unknown as AsrPipeline;
          const prevPreview = this.previewPipeline;
          this.previewPipeline = pipe;
          this.previewModelId = chosenCandidate;
          if (prevPreview && prevPreview !== pipe) {
            void this.previewQueue
              .catch(() => undefined)
              .then(() => prevPreview.dispose?.())
              .catch(() => undefined);
          }
          return pipe;
        } catch {
          return null;
        } finally {
          this.previewLoadingPromise = null;
        }
      })();
    }

    const loaded = await this.previewLoadingPromise;
    if (!loaded || !this.previewModelId) return null;
    // Re-check language after async load so an .en preview model is never returned for non-English dictation
    const stillWantMulti = this.language !== "en";
    if (stillWantMulti && this.previewModelId.endsWith(".en") && !this.activeModelId.endsWith(".en")) {
      return null;
    }
    return { pipe: loaded, modelId: this.previewModelId };
  }

  public async ensureLoadedWithModel(): Promise<{ pipe: AsrPipeline; modelId: string }> {
    const pipe = await this.ensureLoaded();
    return { pipe, modelId: this.loadedModelId ?? this.activeModelId };
  }

  public async ensureLoaded(): Promise<AsrPipeline> {
    while (true) {
      if (this.asrPipeline && this.loadedModelId === this.activeModelId) {
        return this.asrPipeline;
      }

      if (this.loadingPromise) {
        if (this.loadingModelId === this.activeModelId) {
          const existing = await this.loadingPromise;
          if (existing && this.loadedModelId === this.activeModelId) {
            return existing;
          }
          continue;
        }
        await this.loadingPromise.catch(() => undefined);
        continue;
      }

      const targetModel = this.activeModelId;
      const spec = getSpecForModel(targetModel);
      this.loadingModelId = targetModel;
      this.lastError = null;
      this.progress = 0;
      this.progressLabel = `Loading ${spec.name}...`;
      this.broadcastStatus();

      let loadRun: Promise<AsrPipeline | null> | null = null;
      loadRun = (async (): Promise<AsrPipeline | null> => {
        try {
          const transformers = await import("@huggingface/transformers");
          const cacheDir = path.join(getAppDataDir(), "models");
          fs.mkdirSync(cacheDir, { recursive: true });
          transformers.env.cacheDir = cacheDir;

          const pipe = (await transformers.pipeline(
            "automatic-speech-recognition",
            targetModel,
            {
              dtype: spec.dtype as Record<string, "fp32" | "fp16" | "q8" | "q4">,
              progress_callback: (info: {
                status?: string;
                file?: string;
                progress?: number;
              }) => {
                if (this.activeModelId !== targetModel) return;
                if (typeof info.progress === "number") {
                  this.progress = Math.round(info.progress);
                  this.progressLabel = info.file
                    ? `Downloading ${path.basename(info.file)} (${this.progress}%)`
                    : `Downloading model (${this.progress}%)`;
                  this.broadcastStatus();
                } else if (info.status === "ready") {
                  this.progress = 100;
                  this.progressLabel = "Model ready";
                  this.broadcastStatus();
                }
              },
            }
          )) as unknown as AsrPipeline;

          if (this.activeModelId !== targetModel) {
            void Promise.resolve(pipe.dispose?.()).catch(() => undefined);
            return null;
          }

          this.asrPipeline = pipe;
          this.loadedModelId = targetModel;
          this.progress = 100;
          this.progressLabel = null;
          this.lastError = null;
          return pipe;
        } catch (err) {
          if (this.activeModelId !== targetModel) {
            return null;
          }
          const rawMsg = err instanceof Error ? err.message : String(err);
          this.lastError = /fetch|ENOTFOUND|ECONNREFUSED|network/i.test(rawMsg)
            ? `Could not download Whisper model (check internet connection for first-time download): ${rawMsg}`
            : rawMsg;
          this.progress = null;
          this.progressLabel = null;
          throw err;
        } finally {
          if (this.loadingPromise === loadRun) {
            this.loadingPromise = null;
            this.loadingModelId = null;
          }
          this.broadcastStatus();
        }
      })();

      this.loadingPromise = loadRun as Promise<AsrPipeline>;
      const result = await loadRun;
      if (result && this.loadedModelId === this.activeModelId) {
        return result;
      }
    }
  }

  public async transcribeAudio(
    buffer: Buffer,
    contentType: string,
    signal?: AbortSignal,
    options?: { partial?: boolean }
  ): Promise<{ text: string; durationMs: number; modelId: string; partial?: boolean }> {
    if (signal?.aborted) {
      throw new Error("Transcription cancelled.");
    }
    const rawPcm = decodeToFloat3216k(buffer, contentType);
    if (rawPcm.length < 1600) {
      return { text: "", durationMs: 0, modelId: this.activeModelId, partial: options?.partial };
    }

    const conditioned = conditionPcm16k(rawPcm);
    if (!conditioned.hasSpeech || conditioned.pcm.length < 1600) {
      return { text: "", durationMs: 0, modelId: this.activeModelId, partial: options?.partial };
    }

    // Fast non-blocking live preview path (never blocks final transcription, and shares lock when reusing main pipeline)
    if (options?.partial) {
      if (this.activeFinalCount > 0) {
        return { text: "", durationMs: 0, modelId: this.activeModelId, partial: true };
      }
      const runPreview = async () => {
        if (signal?.aborted || this.activeFinalCount > 0) {
          return { text: "", durationMs: 0, modelId: this.activeModelId, partial: true };
        }
        const previewTarget = await this.ensureFastPreviewPipeline();
        if (!previewTarget || signal?.aborted || this.activeFinalCount > 0) {
          return { text: "", durationMs: 0, modelId: this.activeModelId, partial: true };
        }
        const t0 = Date.now();
        const useChunking = conditioned.pcm.length > 28 * 16000;
        const decodeOpts = await buildWhisperDecodeOptions(
          previewTarget.pipe,
          previewTarget.modelId,
          this.language,
          useChunking,
          conditioned.pcm
        );
        const result = await previewTarget.pipe(conditioned.pcm, decodeOpts);
        const rawText = Array.isArray(result) ? result[0]?.text ?? "" : result?.text ?? "";
        const cleaned = cleanWhisperTranscript(rawText, conditioned.speechSec);
        return {
          text: cleaned,
          durationMs: Date.now() - t0,
          modelId: previewTarget.modelId,
          partial: true,
        };
      };

      // If preview reuses the active main pipeline, serialize on inferenceQueue to prevent ONNX Runtime session crashes
      const sharesMainPipeline =
        this.activeModelId !== "onnx-community/whisper-large-v3-turbo";
      if (sharesMainPipeline) {
        const queuedShared = this.inferenceQueue.then(runPreview, runPreview);
        this.inferenceQueue = queuedShared.catch(() => undefined);
        return queuedShared;
      }
      const queuedPreview = this.previewQueue.then(runPreview, runPreview);
      this.previewQueue = queuedPreview.catch(() => undefined);
      return queuedPreview;
    }

    // High-accuracy final transcription pass (serialized to protect ONNX session state)
    this.activeFinalCount++;
    const runTask = async () => {
      try {
        if (signal?.aborted) {
          throw new Error("Transcription cancelled.");
        }
        const { pipe: asr, modelId: modelUsed } = await this.ensureLoadedWithModel();
        if (signal?.aborted) {
          throw new Error("Transcription cancelled.");
        }
        const t0 = Date.now();
        // Only enable 30s chunking for clips exceeding 28s so normal utterances decode in one clean pass
        const useChunking = conditioned.pcm.length > 28 * 16000;
        const decodeOpts = await buildWhisperDecodeOptions(
          asr,
          modelUsed,
          this.language,
          useChunking,
          conditioned.pcm
        );
        const result = await asr(conditioned.pcm, decodeOpts);

        const rawText = Array.isArray(result) ? result[0]?.text ?? "" : result?.text ?? "";
        const cleaned = cleanWhisperTranscript(rawText, conditioned.speechSec);

        return {
          text: cleaned,
          durationMs: Date.now() - t0,
          modelId: modelUsed,
        };
      } finally {
        this.activeFinalCount = Math.max(0, this.activeFinalCount - 1);
      }
    };

    const queued = this.inferenceQueue.then(runTask, runTask);
    this.inferenceQueue = queued.catch(() => undefined);
    return queued;
  }
}

/**
 * Studio-grade 16kHz speech conditioning:
 * 1) DC offset removal
 * 2) 80Hz high-pass rumble/plosive filter
 * 3) Smart RMS-based silence trim (preserves 300ms leading/trailing breathing room & compresses >2.2s pauses)
 * 4) Speech-aware loudness normalization to ~-19 dBFS with smooth soft-limiting
 */
export function conditionPcm16k(input: Float32Array): {
  pcm: Float32Array;
  hasSpeech: boolean;
  speechSec: number;
} {
  if (input.length < 1600) {
    return { pcm: new Float32Array(0), hasSpeech: false, speechSec: 0 };
  }

  // 1. Remove DC offset
  let mean = 0;
  for (let i = 0; i < input.length; i++) mean += input[i];
  mean /= input.length;

  // 2. First-order high-pass filter at 80Hz (removes hum, desk vibration, breath thumps)
  const rc = 1 / (2 * Math.PI * 80);
  const dt = 1 / 16000;
  const alpha = rc / (rc + dt);
  const hp = new Float32Array(input.length);
  let prevIn = input[0] - mean;
  let prevOut = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i] - mean;
    const y = alpha * (prevOut + x - prevIn);
    hp[i] = y;
    prevIn = x;
    prevOut = y;
  }

  // 3. 20ms frame RMS energy map for voice activity detection
  const frameLen = 320; // 20ms at 16kHz
  const frameCount = Math.floor(hp.length / frameLen);
  if (frameCount === 0) {
    return { pcm: new Float32Array(0), hasSpeech: false, speechSec: 0 };
  }

  const rmsArr = new Float32Array(frameCount);
  let maxRms = 0;
  for (let f = 0; f < frameCount; f++) {
    let sumSq = 0;
    const base = f * frameLen;
    for (let j = 0; j < frameLen; j++) {
      const s = hp[base + j];
      sumSq += s * s;
    }
    const r = Math.sqrt(sumSq / frameLen);
    rmsArr[f] = r;
    if (r > maxRms) maxRms = r;
  }

  if (maxRms < 0.0018) {
    return { pcm: new Float32Array(0), hasSpeech: false, speechSec: 0 };
  }

  // Use 95th-percentile RMS instead of single-frame peak so a loud click/desk bump never clips quiet speech
  const sortedRms = Float32Array.from(rmsArr).sort();
  const p95Rms = sortedRms[Math.min(frameCount - 1, Math.floor(frameCount * 0.95))] || maxRms;
  const speechThresh = Math.max(0.0022, Math.min(0.012, p95Rms * 0.1));
  let firstSpeech = 0;
  let lastSpeech = frameCount - 1;
  while (firstSpeech < frameCount && rmsArr[firstSpeech] < speechThresh) firstSpeech++;
  while (lastSpeech > firstSpeech && rmsArr[lastSpeech] < speechThresh) lastSpeech--;

  if (firstSpeech >= frameCount) {
    return { pcm: new Float32Array(0), hasSpeech: false, speechSec: 0 };
  }

  const padFrames = 15; // 300ms breathing room so leading/trailing consonants never clip
  const startFrame = Math.max(0, firstSpeech - padFrames);
  const endFrame = Math.min(frameCount - 1, lastSpeech + padFrames);

  // Build compacted frame ranges: collapse dead internal silences > 2.2s down to 0.5s
  const maxPauseFrames = 110; // 2.2s
  const keptPauseFrames = 25; // 0.5s
  const segments: Array<[number, number]> = [];
  let segStart = startFrame;
  let silentRun = 0;
  let activeFrames = 0;
  let activeSumSq = 0;

  for (let f = startFrame; f <= endFrame; f++) {
    if (rmsArr[f] >= speechThresh) {
      activeFrames++;
      activeSumSq += rmsArr[f] * rmsArr[f];
      if (silentRun > maxPauseFrames) {
        const prevEnd = f - silentRun + keptPauseFrames;
        if (prevEnd > segStart) segments.push([segStart, prevEnd]);
        segStart = Math.max(prevEnd, f - Math.floor(keptPauseFrames / 2));
      }
      silentRun = 0;
    } else {
      silentRun++;
    }
  }
  segments.push([segStart, endFrame + 1]);

  let totalSamples = 0;
  for (const [a, b] of segments) {
    totalSamples += Math.max(0, b - a) * frameLen;
  }
  if (totalSamples < 1600 || activeFrames < 3) {
    return { pcm: new Float32Array(0), hasSpeech: false, speechSec: 0 };
  }

  const compacted = new Float32Array(totalSamples);
  let writeOff = 0;
  for (const [a, b] of segments) {
    const startIdx = a * frameLen;
    const endIdx = Math.min(hp.length, b * frameLen);
    if (endIdx > startIdx) {
      compacted.set(hp.subarray(startIdx, endIdx), writeOff);
      writeOff += endIdx - startIdx;
    }
  }
  const usable = writeOff < compacted.length ? compacted.subarray(0, writeOff) : compacted;

  // 4. Loudness normalization based on active speech RMS + gentle tanh soft-limiting
  const speechRms = Math.sqrt(activeSumSq / Math.max(1, activeFrames));
  let peak = 0;
  for (let i = 0; i < usable.length; i++) {
    const a = Math.abs(usable[i]);
    if (a > peak) peak = a;
  }
  if (peak < 1e-6) {
    return { pcm: new Float32Array(0), hasSpeech: false, speechSec: 0 };
  }

  const targetRms = 0.115; // ~-19 dBFS ideal Whisper vocal level
  const rawGain = targetRms / Math.max(speechRms, 0.002);
  const gain = Math.min(18, Math.max(0.5, rawGain));
  const out = new Float32Array(usable.length);
  for (let i = 0; i < usable.length; i++) {
    const v = usable[i] * gain;
    if (Math.abs(v) <= 0.85) {
      out[i] = v;
    } else {
      // Smooth soft-knee saturation between 0.85 and 0.98 prevents harsh clipping distortion
      const sign = v < 0 ? -1 : 1;
      const excess = (Math.abs(v) - 0.85) / 0.15;
      out[i] = sign * (0.85 + 0.13 * Math.tanh(excess));
    }
  }

  return {
    pcm: out,
    hasSpeech: true,
    speechSec: (activeFrames * frameLen) / 16000,
  };
}

const PHANTOM_HALLUCINATION_RE =
  /^(?:thank you(?: for watching| very much)?\.?|thanks for watching[.!]?|please subscribe[.!]?|bye[.!]?|you\.?|subtitles by.*|transcribed by.*|amara\.org.*|ご視聴ありがとうございました[。.]?|谢谢观看[。.]?|구독과 좋아요.*|vielen dank fürs zuschauen[.!]?|merci d'avoir regardé[.!]?|gracias por ver[.!]?|obrigado por assistir[.!]?|izlediğiniz için teşekkürler[.!]?|спасибо за просмотр[.!]?|ви благодарам за гледањето[.!]?|شكرا للمشاهدة[.!]?|شكراً للمشاهدة[.!]?|תודה שצפיתם[.!]?|\.+)$/iu;

/**
 * Cleans common Whisper silence artifacts, bracketed stage cues, and pathological repetition loops
 * while preserving genuine spoken content and punctuation across Latin, Cyrillic, Arabic, Indic, Thai, and CJK scripts.
 */
export function cleanWhisperTranscript(rawText: string, speechSec: number): string {
  let cleaned = rawText
    .replace(/\[(?:BLANK_AUDIO|inaudible|music|applause|laughter|silence|coughing|sighs?)\]/gi, " ")
    .replace(/\((?:blank audio|inaudible|music|applause|laughter|silence|sighs?|upbeat music)\)/gi, " ")
    .replace(/[♪♫]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";

  // Drop well-known Whisper dead-air phantom outputs on very brief clips (< 1.1s of active speech)
  if (speechSec < 1.1 && PHANTOM_HALLUCINATION_RE.test(cleaned)) {
    return "";
  }

  // Collapse pathological 4x+ identical word/phrase repetition loops across Unicode scripts (including combining marks)
  cleaned = cleaned.replace(
    /([\p{L}\p{M}\p{N}]+(?:\s+[\p{L}\p{M}\p{N}]+){0,2})(?:\s+\1){3,}/giu,
    "$1"
  );
  // Collapse space-less CJK and SE Asian repetition loops (4x+ identical 2..6 char substrings)
  cleaned = cleaned.replace(
    /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]{2,6})\1{3,}/gu,
    "$1"
  );

  return cleaned.replace(/\s+/g, " ").trim();
}

/**
 * Decodes either raw Float32LE 16kHz mono PCM or a 16-bit/32-bit PCM WAV buffer into 16kHz Float32Array.
 */
function decodeToFloat3216k(buffer: Buffer, contentType: string): Float32Array {
  const ct = contentType.toLowerCase().split(";")[0].trim();
  const hasRiffWave =
    buffer.byteLength > 44 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WAVE";
  const isWav = ct === "audio/wav" || ct === "audio/x-wav" || hasRiffWave;

  if (!isWav) {
    if (ct && ct !== "application/octet-stream" && ct !== "audio/pcm") {
      throw new Error(
        `Unsupported audio format (${ct}). Local transcription accepts 16kHz PCM or WAV audio.`
      );
    }
    const usableBytes = buffer.byteLength - (buffer.byteLength % 4);
    const out = new Float32Array(usableBytes / 4);
    for (let i = 0; i < out.length; i++) {
      const val = buffer.readFloatLE(i * 4);
      out[i] = Number.isFinite(val) ? Math.max(-1, Math.min(1, val)) : 0;
    }
    return out;
  }

  let offset = 12;
  let audioFormat = 1;
  let bitsPerSample = 16;
  let channels = 1;
  let sampleRate = 16000;
  let dataStart = 44;
  let dataSize = buffer.byteLength - 44;

  while (offset + 8 <= buffer.byteLength) {
    const chunkId = buffer.toString("ascii", offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    if (chunkId === "fmt " && offset + 24 <= buffer.byteLength) {
      audioFormat = buffer.readUInt16LE(offset + 8);
      channels = buffer.readUInt16LE(offset + 10);
      sampleRate = buffer.readUInt32LE(offset + 12) || 16000;
      bitsPerSample = buffer.readUInt16LE(offset + 22);
    } else if (chunkId === "data") {
      dataStart = offset + 8;
      dataSize = Math.min(chunkSize, buffer.byteLength - dataStart);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error("Unsupported audio format: compressed WAV encoding is not supported.");
  }
  if (![8, 16, 24, 32].includes(bitsPerSample)) {
    throw new Error(`Unsupported WAV bit depth (${bitsPerSample}-bit).`);
  }
  if (sampleRate < 4000 || sampleRate > 384000) {
    throw new Error(`Unsupported WAV sample rate (${sampleRate} Hz).`);
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameCount = Math.floor(dataSize / (bytesPerSample * Math.max(1, channels)));
  const maxAllowedFrames = Math.ceil(sampleRate * 600); // cap at 10 minutes to prevent OOM DoS
  if (frameCount > maxAllowedFrames) {
    throw new Error("Audio clip exceeds the 10-minute maximum transcription length.");
  }
  const mono = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      const pos = dataStart + (i * channels + ch) * bytesPerSample;
      if (pos + bytesPerSample > buffer.byteLength) continue;
      let sample = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        sample = buffer.readFloatLE(pos);
      } else if (bitsPerSample === 16) {
        sample = buffer.readInt16LE(pos) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = buffer[pos];
        const b1 = buffer[pos + 1];
        const b2 = buffer[pos + 2];
        let v = b0 | (b1 << 8) | (b2 << 16);
        if (v & 0x800000) v |= ~0xffffff;
        sample = v / 8388608;
      } else if (bitsPerSample === 32) {
        sample = buffer.readInt32LE(pos) / 2147483648;
      } else if (bitsPerSample === 8) {
        sample = (buffer[pos] - 128) / 128;
      }
      sum += Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
    }
    mono[i] = sum / Math.max(1, channels);
  }

  if (sampleRate === 16000) return mono;

  // Anti-aliased resampling to 16kHz for arbitrary WAV inputs
  const targetLen = Math.max(1, Math.round((mono.length * 16000) / sampleRate));
  const out = new Float32Array(targetLen);
  const ratio = sampleRate / 16000;
  const halfWin = Math.max(1, Math.floor(ratio * 0.5));
  for (let i = 0; i < targetLen; i++) {
    const center = i * ratio;
    const start = Math.max(0, Math.floor(center - halfWin));
    const end = Math.min(mono.length - 1, Math.ceil(center + halfWin));
    let sum = 0;
    let wSum = 0;
    for (let j = start; j <= end; j++) {
      const w = Math.max(0, 1 - Math.abs(j - center) / (halfWin + 1));
      sum += mono[j] * w;
      wSum += w;
    }
    out[i] = wSum > 0 ? sum / wSum : mono[Math.min(mono.length - 1, Math.round(center))];
  }
  return out;
}
