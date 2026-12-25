export interface LoopRequest {
  goal: string;
  durationMs: number;
  intervalMs: number;
}

const minute = 60_000;
const maxDuration = 24 * 60 * minute;
const usage = "Use /loop 2h improve desktop stability or /loop every 10m for 2h run tests. Use whole minutes or hours, up to 24 hours.";

function readTime(input: string) {
  const match = /^(\d{1,4})[ \t]*(hours?|hrs?|h|minutes?|mins?|m)(?=$|[\s,:])/i.exec(input);
  if (!match) return null;
  const ms = Number(match[1]) * minute * (/^h/i.test(match[2]) ? 60 : 1);
  if (ms === 0 || ms > maxDuration) return null;
  return { ms, rest: input.slice(match[0].length).trimStart() };
}

export function isIndentedCode(prompt: string) {
  return /^(?:[ \t]*\r?\n)*(?: {4}| {0,3}\t)/.test(prompt);
}

/** Only a leading directive opts into repeated work. Ordinary chat stays untouched. */
export function parseLoopRequest(prompt: string): LoopRequest | null {
  if (isIndentedCode(prompt)) return null; // Markdown code block
  const text = prompt.trim();
  const command = /^\/loop(?:\s+|$)/i.exec(text);
  const natural = /^(?:enter a self[ -]improvement )?loop for +/i.exec(text);
  const prefix = command ?? natural;
  if (!prefix) return null;

  let rest = text.slice(prefix[0].length);
  let intervalMs = 5 * minute;
  const explicitCadence = command && /^every\b/i.test(rest);
  if (explicitCadence) {
    const cadence = readTime(rest.replace(/^every\s+/i, ""));
    if (!cadence || !/^for\s+/i.test(cadence.rest)) throw new Error(usage);
    intervalMs = cadence.ms;
    rest = cadence.rest.replace(/^for\s+/i, "");
  }
  const duration = readTime(rest);
  const goal = duration?.rest.replace(/^[,:]\s*/, "") ?? "";
  if (!duration || !goal) {
    if (command) throw new Error(usage);
    return null;
  }
  if (natural) {
    // A question or a description of the syntax is not authorization to repeat it.
    if (/[?\r\n`]/.test(text)) return null;
    if (!/^(?:i want |(?:please )?(?:improve|stabilize|optimise|optimize|fix|review|run|test|check|monitor|verify|make|audit|refactor|keep|work|build|update|clean|find|debug|watch|inspect|continue)\s+)/i.test(goal)) return null;
  }
  if (explicitCadence && intervalMs > duration.ms) {
    throw new Error("The /loop interval cannot exceed its duration.");
  }
  return { goal, durationMs: duration.ms, intervalMs };
}
