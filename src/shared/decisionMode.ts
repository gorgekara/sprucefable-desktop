export type DecisionMode = "ask" | "defaults" | null;

// Only direct instructions change the thread preference. Ignore examples, code and quoted copy.
function instructions(text: string) {
  return text
    .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)|\x60[^\x60\n]*\x60|^>.*$/gm, " ")
    .replace(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|(?:^|\s)'[^'\n]*'(?=\s|[.,!?]|$)/g, " ")
    .replace(/’/g, "'")
    .toLowerCase()
    .split(
      /[.!?;\n]+|,\s*(?=(?:but|instead|actually|now|please|ask|let|don't)\b)|\b(?:but|instead|actually|on second thought)\b/,
    );
}

const ask =
  /\b(?:ask(?:\s+(?:me|us|a|some|a few|clarifying|any|more|first|before|which|whether|for|what|questions?)\b)|(?:give|offer|show|present|list)\b.{0,38}\b(?:options|alternatives|choices)|(?:let|have) (?:me|us) (?:choose|decide|pick|review)|i (?:want|need) to (?:decide|choose|approve)|(?:check|confirm|consult) with (?:me|us)|(?:pause|wait|stop|hold off)\b.{0,44}\b(?:decision|approval|confirmation|permission|before|until)|(?:get|require|request|seek|need) (?:my |our )?(?:approval|permission|confirmation)|confirm before|don't proceed|do not proceed)\b/;
const defaults =
  /\b(?:(?:don't|dont|do not|never) ask(?: (?:me|us|any|more|clarifying))* questions?|no(?: more| clarifying)? questions?|skip (?:the |all )?questions?|(?:without|stop) asking(?: questions?)?|(?:go with|use) (?:(?:your|the) )?(?:recommendations?|recommended (?:option|choice|defaults?)|defaults?)|pick (?:the )?best option|decide for me|make all (?:the )?decisions|just (?:build|do|ship|implement|create|make) it|(?:in |^|please )(?:one|1)[ -]?shot(?: it)?(?: mode)?(?=$|,|\s+(?:and|this|it)))\b/;
const negate =
  /\b(?:don'?t|do not|never|stop|avoid|no longer|rather than|not)\s+(?:(?:just|want (?:you )?to)\s+)?(?:decide|skip|assume|proceed|use (?:the |your )?(?:default|recommend)|pick|make (?:all |the )?decisions|go with|one[ -]?shot|(?:build|do|ship|implement|create|make) it)/;

export function decisionInstruction(text: string): DecisionMode {
  let mode: DecisionMode = null;
  for (const part of instructions(text)) {
    const clause = part.trim().replace(/\s+/g, " ");
    if (
      !clause ||
      /^(?:explain|what (?:does|is)|how (?:do|does)|define|describe|translate|quote)\b/.test(clause)
    )
      continue;
    if (
      negate.test(clause) ||
      /\b(?:wait for me|ask for (?:my )?(?:consent|permission)|check with me first|pause here|ask me first|ask me before)\b/.test(
        clause,
      )
    )
      mode = "ask";
    else if (defaults.test(clause)) mode = "defaults";
    else if (
      ask.test(clause) &&
      !/\b(?:don't|do not|never) (?:ask|give|show|offer|let|check)\b/.test(clause)
    )
      mode = "ask";
  }
  return mode;
}

export function decisionMode(prompt: string, history: string[] = []): DecisionMode {
  const current = decisionInstruction(prompt);
  if (current) return current;
  // The server stores the current message before invoking the provider.
  const previous = history.at(-1) === prompt ? history.slice(0, -1) : history;
  for (const text of previous.slice(-5).reverse()) {
    const mode = decisionInstruction(text);
    if (mode) return mode;
  }
  return null;
}

// Keep changes visible and editable. A preference is only applied when the user submits it.
export function changeDecision(text: string, mode: Exclude<DecisionMode, null>) {
  const instruction = mode === "ask" ? "Ask me before proceeding." : "Use the recommended defaults.";
  const body = text.replace(/(?:^|\n\n)(?:Ask me before proceeding|Use the recommended defaults)\.$/, "");
  return body ? body + "\n\n" + instruction : instruction;
}
