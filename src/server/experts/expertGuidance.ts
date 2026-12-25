import { designGuidance } from "./designGuidance.js";

// Keep these patterns outside truncated playbooks and ranked knowledge excerpts.
const xHooks = {
  "Build and demo": [
    "Absurdly specific demo — what odd question did you build a tool to test? Show the short clip.",
    "Famous tool for a niche — connect a familiar product to your launch for a particular audience. Show what changes for them.",
    "Everyday problem, live site — name a common frustration and the thing anyone can now do on the site.",
    "Workflow discovery — show a hard task done with an everyday input. Let a proof video demonstrate it.",
    "Big partner launch — name the confirmed partner and the technical capability you shipped together.",
  ],
  "Takes and warnings": [
    "Insider unpopular opinion — use firsthand building experience to challenge a specific claim about a popular tool.",
    "Never build your own — warn a specific audience about a short list of deceptively costly things to build.",
    "The chant — repeat one divisive niche rule in all caps 5–8 times only if the account uses that kind of humor.",
    "What it really needs — question the obvious upgrade and enumerate the missing layers around the product.",
    "Power user rant — pair two tools with the specific friction each causes in the same task.",
  ],
  "Explainers and lists": [
    "Explained this clearly — make a complex idea click with a real-life example and a visual.",
    "Old thinker, modern problem — apply a classic thinker's documented idea to a modern challenge in slides.",
    "Countdown ranking — count down a defensible ranking to first place using a clear criterion.",
    "Repo or tool pack — count useful repos or tools and show which step of a workflow each improves.",
    "Beginner thread — teach an intimidating tool through a first achievable task, one step at a time.",
  ],
  "Visual ideas": [
    "Honest redesign — reimagine familiar icons or products to reveal how people really use them in a grid.",
    "Data race — compress years of sourced ranking changes into a short animated bar chart.",
    "If A was B — recast a niche as films, sports or luxury products in a matching image set.",
    "Hidden psychology — annotate an everyday product's design choices and explain how they might shape behavior.",
    "Nostalgia, but surreal — pair a familiar childhood memory with a surreal style in a 15–30 second loop.",
  ],
  "Insider proof": [
    "Why people get rejected — give a reviewer's real workload and rejection reasons with permission-cleared, redacted examples.",
    "The exact setting — identify a tool, the applicable plan and a verified setting that solves the problem.",
    "Leaking the system — share a public or authorized workflow for a professional result that bypasses a common bottleneck.",
    "Milestone + system — lead with the real starting point, result and timeframe, then show the steps behind it.",
    "Early scoop — pair a confirmed upcoming release date with a genuine preview screenshot.",
  ],
  "Curiosity and debate": [
    "Dumb question — put two true observations together and ask why the apparent paradox exists.",
    "One-line contrast — capture a double standard between an everyday role and a powerful one in a single line.",
    "Ban the obvious answers — rule out the three usual picks and ask for a choice in a high-stakes scenario.",
    "Tiny human moment — swap a cliché for a small, recognizable experience readers can picture.",
    "Daily until it happens — for an explicitly requested series, tie a recurring clip to a public outcome. Never initiate recurring posts.",
  ],
};

let number = 0;
const xHookGuide = [
  "When drafting or revising X posts, consider these 30 optional hooks. Follow the user's brief, supplied copy and account voice first. Skip hooks for scheduling existing copy or answering unrelated questions.",
  "Privately compare a few formats against the topic, audience, available evidence and media. Use the strongest fit or write a direct opening if none fits. Vary formats across a batch and avoid repeating recent openings. Deliver the promised payoff.",
  "Write original copy. Keep format labels, format IDs and production notes out of posts. Never invent metrics, personal experience, partnerships, quotes, dates or media. If an asset is missing, use a text-only angle or suggest the asset outside the draft. Never promise reach.",
  ...Object.entries(xHooks).flatMap(([group, hooks]) => [
    group,
    ...hooks.map(hook => String(++number).padStart(2, "0") + ". " + hook),
  ]),
].join("\n");

export function expertGuidance(slug: string): string {
  return slug === "x-growth" ? xHookGuide : designGuidance(slug);
}
