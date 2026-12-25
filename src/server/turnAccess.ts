import { childMode } from "./childPermissions.js";
import type { Thread } from "../shared/types.js";

// Inference can only narrow access. Dispatch must also enforce the provider's
// plan mode. Keep ambiguous requests, follow-ups and mixed work on the write path.
const actions = /\b(?:then|also|go ahead|continue|proceed|implement|apply|commit|deploy|publish|send|schedule|install|start|restart|execute|run|create|write|edit|modify|delete|remove|rename|refactor|replace|update|upgrade|add|rebuild|change|fix|patch|push|revert|save|move|make|enable|disable|open|launch|ship|merge|build it|and build)\b/;
const question = /^(?:why|what(?:'s)?|where(?:'s)?|when|which|who|how (?:do|does|did|can|could|would|is|are|many|much|long|to)|is|are|was|were|do (?:you|we|i)|does|did|any (?:updates?|progress)|status|still (?:going|there|working|stuck))\b/;
const explanation = /^(?:(?:can|could|would) you (?:please )?)?(?:explain|describe|summari[sz]e|tell me (?:about|why|how|what))\b/;

export function readOnlyTurn(
  thread: Pick<Thread, "mode" | "expertsOnly">,
  prompt: string,
): boolean {
  if (childMode(thread) === "plan") return true;
  const text = prompt.trim().toLowerCase().replace(/’/g, "'").replace(/^please\s+/, "");
  if (!text || text.length > 600 || /[\r\n;`]|[.!?]\s*\S/.test(text) || actions.test(text)) return false;
  return question.test(text) || explanation.test(text);
}
