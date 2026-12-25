import { api } from "./api";

// The local Kokoro endpoint accepts at most 260 UTF-16 code units per request.
export function speechChunks(text: string) {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > 260) {
    const prefix = rest.slice(0, 260);
    const sentence = Math.max(prefix.lastIndexOf(". "), prefix.lastIndexOf("? "), prefix.lastIndexOf("! "));
    const space = prefix.lastIndexOf(" ");
    const cut = sentence >= 0 ? sentence + 1 : space > 0 ? space : 260;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function playClip(blob: Blob, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const audio = new Audio();
    const url = URL.createObjectURL(blob);
    const stop = () => {
      signal.removeEventListener("abort", stop);
      audio.onended = audio.onerror = null;
      audio.pause();
      audio.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve();
    };
    const fail = () => {
      reject(new Error("Couldn’t play Kokoro audio."));
      stop();
    };
    signal.addEventListener("abort", stop, { once: true });
    audio.onended = stop;
    audio.onerror = fail;
    audio.src = url;
    audio.play().catch(fail);
  });
}

function speakOnDevice(text: string, language: string, signal: AbortSignal) {
  const synth = window.speechSynthesis;
  const local = synth?.getVoices().find(v => v.localService && v.lang.split("-")[0] === language.split("-")[0]);
  if (!local) throw new Error("Reply saved in chat. Install a local voice for this language to hear replies.");
  return new Promise<void>((resolve, reject) => {
    const speech = new SpeechSynthesisUtterance(text);
    speech.lang = language;
    speech.voice = local;
    const stop = () => {
      signal.removeEventListener("abort", stop);
      speech.onend = speech.onerror = null;
      if (signal.aborted) synth.cancel();
      resolve();
    };
    signal.addEventListener("abort", stop, { once: true });
    speech.onend = stop;
    speech.onerror = () => {
      reject(new Error("Couldn’t play the reply. Check your system speech settings."));
      stop();
    };
    synth.speak(speech);
  });
}

export async function playTalkReply(text: string, language: string, signal: AbortSignal) {
  if (signal.aborted) return;
  if (!/^en(?:-|$)/i.test(language) || typeof Audio === "undefined") {
    return speakOnDevice(text, language, signal);
  }
  const chunks = speechChunks(text);
  // Use the saved Kokoro voice. Prepare one segment ahead while the current one plays.
  const render = (chunk: string) => api.previewUatVoice(undefined, signal, chunk).catch(() => null);
  let pending = render(chunks[0]);
  for (let i = 0; i < chunks.length; i++) {
    const blob = await pending;
    if (signal.aborted) return;
    if (blob) {
      if (i + 1 < chunks.length) pending = render(chunks[i + 1]);
      try {
        await playClip(blob, signal);
        if (signal.aborted) return;
        continue;
      } catch {
        if (signal.aborted) return;
      }
    }
    return speakOnDevice(chunks.slice(i).join(" "), language, signal);
  }
}
