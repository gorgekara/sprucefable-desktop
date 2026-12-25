import type { Message } from "../../shared/types";

const openIssue =
  /\b(?:still (?:needs?|pending|open|broken|missing|failing)|needs? (?:a |an |to |your )|unverified|untested|unresolved|outstanding (?:task|issue|item|work)|not (?:yet )?(?:tested|verified|run|working|done|checked|complete)|(?:couldn['’]t|haven['’]t|hasn['’]t|didn['’]t|unable to|cannot|could not) (?:run|check|test|verif(?:y|ied)|open|access|finish|complete|confirm)(?:ed)?|blocked (?:by|on)|remains? (?:open|untested)|(?:awaiting|waiting for|pending) (?:your |manual )?(?:review|approval|input|confirmation|decision)|next steps?|(?:is|are|remains?) broken|fail(?:ed|ing|s))\b/i;
const negated =
  /\b(?:no longer (?:blocked|broken|failing)|no (?:further |more )?(?:next steps?|remaining|outstanding|unverified|untested|unresolved)|nothing (?:left|pending|outstanding)|not blocked|(?:zero|0|no) failed|never failed|failed (?:to fail|checks? (?:were |are )?(?:resolved|fixed)))\b/i;
const resolved =
  /\b(?:(?:i |we )?(?:fixed|resolved|unblocked) (?:it|this|that)|(?:rerun|re-run|retry|retest|second attempt|all checks) (?:has |now )?(?:passed|succeeded|worked)|(?:now|finally) (?:works|passes|succeeds)|(?:issue|problem|failure|bug) (?:was |is |has been )?(?:fixed|resolved)|no further action)\b/i;

function followUp(sentences: string[]) {
  let question: string | undefined;
  for (const sentence of sentences) {
    const text = sentence.replace(/\x60[^\x60]*\x60|“[^”]*”|‘[^’]*’|"[^"]*"/g, "");
    if (text.trim().endsWith("?")) {
      question = sentence;
      continue;
    }
    if (
      resolved.test(text) &&
      question &&
      !question.endsWith("?") &&
      !/\b(?:approval|confirmation|decision|input|review)\b/i.test(question)
    )
      question = undefined;
    const current = text.split(/\b(?:but|however|although)\b/i).at(-1) ?? text;
    if (openIssue.test(current) && !negated.test(current) && !resolved.test(current)) question = sentence;
  }
  return question;
}

export function threadEvidence(messages: Message[]) {
  // Only quote the most recent reply. A later successful rerun supersedes
  // an earlier failed invocation of the same command.
  const source = messages.findLast((m) => m.role === "assistant" || m.role === "user");
  if (!source || source.role !== "assistant" || source.status === "streaming") return null;
  const prose = source.content.replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)/g, "");
  const sentences = prose
    .split(/\n+|(?<=[.!?])\s+/)
    .map((s) => s.replace(/^[\s>*#-]+/, "").trim())
    .filter(Boolean);
  const question = followUp(sentences);
  const seen = new Set<string>();
  const failed = source.toolCalls?.findLast((call) => {
    if (seen.has(call.title)) return false;
    seen.add(call.title);
    return call.status === "failed" || (call.exitCode != null && call.exitCode !== 0);
  });
  const failure = failed
    ? [failed.title, failed.exitCode != null && "exit " + failed.exitCode].filter(Boolean).join(" · ")
    : source.status === "error"
      ? source.errorMessage
      : null;
  const claim = question || failure || sentences[0];
  if (!claim) return null;
  return { id: source.id, claim, question, failure };
}
