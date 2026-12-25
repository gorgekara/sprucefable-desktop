import { useLayoutEffect, useRef, useState } from "react";
import type { Message } from "@shared/types";
import { playTalkReply } from "./talkPlayback";
import { api } from "./api";
import { loadVoiceInputPrefs, resolvePreferredMicDeviceId } from "./voicePrefs";
import { LocalVoiceRecorder } from "./voiceRecorder";
import { boostQuietSpeech, pauseDetector, spokenReply, TALK_MIN_RMS } from "./talk";

type Phase = "Starting microphone" | "Listening" | "Transcribing" | "Waiting for reply" | "Speaking";
type Options = {
  scope: string;
  busy: boolean;
  blocked: boolean;
  language?: string;
  messages: Message[];
  send: (text: string, created: (scope: string) => void, accepted: (id?: string) => void) => Promise<boolean>;
  error: (message: string | null) => void;
};

export function useTalk(options: Options) {
  const latest = useRef(options);
  const active = useRef<AbortController | null>(null);
  const scope = useRef("");
  const nextScope = useRef("");
  const [phase, setPhase] = useState<Phase | null>(null);
  const [reply, setReply] = useState<string>();
  const finishTurn = useRef<(() => void) | null>(null);
  const wave = useRef<HTMLDivElement>(null);
  const [transcript, setTranscript] = useState("");
  const [micHint, setMicHint] = useState("");
  const skip = useRef<() => void>(() => {});

  function end(reason?: string) {
    active.current?.abort();
    active.current = null;
    setPhase(null);
    setReply(undefined);
    if (reason) latest.current.error(reason);
  }

  useLayoutEffect(() => {
    latest.current = options;
    if (!active.current) return;
    if (options.scope === nextScope.current) scope.current = options.scope;
    if (scope.current !== options.scope || options.blocked ||
        (options.busy && phase !== "Waiting for reply")) end();
  });
  useLayoutEffect(() => {
    const leave = () => { if (active.current) end(); };
    window.addEventListener("blur", leave);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", leave);
    return () => {
      window.removeEventListener("blur", leave);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", leave);
      active.current?.abort();
      active.current = null;
    };
  }, []);

  async function listen(signal: AbortSignal) {
    if (signal.aborted) return;
    setPhase("Starting microphone");
    setMicHint("");
    setTranscript("");
    const preview = new AbortController();
    const recorder = new LocalVoiceRecorder();
    const cancel = () => { preview.abort(); recorder.cancel(); };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const prefs = loadVoiceInputPrefs();
      const deviceId = await resolvePreferredMicDeviceId(prefs);
      if (signal.aborted) return;
      const paused = pauseDetector();
      let finish!: () => void;
      const silence = new Promise<void>(resolve => { finish = resolve; });
      let received = false;
      let hasSignal = false;
      let previewBusy = false;
      let nextPreview = 680;
      const heights = new Float32Array(48);
      async function previewSpeech() {
        previewBusy = true;
        try {
          const pcm = await recorder.getSnapshotPcm16k(12);
          if (preview.signal.aborted || pcm.length < 8000) return;
          const result = await api.transcribePcm16k(boostQuietSpeech(pcm), preview.signal, { partial: true });
          if (!preview.signal.aborted && result.text.trim()) setTranscript(result.text.trim());
        } catch {
          // Previews are optional. Always use a fresh final transcription for sending.
        } finally {
          previewBusy = false;
        }
      }
      await recorder.start(undefined, {
        ...prefs, deviceId,
        onAudioLevel(rms, elapsedMs) {
          if (signal.aborted) return;
          received = true;
          if (wave.current) {
            heights.copyWithin(1, 0);
            heights[0] = Math.min(1, Math.log1p(rms * 1000) / Math.log1p(60));
            const bars = wave.current.children;
            for (let i = 0; i < bars.length; i++) {
              const level = heights[bars.length - 1 - i];
              (bars[i] as HTMLElement).style.transform = `scaleY(${Math.max(0.09, level)})`;
            }
          }
          if (!hasSignal && rms >= TALK_MIN_RMS) {
            hasSignal = true;
            setMicHint("");
          }
          if (paused(rms, elapsedMs)) return finish();
          if (rms >= TALK_MIN_RMS && elapsedMs >= nextPreview && !previewBusy) {
            nextPreview = elapsedMs + 950;
            void previewSpeech();
          }
        },
        onDeviceEnded: () => {
          if (!signal.aborted) end("Microphone disconnected.");
        },
      });
      if (signal.aborted) return;
      setPhase("Listening");
      finishTurn.current = finish;
      const check = window.setTimeout(() => {
        if (!received) end("No microphone audio received. Check your input device in Settings and retry.");
        else if (!hasSignal) setMicHint("No sound yet · Check your microphone in Settings");
      }, 4000);
      const timeout = window.setTimeout(() => end("Talk ended after a minute without a clear pause."), 60000);
      signal.addEventListener("abort", finish, { once: true });
      await silence;
      preview.abort();
      clearTimeout(check);
      clearTimeout(timeout);
      if (finishTurn.current === finish) finishTurn.current = null;
      signal.removeEventListener("abort", finish);
      if (signal.aborted) return;
      setPhase("Transcribing");
      const pcm = boostQuietSpeech(await recorder.stopAndGetPcm16k());
      if (signal.aborted) return;
      // Decode the complete recording on the fast local pipeline when available.
      // Never submit the rolling preview, which can omit the start of a turn.
      let text = "";
      if (pcm.length <= 28 * 16000) {
        try {
          text = (await api.transcribePcm16k(pcm, signal, { partial: true })).text.trim();
        } catch {
          // A missing or unavailable preview model falls back to regular dictation.
        }
      }
      if (signal.aborted) return;
      if (!text) text = (await api.transcribePcm16k(pcm, signal)).text.trim();
      if (signal.aborted) return;
      if (!text) return end("I couldn’t hear that clearly. Start Talk to try again.");
      if (/^(?:stop talking|end (?:voice )?chat|end conversation)[.!?]*$/i.test(text)) return end();
      if (latest.current.busy || latest.current.blocked || document.hidden) return end();
      setPhase("Waiting for reply");
      const sent = await latest.current.send(text, key => {
        if (!signal.aborted) nextScope.current = key;
      }, id => {
        if (signal.aborted) return;
        if (id) setReply(id);
        else end();
      });
      if (!sent && !signal.aborted) end();
    } catch (error) {
      if (!signal.aborted) end(error instanceof Error ? error.message : String(error));
    } finally {
      signal.removeEventListener("abort", cancel);
      cancel();
    }
  }

  const message = reply ? options.messages.find(m => m.id === reply && m.role === "assistant") : undefined;
  useLayoutEffect(() => {
    const signal = active.current?.signal;
    if (!signal || phase !== "Waiting for reply" || !message || message.status === "streaming" || options.busy) return;
    if (message.status !== "done") return end();
    setReply(undefined);
    setPhase("Speaking");
    const language = options.language && options.language !== "auto" ? options.language : navigator.language;
    const playback = new AbortController();
    const cancel = () => playback.abort();
    const resume = () => {
      if (signal.aborted || skip.current !== resume) return;
      skip.current = () => {};
      setPhase("Starting microphone");
      signal.removeEventListener("abort", cancel);
      cancel();
      window.setTimeout(() => void listen(signal), 160);
    };
    signal.addEventListener("abort", cancel, { once: true });
    skip.current = resume;
    void playTalkReply(spokenReply(message.content), language, playback.signal).then(resume, error => {
      if (!playback.signal.aborted) end(error instanceof Error ? error.message : "Couldn’t play the reply.");
    });
  }, [phase, message, options.busy]);

  function open() {
    if (active.current || options.busy || options.blocked) return;
    options.error(null);
    window.speechSynthesis?.getVoices();
    active.current = new AbortController();
    scope.current = options.scope;
    nextScope.current = "";
    void listen(active.current.signal);
  }

  return { phase, open, end, active, wave, micHint, transcript,
    sendNow: () => finishTurn.current?.(), skip: () => skip.current() };
}
