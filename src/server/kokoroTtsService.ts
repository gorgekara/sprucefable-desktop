import { fork, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { UatVoiceOption } from "../shared/types.js";

export const DEFAULT_KOKORO_VOICE = "af_heart";

export const KOKORO_VOICES: UatVoiceOption[] = [
  {
    id: "af_heart",
    name: "Heart",
    accent: "US English",
    gender: "Female",
    description: "Warm, natural flagship Kokoro narrator",
    grade: "A",
  },
  {
    id: "af_bella",
    name: "Bella",
    accent: "US English",
    gender: "Female",
    description: "Expressive, engaging demo presenter",
    grade: "A-",
  },
  {
    id: "af_nicole",
    name: "Nicole",
    accent: "US English",
    gender: "Female",
    description: "Crisp studio headphone delivery",
    grade: "B-",
  },
  {
    id: "af_sarah",
    name: "Sarah",
    accent: "US English",
    gender: "Female",
    description: "Clear conversational walkthrough voice",
    grade: "C+",
  },
  {
    id: "af_nova",
    name: "Nova",
    accent: "US English",
    gender: "Female",
    description: "Bright upbeat product narrator",
    grade: "C",
  },
  {
    id: "am_michael",
    name: "Michael",
    accent: "US English",
    gender: "Male",
    description: "Clear confident engineering presenter",
    grade: "C+",
  },
  {
    id: "am_fenrir",
    name: "Fenrir",
    accent: "US English",
    gender: "Male",
    description: "Grounded deep studio narrator",
    grade: "C+",
  },
  {
    id: "am_puck",
    name: "Puck",
    accent: "US English",
    gender: "Male",
    description: "Energetic walkthrough narrator",
    grade: "C+",
  },
  {
    id: "bf_emma",
    name: "Emma",
    accent: "UK English",
    gender: "Female",
    description: "Crisp British presenter",
    grade: "B-",
  },
  {
    id: "bm_george",
    name: "George",
    accent: "UK English",
    gender: "Male",
    description: "Warm British walkthrough narrator",
    grade: "C",
  },
];

const ALL_KNOWN_KOKORO_VOICES = new Set<string>([
  "af_heart",
  "af_alloy",
  "af_aoede",
  "af_bella",
  "af_jessica",
  "af_kore",
  "af_nicole",
  "af_nova",
  "af_river",
  "af_sarah",
  "af_sky",
  "am_adam",
  "am_echo",
  "am_eric",
  "am_fenrir",
  "am_liam",
  "am_michael",
  "am_onyx",
  "am_puck",
  "am_santa",
  "bf_emma",
  "bf_isabella",
  "bf_alice",
  "bf_lily",
  "bm_george",
  "bm_lewis",
  "bm_daniel",
  "bm_fable",
]);

interface WorkerResponse {
  id: number;
  ok: boolean;
  ready?: boolean;
  durationSec?: number;
  voice?: string;
  wavBytes?: Uint8Array;
  error?: string;
}

interface PendingRequest {
  resolve: (res: WorkerResponse) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const IDLE_SHUTDOWN_MS = 10 * 60 * 1000;
const requireFromHere = createRequire(import.meta.url);

let workerProc: ChildProcess | null = null;
let workerReady = false;
let nextRequestId = 1;
let idleTimer: NodeJS.Timeout | null = null;
let kokoroResolvedPath: string | null | undefined;
let synthesisQueue: Promise<unknown> = Promise.resolve();
let shutdownHookRegistered = false;
const pendingRequests = new Map<number, PendingRequest>();

function resolveKokoroPackagePath(): string | null {
  if (kokoroResolvedPath !== undefined) return kokoroResolvedPath;
  try {
    kokoroResolvedPath = requireFromHere.resolve("kokoro-js");
  } catch {
    kokoroResolvedPath = null;
  }
  return kokoroResolvedPath;
}

function hasCachedKokoroModel(): boolean {
  const candidates: string[] = [
    path.join(
      process.env.BLDY_DATA_DIR || path.join(os.homedir(), ".bldy"),
      "models",
      "onnx-community",
      "Kokoro-82M-v1.0-ONNX",
      "onnx",
      "model_quantized.onnx"
    ),
  ];
  const pkgEntry = resolveKokoroPackagePath();
  if (pkgEntry) {
    const pkgRoot = path.resolve(path.dirname(pkgEntry), "..");
    candidates.push(
      path.join(
        pkgRoot,
        "node_modules",
        "@huggingface",
        "transformers",
        ".cache",
        "onnx-community",
        "Kokoro-82M-v1.0-ONNX",
        "onnx",
        "model_quantized.onnx"
      )
    );
  }
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).size > 1_000_000) {
        return true;
      }
    } catch {
      // try next candidate
    }
  }
  return false;
}

function resolveWorkerScriptPath(): { scriptPath: string; execArgv: string[] } {
  const currentFile = fileURLToPath(import.meta.url);
  const ext = path.extname(currentFile);
  const sibling = path.join(path.dirname(currentFile), `kokoroWorker${ext}`);
  if (fs.existsSync(sibling)) {
    return {
      scriptPath: sibling,
      execArgv: ext === ".ts" ? process.execArgv : [],
    };
  }
  const jsFallback = path.join(path.dirname(currentFile), "kokoroWorker.js");
  return {
    scriptPath: jsFallback,
    execArgv: [],
  };
}

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleShutdown(): void {
  clearIdleTimer();
  if (!workerProc || pendingRequests.size > 0) return;
  idleTimer = setTimeout(() => {
    if (pendingRequests.size === 0 && workerProc) {
      terminateWorker();
    }
  }, IDLE_SHUTDOWN_MS);
  idleTimer.unref();
}

function rejectAllPending(reason: Error): void {
  for (const [id, pending] of pendingRequests.entries()) {
    clearTimeout(pending.timer);
    pending.reject(reason);
    pendingRequests.delete(id);
  }
}

function terminateWorker(): void {
  clearIdleTimer();
  const proc = workerProc;
  workerProc = null;
  workerReady = false;
  if (!proc) return;
  try {
    proc.disconnect();
  } catch {
    // ignore if already disconnected
  }
  try {
    proc.kill();
  } catch {
    // ignore if already exited
  }
}

function ensureWorker(): ChildProcess {
  if (workerProc && workerProc.connected && !workerProc.killed) {
    clearIdleTimer();
    return workerProc;
  }

  if (!resolveKokoroPackagePath()) {
    throw new Error("kokoro-js package is not installed.");
  }

  const { scriptPath, execArgv } = resolveWorkerScriptPath();
  // Run Kokoro-82M in an isolated child process so its @huggingface/transformers v3 +
  // onnxruntime-node v1.21 never collides with Whisper's @huggingface/transformers v4 +
  // onnxruntime-node v1.30 in the main server process.
  const child = fork(scriptPath, [], {
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    serialization: "advanced",
    execArgv,
  });

  workerProc = child;
  workerReady = false;

  if (!shutdownHookRegistered) {
    shutdownHookRegistered = true;
    process.once("exit", () => {
      terminateWorker();
    });
  }

  // Drain child stdout so verbose model logs can never stall on a full 64KB pipe buffer
  child.stdout?.resume();

  child.stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8").trim();
    if (text && !text.includes("Removing initializer")) {
      console.error(`[kokoro-worker] ${text}`);
    }
  });

  child.on("message", (raw: unknown) => {
    if (!raw || typeof raw !== "object" || typeof (raw as { id?: unknown }).id !== "number") {
      return;
    }
    const res = raw as WorkerResponse;
    if (res.ready) {
      workerReady = true;
    }
    const pending = pendingRequests.get(res.id);
    if (!pending) return;
    pendingRequests.delete(res.id);
    clearTimeout(pending.timer);
    if (res.ok) {
      pending.resolve(res);
    } else {
      pending.reject(new Error(res.error || "Kokoro TTS worker synthesis failed."));
    }
    scheduleIdleShutdown();
  });

  child.on("exit", (code, signal) => {
    if (workerProc === child) {
      workerProc = null;
      workerReady = false;
      clearIdleTimer();
    }
    if (pendingRequests.size > 0) {
      rejectAllPending(
        new Error(
          `Kokoro TTS worker exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "none"}).`
        )
      );
    }
  });

  child.on("error", (err) => {
    if (workerProc === child) {
      workerProc = null;
      workerReady = false;
      clearIdleTimer();
    }
    rejectAllPending(err instanceof Error ? err : new Error(String(err)));
  });

  return child;
}

function sendWorkerRequestOnce(
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<WorkerResponse> {
  return new Promise<WorkerResponse>((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = ensureWorker();
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    const id = nextRequestId++;
    const timer = setTimeout(() => {
      pendingRequests.delete(id);
      terminateWorker();
      reject(new Error(`Kokoro TTS worker timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    timer.unref();

    pendingRequests.set(id, { resolve, reject, timer });

    try {
      child.send({ ...payload, id }, (err) => {
        if (err) {
          const pending = pendingRequests.get(id);
          if (pending) {
            pendingRequests.delete(id);
            clearTimeout(pending.timer);
            reject(err);
          }
        }
      });
    } catch (err) {
      const pending = pendingRequests.get(id);
      if (pending) {
        pendingRequests.delete(id);
        clearTimeout(pending.timer);
      }
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function sendWorkerRequest(
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<WorkerResponse> {
  try {
    return await sendWorkerRequestOnce(payload, timeoutMs);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const shouldRetry =
      message.includes("exited unexpectedly") ||
      message.includes("channel closed") ||
      message.includes("ERR_IPC_CHANNEL_CLOSED");
    if (!shouldRetry) {
      throw err;
    }
    terminateWorker();
    return await sendWorkerRequestOnce(payload, timeoutMs);
  }
}

async function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const prev = synthesisQueue;
  let release!: () => void;
  synthesisQueue = new Promise<void>((r) => {
    release = r;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function isKokoroVoiceId(voice: string | null | undefined): boolean {
  if (!voice) return false;
  return ALL_KNOWN_KOKORO_VOICES.has(voice.trim().toLowerCase());
}

export function resolveKokoroVoiceId(
  requested?: string | null,
  fallback: string = DEFAULT_KOKORO_VOICE
): string {
  const cleanReq = requested?.trim().toLowerCase();
  if (cleanReq && ALL_KNOWN_KOKORO_VOICES.has(cleanReq)) {
    return cleanReq;
  }
  const cleanFb = fallback.trim().toLowerCase();
  if (ALL_KNOWN_KOKORO_VOICES.has(cleanFb)) {
    return cleanFb;
  }
  return DEFAULT_KOKORO_VOICE;
}

export function isKokoroReady(): boolean {
  return workerReady || hasCachedKokoroModel();
}

export function isKokoroAvailable(): boolean {
  return resolveKokoroPackagePath() !== null;
}

export async function ensureKokoroLoaded(): Promise<void> {
  await runSerialized(async () => {
    await sendWorkerRequest({ type: "warmup" }, 180_000);
  });
}

/**
 * Synthesizes natural Kokoro-82M speech into a WAV Buffer inside an isolated worker process.
 */
export async function synthesizeKokoroWavBuffer(
  text: string,
  opts?: { voice?: string | null; speed?: number }
): Promise<{ wavBuffer: Buffer; durationSec: number; voice: string }> {
  const clean = text.trim();
  if (!clean) {
    throw new Error("Cannot synthesize empty narration text.");
  }
  const voice = resolveKokoroVoiceId(opts?.voice);
  const speed = Math.max(0.75, Math.min(1.35, opts?.speed ?? 1.02));

  return runSerialized(async () => {
    const res = await sendWorkerRequest(
      {
        type: "synthesize",
        text: clean,
        voice,
        speed,
      },
      120_000
    );
    if (!res.wavBytes || res.wavBytes.byteLength === 0) {
      throw new Error("Kokoro TTS worker returned empty audio buffer.");
    }
    const wavBuffer = Buffer.from(
      res.wavBytes.buffer,
      res.wavBytes.byteOffset,
      res.wavBytes.byteLength
    );
    return {
      wavBuffer,
      durationSec: res.durationSec ?? 0,
      voice: res.voice ?? voice,
    };
  });
}

/**
 * Synthesizes natural Kokoro-82M speech directly to a WAV file on disk.
 */
export async function synthesizeKokoroToWavFile(
  text: string,
  outWavPath: string,
  opts?: { voice?: string | null; speed?: number }
): Promise<{ durationSec: number; voice: string }> {
  const clean = text.trim();
  if (!clean) {
    throw new Error("Cannot synthesize empty narration text.");
  }
  const voice = resolveKokoroVoiceId(opts?.voice);
  const speed = Math.max(0.75, Math.min(1.35, opts?.speed ?? 1.02));

  return runSerialized(async () => {
    const res = await sendWorkerRequest(
      {
        type: "synthesize",
        text: clean,
        voice,
        speed,
        outWavPath,
      },
      120_000
    );
    if (!fs.existsSync(outWavPath) || fs.statSync(outWavPath).size === 0) {
      throw new Error("Kokoro TTS worker did not produce a valid WAV file.");
    }
    return {
      durationSec: res.durationSec ?? 0,
      voice: res.voice ?? voice,
    };
  });
}
