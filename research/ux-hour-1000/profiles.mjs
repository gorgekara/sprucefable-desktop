import assert from "node:assert/strict";

export const jobs = [
  "setup",
  "restore",
  "switch",
  "draft",
  "attachment",
  "retry",
  "rejection",
  "history",
  "find",
  "followup",
];
const roles = [
  "Frontend",
  "Backend",
  "Full stack",
  "Mobile",
  "Embedded",
  "Game",
  "Data engineering",
  "Machine learning",
  "Infrastructure",
  "Test automation",
  "Desktop",
  "Developer tools",
  "Database",
  "Platform",
  "Design",
  "Product",
  "Technical writing",
  "Operations",
  "Education",
  "Business owner",
];
const experience = ["Newcomer", "Beginner", "Practitioner", "Advanced", "Expert"];
// Two each of product terms, related keywords, everyday phrasing, goal statements and misspellings.
// A further full-label lookup is scored separately. The label category can include exact wording.
export const probes = [
  [
    "Add New Project",
    "add new project|new project|repository|local directory|open my folder|bring in code|work on a different repo|connect an existing app|ad project|proejct",
  ],
  [
    "New thread",
    "new thread|thread new|fresh chat|new conversation|start over|another chat|ask about something else|start a blank conversation|new thred|new caht",
  ],
  [
    "Quick Rewind & Git Checkpoints",
    "quick rewind|git checkpoints|rollback|revert|go back|undo last edit|discard what the agent changed|return to a safe point|rewimd|checkpionts",
  ],
  [
    "Show Thread Usage & Cost",
    "show thread usage|usage cost|tokens|price|money spent|chat bill|what did I spend here|how many tokens did I use|usgae|cosst",
  ],
  [
    "Export Thread as Markdown",
    "export thread as markdown|thread markdown|download|save transcript|save chat|share conversation|send this chat to a colleague|keep a copy of this discussion|expotr|markdwon",
  ],
  [
    "New Isolated Worktree Thread",
    "isolated worktree|worktree thread|isolate|git branch|safe copy|separate branch|test without touching main|work in parallel on this repo|worktre|isolted",
  ],
  [
    "View or Edit Project Handoff (.bldy/HANDOFF.md)",
    "project handoff|handoff.md|session summary|resume|catch me up|pick up work|what was I doing yesterday|continue where I stopped|handof|hndoff",
  ],
  [
    "Search Archive",
    "search archive|archived|unarchive|history|old conversations|hidden chats|find a closed thread|bring back an archived chat|arhcive|archve",
  ],
  [
    "Switch Model & Reasoning Effort",
    "switch model|reasoning effort|model|thinking|change AI|think harder|use a faster model|make the assistant reason more|modle|reasoinng",
  ],
  [
    "Find in Current Thread",
    "find in current thread|find in|search messages|ctrl f|search this chat|look up text|find something I wrote earlier|where was that error mentioned|serach messages|fnid",
  ],
  [
    "New Scheduled Automation",
    "scheduled automation|new scheduled|schedule job|recurring|run daily|make a reminder|do this at nine every day|check every Friday morning|schedul|automaiton",
  ],
  [
    "Toggle Local Terminal",
    "local terminal|toggle local|shell|console|open terminal|command line|run a shell command|let me type git status|termial|termainl",
  ],
  [
    "Keyboard Shortcuts",
    "keyboard shortcuts|shortcuts|hotkeys|keybindings|keyboard help|key combos|show me the key commands|how do I navigate without a mouse|shorcuts|keybaord",
  ],
  [
    "Switch Light / Dark Mode",
    "dark mode|light mode|theme|appearance|night mode|switch theme|make the screen less bright|turn on dark colors|theem|drak mode",
  ],
  [
    "Settings & Providers",
    "settings providers|providers|preferences|configuration|connect account|sign in|change my provider login|set up my API key|settigns|provders",
  ],
  [
    "Project Rules & Memory (AGENTS.md)",
    "project rules|rules memory|agents.md|instructions|house rules|coding guidelines|remember how we write code|give this repo permanent instructions|memroy|rulse",
  ],
  [
    "Manage Expert Squad & Store",
    "expert squad|manage expert|agents|personas|find experts|invite a specialist|add someone who knows design|build a team of reviewers|exprts|sqaud",
  ],
  [
    "Open Team Forum",
    "open team forum|open team|discussion|brainstorm|team chat|group advice|have several experts discuss this|ask everyone for opinions|forun|fourm",
  ],
  [
    "Toggle Right Inspector",
    "right inspector|toggle right|sidebar|details|show changes|open side panel|what files did it change|show me the diff panel|inspecotr|sideabr",
  ],
  [
    "Compact Current Thread",
    "compact current thread|compact|summarize|context|shorten chat|free space|reduce the size of this conversation|fit more in the context window|compcat|cotnext",
  ],
];
export function makeProfiles() {
  let seed = 244270;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const balanced = (n, choices) =>
    shuffle(Array.from({ length: n }, (_, i) => choices[i % choices.length]));
  const all = [];
  for (const [j, job] of jobs.entries()) {
    const widths = balanced(100, [800, 960, 1100, 1280, 1440]),
      motion = balanced(100, [true, false, false, false]);
    const sizes = balanced(100, job === "history" ? [120, 1000] : [12, 120, 1000, 1000]);
    const delays = balanced(100, [0, 120]),
      themes = balanced(100, ["light", "dark"]);
    for (let r = 0; r < 20; r++)
      for (let k = 0; k < 5; k++) {
        const width = widths.pop(),
          height = { 800: 540, 960: 640, 1100: 700, 1280: 720, 1440: 900 }[width];
        all.push({
          job,
          role: roles[r],
          developer: r < 14,
          experience: experience[k],
          engine: (r + j + k) % 2 ? "webkit" : "chromium",
          width,
          height,
          reduce: motion.pop(),
          scheme: themes.pop(),
          size: sizes.pop(),
          delay: delays.pop(),
        });
      }
  }
  // Block randomization gives each career group all goals, styles and expertise levels.
  for (let k = 0; k < 5; k++) {
    const people = all.filter((p) => p.experience === experience[k]);
    for (const dev of [true, false]) {
      const group = shuffle(people.filter((p) => p.developer === dev));
      for (const [i, [target, queries]] of probes.entries()) {
        const words = queries.split("|");
        assert.equal(words.length, 10);
        for (const [q, query] of words.entries()) {
          if ((q + 2 * k + i) % 10 < 7 !== dev) continue;
          // A second, independent search models learning the app vocabulary.
          const rescue = [4, 6, 2, 3, 0][k];
          Object.assign(group.pop(), {
            target,
            query,
            secondQuery: words[rescue === q ? rescue + 1 : rescue],
            style: ["label", "keyword", "everyday", "outcome", "typo"][Math.floor(q / 2)],
          });
        }
      }
      assert.equal(group.length, 0);
    }
  }
  assert.equal(new Set(all.map((r) => r.query)).size, 200);
  assert.equal(all.filter((r) => r.developer).length, 700);
  return shuffle(all).map((p, i) => ({ ...p, id: i + 1 }));
}
