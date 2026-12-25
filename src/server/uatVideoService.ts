import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  MessageAttachment,
  Project,
  UatCapabilities,
  UatVideoChapter,
} from "../shared/types.js";
import { readStoredAttachment, saveUploadedAttachment } from "./attachments.js";
import { getAppDataDir } from "./db.js";
import { expandHomePath } from "./fsService.js";
import {
  DEFAULT_KOKORO_VOICE,
  KOKORO_VOICES,
  isKokoroAvailable,
  isKokoroReady,
  isKokoroVoiceId,
  resolveKokoroVoiceId,
  synthesizeKokoroToWavFile,
} from "./kokoroTtsService.js";

const execFileAsync = promisify(execFile);

export interface UatStoryboardStepInput {
  imagePath: string;
  title?: string;
  narration?: string;
  holdExtraSec?: number;
}

export interface UatVideoChapterInput {
  title: string;
  narration: string;
  startSec?: number;
}

export interface ComposeUatVideoInput {
  project: Project;
  title: string;
  summary?: string;
  voice?: string;
  speechRateWpm?: number;
  videoPath?: string;
  narration?: string;
  chapters?: UatVideoChapterInput[];
  steps?: UatStoryboardStepInput[];
  recordedBy?: string;
}

export interface ComposeUatVideoResult {
  attachment: MessageAttachment;
  localPath: string;
  durationSec: number;
  posterUrl: string | null;
  captionsUrl: string | null;
  chapters: UatVideoChapter[];
  narration: string;
  voice: string | null;
}

let cachedCapabilities: UatCapabilities | null = null;

async function commandExists(bin: string): Promise<boolean> {
  try {
    await execFileAsync(process.platform === "win32" ? "where" : "which", [bin], {
      timeout: 3000,
    });
    return true;
  } catch {
    return false;
  }
}

async function detectPreferredMacVoice(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("say", ["-v", "?"], { timeout: 4000 });
    const installed = new Set<string>();
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.match(/^([A-Za-z][A-Za-z0-9 ()'-]*?)\s{2,}[a-z]{2}_[A-Z]{2}/);
      if (m) installed.add(m[1].trim());
    }
    for (const candidate of ["Samantha", "Daniel", "Karen", "Moira", "Tessa", "Alex"]) {
      if (installed.has(candidate)) return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

export async function getUatVideoCapabilities(
  refresh = false,
  preferredVoice?: string | null
): Promise<UatCapabilities> {
  if (cachedCapabilities && !refresh) {
    return {
      ...cachedCapabilities,
      kokoroReady: isKokoroReady(),
      defaultVoice:
        cachedCapabilities.ttsEngine === "kokoro"
          ? resolveKokoroVoiceId(preferredVoice, cachedCapabilities.defaultVoice ?? DEFAULT_KOKORO_VOICE)
          : cachedCapabilities.defaultVoice,
    };
  }
  const [ffmpegAvailable, ffprobeAvailable] = await Promise.all([
    commandExists("ffmpeg"),
    commandExists("ffprobe"),
  ]);

  let ttsAvailable = false;
  let ttsEngine: UatCapabilities["ttsEngine"] = "none";
  let defaultVoice: string | null = null;

  if (isKokoroAvailable()) {
    ttsAvailable = true;
    ttsEngine = "kokoro";
    defaultVoice = resolveKokoroVoiceId(preferredVoice, DEFAULT_KOKORO_VOICE);
  } else if (process.platform === "darwin" && (await commandExists("say"))) {
    ttsAvailable = true;
    ttsEngine = "macos-say";
    defaultVoice = await detectPreferredMacVoice();
  } else if (await commandExists("espeak-ng")) {
    ttsAvailable = true;
    ttsEngine = "espeak";
  } else if (await commandExists("espeak")) {
    ttsAvailable = true;
    ttsEngine = "espeak";
  }

  cachedCapabilities = {
    ffmpegAvailable,
    ffprobeAvailable,
    ttsAvailable,
    ttsEngine,
    defaultVoice,
    kokoroReady: isKokoroReady(),
    voices: KOKORO_VOICES,
  };
  return { ...cachedCapabilities };
}

export function getProjectUatDir(projectId: string): string {
  const dir = path.join(getAppDataDir(), "projects", projectId, "uat");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getAllowedMediaRoots(project: Project): string[] {
  const roots = new Set<string>();
  const addRoot = (p: string) => {
    try {
      const resolved = path.resolve(expandHomePath(p));
      if (fs.existsSync(resolved)) {
        roots.add(fs.realpathSync(resolved));
      } else {
        roots.add(resolved);
      }
    } catch {
      // ignore invalid roots
    }
  };
  addRoot(project.path);
  for (const folder of project.folders ?? []) {
    addRoot(folder);
  }
  addRoot(os.tmpdir());
  if (fs.existsSync("/tmp")) addRoot("/tmp");
  if (fs.existsSync("/private/tmp")) addRoot("/private/tmp");
  addRoot(getAppDataDir());
  return Array.from(roots);
}

function resolveAllowedMediaFile(project: Project, rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error("Media file path is empty.");
  }
  const expanded = expandHomePath(trimmed);
  const candidate = path.isAbsolute(expanded)
    ? path.resolve(expanded)
    : path.resolve(project.path, expanded);
  if (!fs.existsSync(candidate)) {
    throw new Error(`Media file not found: ${candidate}`);
  }
  const realFile = fs.realpathSync(candidate);
  const stat = fs.statSync(realFile);
  if (!stat.isFile() || stat.size <= 0) {
    throw new Error(`Media path is not a readable non-empty file: ${realFile}`);
  }
  const allowedRoots = getAllowedMediaRoots(project);
  const allowed = allowedRoots.some(
    (root) => realFile === root || realFile.startsWith(root + path.sep)
  );
  if (!allowed) {
    throw new Error(
      `Media file "${realFile}" must live inside the project folder, temp directory, or SpruceFable data directory.`
    );
  }
  return realFile;
}

function cleanNarrationForSpeech(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_~#>]/g, "")
    .replace(/\s*(?:->|=>|\u2192)\s*/g, " to ")
    .replace(/\s*\u2014\s*/g, ", ")
    .replace(/\s*--\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

async function probeDurationSec(filePath: string): Promise<number> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ],
    { timeout: 15000 }
  );
  const parsed = Number.parseFloat(stdout.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

async function generateSilenceWav(outWav: string, durationSec: number): Promise<void> {
  const clamped = Math.max(0.2, Math.min(30, durationSec));
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=channel_layout=stereo:sample_rate=48000",
      "-t",
      clamped.toFixed(3),
      "-c:a",
      "pcm_s16le",
      outWav,
    ],
    { timeout: 30000 }
  );
}

async function synthesizeSpeechWav(params: {
  text: string;
  outWav: string;
  tmpDir: string;
  caps: UatCapabilities;
  voice?: string | null;
  speechRateWpm: number;
}): Promise<{ durationSec: number; spoken: boolean; usedVoice: string | null }> {
  const cleaned = cleanNarrationForSpeech(params.text);
  if (!cleaned || !params.caps.ttsAvailable) {
    const fallbackDur = cleaned ? Math.min(8, Math.max(2.5, cleaned.split(/\s+/).length / 2.6)) : 2.5;
    await generateSilenceWav(params.outWav, fallbackDur);
    return { durationSec: fallbackDur, spoken: false, usedVoice: null };
  }

  const stem = crypto.randomUUID().slice(0, 8);

  // 1. Primary: Local Kokoro-82M neural TTS (natural human-like voice, 24kHz -> 48kHz stereo)
  if (params.caps.ttsEngine === "kokoro") {
    try {
      const kokoroWav = path.join(params.tmpDir, `kokoro-${stem}.wav`);
      const speed = Math.max(0.8, Math.min(1.3, params.speechRateWpm / 172));
      const voice = resolveKokoroVoiceId(params.voice, params.caps.defaultVoice ?? DEFAULT_KOKORO_VOICE);
      await synthesizeKokoroToWavFile(cleaned, kokoroWav, { voice, speed });
      await execFileAsync(
        "ffmpeg",
        [
          "-y",
          "-i",
          kokoroWav,
          "-ar",
          "48000",
          "-ac",
          "2",
          "-c:a",
          "pcm_s16le",
          params.outWav,
        ],
        { timeout: 30000 }
      );
      const dur = await probeDurationSec(params.outWav);
      return { durationSec: dur || 2.5, spoken: true, usedVoice: voice };
    } catch (err) {
      console.error("[uat] Kokoro TTS synthesis failed, falling back to system TTS:", err);
      // Downgrade engine for remaining segments in this cloned run so offline first-run never retries N times
      params.caps.ttsEngine = process.platform === "darwin" ? "macos-say" : "espeak";
    }
  }

  // 2. Fallback: macOS say
  if (process.platform === "darwin" && (await commandExists("say"))) {
    const aiffPath = path.join(params.tmpDir, `tts-${stem}.aiff`);
    const args: string[] = [];
    const customMacVoice =
      params.voice && !isKokoroVoiceId(params.voice) ? params.voice.trim() : null;
    const macVoice = customMacVoice || (await detectPreferredMacVoice());
    if (macVoice) {
      args.push("-v", macVoice);
    }
    const rate = Math.max(120, Math.min(240, Math.round(params.speechRateWpm)));
    args.push("-r", String(rate), "-o", aiffPath, "--", cleaned);

    let effectiveVoice: string | null = macVoice ? `macOS ${macVoice}` : "macOS say";
    try {
      await execFileAsync("say", args, { timeout: 60000 });
    } catch {
      effectiveVoice = "macOS say";
      await execFileAsync("say", ["-r", String(rate), "-o", aiffPath, "--", cleaned], {
        timeout: 60000,
      });
    }

    await execFileAsync(
      "ffmpeg",
      ["-y", "-i", aiffPath, "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", params.outWav],
      { timeout: 30000 }
    );
    const dur = await probeDurationSec(params.outWav);
    return { durationSec: dur || 2.5, spoken: true, usedVoice: effectiveVoice };
  }

  // 3. Fallback: Linux espeak-ng / espeak
  if ((await commandExists("espeak-ng")) || (await commandExists("espeak"))) {
    const bin = (await commandExists("espeak-ng")) ? "espeak-ng" : "espeak";
    const rawWav = path.join(params.tmpDir, `tts-${stem}.wav`);
    const rate = Math.max(120, Math.min(220, Math.round(params.speechRateWpm)));
    await execFileAsync(bin, ["-s", String(rate), "-w", rawWav, "--", cleaned], { timeout: 60000 });
    await execFileAsync(
      "ffmpeg",
      ["-y", "-i", rawWav, "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", params.outWav],
      { timeout: 30000 }
    );
    const dur = await probeDurationSec(params.outWav);
    return { durationSec: dur || 2.5, spoken: true, usedVoice: bin };
  }

  const fallbackDur = Math.min(8, Math.max(2.5, cleaned.split(/\s+/).length / 2.6));
  await generateSilenceWav(params.outWav, fallbackDur);
  return { durationSec: fallbackDur, spoken: false, usedVoice: null };
}

function formatVttTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}.${pad(Math.min(999, ms), 3)}`;
}

function escapeVttText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function buildWebVttFromChapters(
  chapters: Array<UatVideoChapter & { speechStartSec?: number; speechDurationSec?: number }>
): string {
  const lines: string[] = ["WEBVTT", ""];
  let cueIdx = 1;
  for (const ch of chapters) {
    const clean = cleanNarrationForSpeech(ch.narration);
    if (!clean) continue;
    const words = clean.split(/\s+/);
    const maxWordsPerCue = 14;
    const chunks: string[] = [];
    for (let i = 0; i < words.length; i += maxWordsPerCue) {
      chunks.push(words.slice(i, i + maxWordsPerCue).join(" "));
    }
    const baseStart = typeof ch.speechStartSec === "number" ? ch.speechStartSec : ch.startSec + 0.12;
    const baseDur =
      typeof ch.speechDurationSec === "number"
        ? Math.max(0.5, ch.speechDurationSec)
        : Math.max(0.5, ch.durationSec - 0.24);
    const totalChars = chunks.reduce((s, c) => s + c.length, 0) || 1;
    let cursor = baseStart;
    const chEnd = Math.min(ch.startSec + ch.durationSec, baseStart + baseDur);
    for (let ci = 0; ci < chunks.length; ci++) {
      const chunk = chunks[ci];
      const remaining = Math.max(0.15, chEnd - cursor);
      const isLast = ci === chunks.length - 1;
      const proportional = (chunk.length / totalChars) * baseDur;
      const share = isLast ? remaining : Math.min(remaining * 0.85, Math.max(0.25, proportional));
      const end = Math.min(chEnd, cursor + share);
      if (end - cursor >= 0.08) {
        lines.push(String(cueIdx++));
        lines.push(`${formatVttTimestamp(cursor)} --> ${formatVttTimestamp(end)}`);
        lines.push(escapeVttText(chunk));
        lines.push("");
      }
      cursor = end;
    }
  }
  return lines.join("\n");
}

function slugifyFileStem(input: string): string {
  const s = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return s || "uat-walkthrough";
}

async function concatAudioWavsWithGaps(
  wavPaths: string[],
  gapSec: number,
  outWav: string,
  tmpDir: string
): Promise<void> {
  if (wavPaths.length === 0) {
    await generateSilenceWav(outWav, 2);
    return;
  }
  if (wavPaths.length === 1) {
    fs.copyFileSync(wavPaths[0], outWav);
    return;
  }
  const gapWav = path.join(tmpDir, "gap.wav");
  await generateSilenceWav(gapWav, gapSec);
  const listEntries: string[] = [];
  for (let i = 0; i < wavPaths.length; i++) {
    listEntries.push(`file '${wavPaths[i].replace(/'/g, "'\\''")}'`);
    if (i < wavPaths.length - 1) {
      listEntries.push(`file '${gapWav.replace(/'/g, "'\\''")}'`);
    }
  }
  const concatList = path.join(tmpDir, "audio-concat.txt");
  fs.writeFileSync(concatList, listEntries.join("\n") + "\n", "utf8");
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      concatList,
      "-ar",
      "48000",
      "-ac",
      "2",
      "-c:a",
      "pcm_s16le",
      outWav,
    ],
    { timeout: 60000 }
  );
}

export async function composeUatVideo(
  input: ComposeUatVideoInput
): Promise<ComposeUatVideoResult> {
  let caps = await getUatVideoCapabilities(false, input.voice);
  if (!caps.ffmpegAvailable || !caps.ffprobeAvailable) {
    // Re-probe once in case ffmpeg was installed while Bldy was running
    caps = await getUatVideoCapabilities(true, input.voice);
  }
  // Clone so per-run TTS fallback downgrades do not mutate shared capability cache
  caps = { ...caps };
  if (!caps.ffmpegAvailable || !caps.ffprobeAvailable) {
    throw new Error(
      "ffmpeg and ffprobe are required locally to compose narrated UAT videos. Install via `brew install ffmpeg`."
    );
  }

  const title = input.title.trim() || "QA UAT Walkthrough";
  const speechRateWpm = input.speechRateWpm ?? 176;
  const resolvedVoice =
    caps.ttsEngine === "kokoro"
      ? resolveKokoroVoiceId(input.voice, caps.defaultVoice ?? DEFAULT_KOKORO_VOICE)
      : input.voice?.trim() || caps.defaultVoice;
  const hasSteps = Array.isArray(input.steps) && input.steps.length > 0;
  const hasVideo = typeof input.videoPath === "string" && input.videoPath.trim().length > 0;

  if (!hasSteps && !hasVideo) {
    throw new Error("Provide either `videoPath` or a non-empty `steps` array of screenshots.");
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bldy-uat-"));
  const finalMp4Tmp = path.join(tmpDir, "uat-final.mp4");
  const posterJpgTmp = path.join(tmpDir, "uat-poster.jpg");
  const chapters: UatVideoChapter[] = [];
  let actualVoiceUsed: string | null = null;

  try {
    if (hasVideo) {
      // Mode A: Live screen / Playwright video recording + synced narration
      const safeVideoPath = resolveAllowedMediaFile(input.project, input.videoPath!);
      const rawVideoDur = await probeDurationSec(safeVideoPath);
      if (rawVideoDur <= 0) {
        throw new Error(`Could not probe valid duration for video: ${safeVideoPath}`);
      }

      const narrationWav = path.join(tmpDir, "narration-full.wav");
      const chapterInputs =
        Array.isArray(input.chapters) && input.chapters.length > 0 ? input.chapters : null;

      if (chapterInputs) {
        const chapterWavs: string[] = [];
        const hasExplicitTimestamps = chapterInputs.some(
          (ch) => typeof ch.startSec === "number" && Number.isFinite(ch.startSec) && ch.startSec >= 0
        );
        const gapSec = 0.5;
        let cursor = 0.35;
        const scheduledStartsMs: number[] = [];

        for (let i = 0; i < chapterInputs.length; i++) {
          const ch = chapterInputs[i];
          const chWav = path.join(tmpDir, `ch-${i}.wav`);
          const speech = await synthesizeSpeechWav({
            text: ch.narration,
            outWav: chWav,
            tmpDir,
            caps,
            voice: resolvedVoice,
            speechRateWpm,
          });
          if (!actualVoiceUsed && speech.usedVoice) {
            actualVoiceUsed = speech.usedVoice;
          }
          const desiredStart =
            hasExplicitTimestamps && typeof ch.startSec === "number" && Number.isFinite(ch.startSec)
              ? Math.max(cursor, ch.startSec)
              : cursor;
          chapterWavs.push(chWav);
          scheduledStartsMs.push(Math.round(desiredStart * 1000));
          chapters.push({
            title: ch.title.trim() || `Step ${i + 1}`,
            startSec: Number(desiredStart.toFixed(2)),
            durationSec: Number(speech.durationSec.toFixed(2)),
            narration: cleanNarrationForSpeech(ch.narration),
          });
          cursor = desiredStart + speech.durationSec + (hasExplicitTimestamps ? 0.2 : gapSec);
        }

        if (hasExplicitTimestamps && chapterWavs.length > 0) {
          if (chapterWavs.length === 1) {
            const dMs = scheduledStartsMs[0];
            await execFileAsync(
              "ffmpeg",
              [
                "-y",
                "-i",
                chapterWavs[0],
                "-af",
                dMs > 0 ? `adelay=${dMs}|${dMs}` : "anull",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-c:a",
                "pcm_s16le",
                narrationWav,
              ],
              { timeout: 30000 }
            );
          } else {
            const ffArgs: string[] = ["-y"];
            for (const w of chapterWavs) {
              ffArgs.push("-i", w);
            }
            const filters = scheduledStartsMs.map((ms, idx) =>
              ms > 0 ? `[${idx}:a]adelay=${ms}|${ms}[a${idx}]` : `[${idx}:a]anull[a${idx}]`
            );
            const mixInputs = scheduledStartsMs.map((_, idx) => `[a${idx}]`).join("");
            filters.push(
              `${mixInputs}amix=inputs=${scheduledStartsMs.length}:duration=longest:normalize=0[aout]`
            );
            ffArgs.push(
              "-filter_complex",
              filters.join(";"),
              "-map",
              "[aout]",
              "-ar",
              "48000",
              "-ac",
              "2",
              "-c:a",
              "pcm_s16le",
              narrationWav
            );
            await execFileAsync("ffmpeg", ffArgs, { timeout: 60000 });
          }
        } else {
          const mergedChaptersWav = path.join(tmpDir, "chapters-merged.wav");
          await concatAudioWavsWithGaps(chapterWavs, gapSec, mergedChaptersWav, tmpDir);
          await execFileAsync(
            "ffmpeg",
            [
              "-y",
              "-i",
              mergedChaptersWav,
              "-af",
              "adelay=350|350",
              "-ar",
              "48000",
              "-ac",
              "2",
              "-c:a",
              "pcm_s16le",
              narrationWav,
            ],
            { timeout: 30000 }
          );
        }
      } else {
        const singleNarration = cleanNarrationForSpeech(input.narration ?? "");
        const speechWav = path.join(tmpDir, "speech-single.wav");
        const speech = await synthesizeSpeechWav({
          text: singleNarration,
          outWav: speechWav,
          tmpDir,
          caps,
          voice: resolvedVoice,
          speechRateWpm,
        });
        if (!actualVoiceUsed && speech.usedVoice) {
          actualVoiceUsed = speech.usedVoice;
        }
        await execFileAsync(
          "ffmpeg",
          [
            "-y",
            "-i",
            speechWav,
            "-af",
            "adelay=350|350",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-c:a",
            "pcm_s16le",
            narrationWav,
          ],
          { timeout: 30000 }
        );
        if (singleNarration) {
          chapters.push({
            title,
            startSec: 0.35,
            durationSec: Number(speech.durationSec.toFixed(2)),
            narration: singleNarration,
          });
        }
      }

      const audioDur = await probeDurationSec(narrationWav);
      const targetDur = Math.max(rawVideoDur, audioDur + 0.6);
      const extraHold = Math.max(0, targetDur - rawVideoDur);

      const vfParts = [
        "scale=1280:720:force_original_aspect_ratio=decrease",
        "pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=#0D0F14",
        "setsar=1",
        "fps=30",
      ];
      if (extraHold > 0.08) {
        vfParts.push(`tpad=stop_mode=clone:stop_duration=${extraHold.toFixed(3)}`);
      }
      vfParts.push("format=yuv420p");

      await execFileAsync(
        "ffmpeg",
        [
          "-y",
          "-i",
          safeVideoPath,
          "-i",
          narrationWav,
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-vf",
          vfParts.join(","),
          "-af",
          "apad",
          "-t",
          targetDur.toFixed(3),
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "22",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-b:a",
          "160k",
          "-ar",
          "48000",
          "-ac",
          "2",
          "-movflags",
          "+faststart",
          finalMp4Tmp,
        ],
        { timeout: 180000 }
      );
    } else {
      // Mode B: Step-by-step screenshot storyboard + dedicated per-step narration
      const steps = input.steps!.slice(0, 20);
      const segmentPaths: string[] = [];
      let timelineCursor = 0;

      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const safeImg = resolveAllowedMediaFile(input.project, step.imagePath);
        const stepTitle = step.title?.trim() || `Step ${i + 1}`;
        const stepNarration = cleanNarrationForSpeech(step.narration ?? "");
        const stepWav = path.join(tmpDir, `step-${i}.wav`);
        const speech = await synthesizeSpeechWav({
          text: stepNarration,
          outWav: stepWav,
          tmpDir,
          caps,
          voice: resolvedVoice,
          speechRateWpm,
        });
        if (!actualVoiceUsed && speech.usedVoice) {
          actualVoiceUsed = speech.usedVoice;
        }

        const leadPadSec = 0.4;
        const tailPadSec = Math.max(0.4, Math.min(4, step.holdExtraSec ?? 0.65));
        const segDur = Math.max(2.6, leadPadSec + speech.durationSec + tailPadSec);
        const segMp4 = path.join(tmpDir, `seg-${i}.mp4`);

        await execFileAsync(
          "ffmpeg",
          [
            "-y",
            "-loop",
            "1",
            "-framerate",
            "30",
            "-i",
            safeImg,
            "-i",
            stepWav,
            "-vf",
            "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=#0D0F14,setsar=1,format=yuv420p",
            "-af",
            `adelay=${Math.round(leadPadSec * 1000)}|${Math.round(leadPadSec * 1000)},apad`,
            "-t",
            segDur.toFixed(3),
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "22",
            "-pix_fmt",
            "yuv420p",
            "-r",
            "30",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-ar",
            "48000",
            "-ac",
            "2",
            segMp4,
          ],
          { timeout: 120000 }
        );

        segmentPaths.push(segMp4);
        chapters.push({
          title: stepTitle,
          startSec: Number(timelineCursor.toFixed(2)),
          durationSec: Number(segDur.toFixed(2)),
          narration: stepNarration,
          speechStartSec: Number((timelineCursor + leadPadSec).toFixed(2)),
          speechDurationSec: Number(Math.max(0.5, speech.durationSec).toFixed(2)),
        } as UatVideoChapter);
        timelineCursor += segDur;
      }

      if (segmentPaths.length === 1) {
        await execFileAsync(
          "ffmpeg",
          ["-y", "-i", segmentPaths[0], "-c", "copy", "-movflags", "+faststart", finalMp4Tmp],
          { timeout: 60000 }
        );
      } else {
        const concatList = path.join(tmpDir, "video-concat.txt");
        fs.writeFileSync(
          concatList,
          segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n") + "\n",
          "utf8"
        );
        await execFileAsync(
          "ffmpeg",
          [
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            concatList,
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            finalMp4Tmp,
          ],
          { timeout: 90000 }
        );
      }
    }

    const finalDurationSec = Number((await probeDurationSec(finalMp4Tmp)).toFixed(2));
    const stem = slugifyFileStem(title);
    const outFileName = `uat-${stem}.mp4`;

    // Extract poster frame cleanly
    let posterUrl: string | null = null;
    try {
      const seekSec = Math.min(1.0, Math.max(0.1, finalDurationSec * 0.2));
      await execFileAsync(
        "ffmpeg",
        [
          "-y",
          "-ss",
          seekSec.toFixed(2),
          "-i",
          finalMp4Tmp,
          "-vframes",
          "1",
          "-q:v",
          "3",
          posterJpgTmp,
        ],
        { timeout: 20000 }
      );
      if (fs.existsSync(posterJpgTmp) && fs.statSync(posterJpgTmp).size > 0) {
        const savedPoster = saveUploadedAttachment(
          fs.readFileSync(posterJpgTmp),
          `uat-${stem}-poster.jpg`,
          "image/jpeg"
        );
        posterUrl = savedPoster.url;
      }
    } catch {
      posterUrl = null;
    }

    // Generate WebVTT captions track when narration is present
    let captionsUrl: string | null = null;
    const fullNarration = chapters
      .map((c) => c.narration)
      .filter(Boolean)
      .join(" ")
      .trim();
    if (fullNarration) {
      const vttContent = buildWebVttFromChapters(chapters);
      const savedVtt = saveUploadedAttachment(
        Buffer.from(vttContent, "utf8"),
        `uat-${stem}.vtt`,
        "text/vtt"
      );
      captionsUrl = savedVtt.url;
    }

    // Register once as a durable Bldy attachment outside git (no duplicate disk copies)
    const finalBuf = fs.readFileSync(finalMp4Tmp);
    const savedVideo = saveUploadedAttachment(finalBuf, outFileName, "video/mp4");
    const storedMeta = readStoredAttachment(savedVideo.id);
    const localPath = storedMeta?.filePath ?? path.join(getProjectUatDir(input.project.id), outFileName);
    const reportedVoice = actualVoiceUsed;

    const attachment: MessageAttachment = {
      ...savedVideo,
      kind: "video",
      uat: {
        title,
        summary: input.summary?.trim() || undefined,
        durationSec: finalDurationSec,
        posterUrl,
        captionsUrl,
        narration: fullNarration || undefined,
        voice: reportedVoice ?? undefined,
        recordedBy: input.recordedBy?.trim() || "testing-qa",
        chapters: chapters.length > 0 ? chapters : undefined,
      },
    };

    return {
      attachment,
      localPath,
      durationSec: finalDurationSec,
      posterUrl,
      captionsUrl,
      chapters,
      narration: fullNarration,
      voice: reportedVoice,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
