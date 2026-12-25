// Whisper filters very low levels before normalizing. Lift quiet clips first,
// leaving normal speech and the operating system's input settings alone.
const MAX_TALK_GAIN = 8;
export const TALK_MIN_RMS = 0.0025 / MAX_TALK_GAIN;

export function boostQuietSpeech(pcm: Float32Array): Float32Array {
  let peak = 0;
  for (const sample of pcm) {
    peak = Math.max(peak, Math.abs(sample));
    if (peak >= 0.15) return pcm;
  }
  if (!peak) return pcm;
  const gain = Math.min(MAX_TALK_GAIN, 0.15 / peak);
  return pcm.map(sample => sample * gain);
}

// Use captured audio time, independent of animation frames or main-thread stalls.
// Keep a short history so speech that starts immediately can be recognized
// once quieter samples arrive. Freeze the floor during a sentence.
export function pauseDetector() {
  const recent: { rms: number; time: number; duration: number }[] = [];
  let previous = 0;
  let threshold = 0;
  let lastSound = -Infinity;
  return (rms: number, now: number) => {
    const duration = Math.min(140, now - previous);
    previous = now;
    if (!threshold) {
      // Some devices emit digital silence while the microphone warms up.
      if (!recent.length && rms === 0) return false;
      recent.push({ rms, time: now, duration });
      while (recent[0].time < now - 1800) recent.shift();
      const levels = recent.map(frame => frame.rms).sort((a, b) => a - b);
      const floor = levels[Math.floor(levels.length * 0.15)];
      const cutoff = Math.max(TALK_MIN_RMS, floor * 1.9);
      let voiced = 0;
      let last = -Infinity;
      for (const frame of recent) {
        if (frame.rms < cutoff) continue;
        if (frame.time - last > 350) voiced = 0;
        last = frame.time;
        voiced += frame.duration;
        if (voiced >= 180) {
          threshold = cutoff;
          lastSound = last;
        }
      }
    }
    if (threshold && rms >= threshold) lastSound = now;
    return threshold > 0 && now - lastSound >= 800;
  };
}

export function spokenReply(markdown: string) {
  const prose = markdown
    .replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s*(?:#{1,6}|[-+>])\s+/gm, "")
    .replace(/[\x60*]/g, "").replace(/\s+/g, " ").trim();
  if (!prose) return "You can see the reply in the chat.";
  if (prose.length <= 800) return prose;
  const first = prose.slice(0, 800);
  const end = first.lastIndexOf(". ");
  return first.slice(0, end > 300 ? end + 1 : first.lastIndexOf(" ") > 0 ? first.lastIndexOf(" ") : 800)
    + " … The rest is in the chat.";
}
