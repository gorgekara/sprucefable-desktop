import { CoworkerId, CoworkerProfile, MeetingScenario } from "../types";

export const COWORKERS: Record<CoworkerId, CoworkerProfile> = {
  brenda: {
    id: "brenda",
    name: "Brenda",
    role: "Project Manager",
    slotIndex: 0,
    shirtHex: "#FF6B4A",
    accentHex: "#FFD166",
    skinHex: "#F7C59F",
    hairHex: "#5C3A21",
    wallHex: "#FCE7C8",
    badgeColor: "#FF6B4A",
  },
  chad: {
    id: "chad",
    name: "Chad",
    role: "Growth Bro",
    slotIndex: 1,
    shirtHex: "#38BDF8",
    accentHex: "#F472B6",
    skinHex: "#E8AE82",
    hairHex: "#D99B26",
    wallHex: "#D8EAFE",
    badgeColor: "#38BDF8",
  },
  priya: {
    id: "priya",
    name: "Priya",
    role: "Engineering Lead",
    slotIndex: 2,
    shirtHex: "#34D399",
    accentHex: "#1F1D2B",
    skinHex: "#C68658",
    hairHex: "#1E1B2E",
    wallHex: "#D4F5E9",
    badgeColor: "#10B981",
  },
  greg: {
    id: "greg",
    name: "Greg",
    role: "VP of Synergy",
    slotIndex: 3,
    shirtHex: "#7C3AED",
    accentHex: "#FBBF24",
    skinHex: "#F2BC94",
    hairHex: "#CBD5E1",
    wallHex: "#E8DEFF",
    badgeColor: "#8B5CF6",
  },
};

export const COWORKER_LIST: CoworkerProfile[] = [
  COWORKERS.brenda,
  COWORKERS.chad,
  COWORKERS.priya,
  COWORKERS.greg,
];

export const SCENARIOS: MeetingScenario[] = [
  {
    id: "flamingo-launch",
    title: "Q4 Rollout Alignment",
    asker: "brenda",
    timerSeconds: 20,
    ramble: [
      {
        speaker: "brenda",
        clearText:
          "Okay team, quick level-set on Project Flamingo! We originally penciled in Thursday morning...",
        garbledText:
          "Okay team, quick level-set on Project [blah blah]... penciled in [mumble] morning...",
        durationMs: 2600,
      },
      {
        speaker: "priya",
        clearText:
          "Yeah, quick heads-up: the checkout button literally freezes Safari right now, so QA asked for two extra days.",
        garbledText:
          "Yeah, quick heads-up: the [buzzword] literally [static fuzz] right now, so QA asked for...",
        durationMs: 2700,
      },
      {
        speaker: "chad",
        clearText:
          "Whoa, wild! Anyway I already scheduled the hype tweets unless Alex changes the launch date.",
        garbledText:
          "Whoa, wild! Anyway I already [synergy noises] unless Alex changes the...",
        durationMs: 2300,
      },
    ],
    question:
      "Alex! You own the Project Flamingo rollout. Are we still shipping Thursday, or what is the move?",
    followUpHint: {
      speaker: "priya",
      text: "Psst... remember the browser bug I dropped in the channel and on your sticky note!",
    },
    transcriptSnippet:
      "Auto-Captions: '...Project Flamingo ... Safari ... extra days ... Alex?'",
    clues: {
      sticky: {
        title: "FLAMINGO LAUNCH",
        lines: [
          "Old date: Thursday (CANCELED)",
          "NEW DATE: MONDAY 10 AM",
          "Reason: Safari checkout crash!",
        ],
        accent: "yellow",
      },
      phone: {
        sender: "Sam (Work Bestie)",
        channel: "Direct Message",
        messages: [
          {
            from: "Sam",
            time: "2:03 PM",
            text: "hey u awake?? brenda did not read slack lol",
          },
          {
            from: "Sam",
            time: "2:04 PM",
            text: "tell her MONDAY because of the Safari checkout crash!!",
            urgent: true,
          },
        ],
      },
      notebook: {
        heading: "Sprint Board Sketch",
        chartType: "checklist",
        chartItems: [
          { label: "Chrome build", value: 100, note: "Ready" },
          { label: "Firefox build", value: 100, note: "Ready" },
          {
            label: "Safari checkout",
            value: 15,
            note: "ON FIRE (+2 days -> Mon)",
            highlight: true,
          },
        ],
        marginNote: "Do NOT ship Thursday! QA will riot.",
      },
    },
    answers: [
      {
        id: "a1",
        text: "We are moving Flamingo to Monday so we can fix the Safari checkout crash.",
        kind: "correct",
        reactionSpeaker: "brenda",
        reactionLine:
          "Oh! Brilliant call, Alex. I will update the Gantt chart right away!",
      },
      {
        id: "a2",
        text: "Let us circle back async and align on the rollout cadence offline.",
        kind: "bluff",
        reactionSpeaker: "brenda",
        reactionLine:
          "Hmm, okay... I guess we can put a pin in it for ten minutes.",
        bluffBackfireLine:
          "Alex, you have tried to take THREE things offline! Just give me a date!",
      },
      {
        id: "a3",
        text: "All green across the board! Shipping Thursday at 9 AM sharp!",
        kind: "wrong",
        reactionSpeaker: "priya",
        reactionLine:
          "Alex, Safari checkout literally explodes on click. Did you listen at all?",
      },
      {
        id: "a4",
        text: "Wait, I thought Chad was owning Project Pelican this week?",
        kind: "wrong",
        reactionSpeaker: "chad",
        reactionLine:
          "Bro, it is Project Flamingo. And your name is literally in giant bold on it.",
      },
    ],
  },
  {
    id: "promo-budget",
    title: "Budget & Ad Spend Sync",
    asker: "greg",
    timerSeconds: 20,
    ramble: [
      {
        speaker: "chad",
        clearText:
          "Greg, hear me out: we hire twelve skydivers holding QR codes! Total viral loop!",
        garbledText:
          "Greg, hear me out: we hire twelve [elevator music] holding QR codes! Total [blah blah]!",
        durationMs: 2500,
      },
      {
        speaker: "greg",
        clearText:
          "Settle down, Chad. Finance gave us twenty grand total for Q4 promo, and we already burned a huge chunk on billboards.",
        garbledText:
          "Settle down, Chad. Finance gave us [mumble] for Q4 promo, and we already burned [static fuzz]...",
        durationMs: 2800,
      },
      {
        speaker: "brenda",
        clearText:
          "And please do not touch the office snack budget again, folks get scary without pretzels.",
        garbledText:
          "And please do not touch the [yawn] budget again, folks get scary without...",
        durationMs: 2200,
      },
    ],
    question:
      "Alex, before I approve Chad's skydivers, how much Q4 promo budget do we ACTUALLY have left?",
    followUpHint: {
      speaker: "greg",
      text: "Check your ledger! Total promo minus what we spent on those billboards.",
    },
    transcriptSnippet:
      "Auto-Captions: '...Q4 promo ... billboards ... snack budget ... Alex?'",
    clues: {
      sticky: {
        title: "BUDGET WARNING",
        lines: [
          "Promo Cap: $20,000 total",
          "Office Snacks: $8,000 (DO NOT TOUCH)",
          "Keep them separate!",
        ],
        accent: "pink",
      },
      phone: {
        sender: "Sam (Work Bestie)",
        channel: "Direct Message",
        messages: [
          {
            from: "Sam",
            time: "2:09 PM",
            text: "lol chad thinks we have $14,500 left",
          },
          {
            from: "Sam",
            time: "2:10 PM",
            text: "NO! We ALREADY SPENT $14,500 on highway billboards! Do the math off $20k!",
            urgent: true,
          },
        ],
      },
      notebook: {
        heading: "Q4 Promo Ledger",
        chartType: "bar",
        chartItems: [
          { label: "Total Promo", value: 100, note: "$20,000" },
          { label: "Billboards Spent", value: 73, note: "-$14,500" },
          {
            label: "Leftover Cash",
            value: 27,
            note: "$5,500 LEFT!",
            highlight: true,
          },
        ],
        marginNote: "$20,000 - $14,500 = $5,500 remaining.",
      },
    },
    answers: [
      {
        id: "b1",
        text: "We only have $5,500 left in promo after the billboard spend.",
        kind: "correct",
        reactionSpeaker: "greg",
        reactionLine:
          "Spot on, Alex! Sharp as a laser. Sorry Chad, cancel the skydivers.",
      },
      {
        id: "b2",
        text: "Let me refresh the live finance sheet and drop the exact number in chat.",
        kind: "bluff",
        reactionSpeaker: "greg",
        reactionLine:
          "Mmhmm. Make sure it is in my inbox before lunch, Alex.",
        bluffBackfireLine:
          "You cannot refresh a sheet you never opened, Alex! Give me a real number!",
      },
      {
        id: "b3",
        text: "We are sitting pretty with $14,500 ready to spend!",
        kind: "wrong",
        reactionSpeaker: "greg",
        reactionLine:
          "That is what we ALREADY spent on billboards! Are you trying to bankrupt us?",
      },
      {
        id: "b4",
        text: "We have $8,000 left in the promo bucket!",
        kind: "wrong",
        reactionSpeaker: "brenda",
        reactionLine:
          "Whoa, hands off! That $8,000 is the pretzel and cold-brew snack fund!",
      },
    ],
  },
  {
    id: "staging-fire",
    title: "The 2 AM Outage Mystery",
    asker: "priya",
    timerSeconds: 19,
    ramble: [
      {
        speaker: "priya",
        clearText:
          "Alright, someone force-pushed straight to staging at 2:14 AM and knocked out a core service.",
        garbledText:
          "Alright, someone [keyboard mashing] at 2:14 AM and knocked out a [garbled static].",
        durationMs: 2600,
      },
      {
        speaker: "chad",
        clearText:
          "Yikes! Could not be me, I was doing a midnight cold plunge and totally not touching code.",
        garbledText:
          "Yikes! Could not be me, I was doing a [blah blah] and totally not...",
        durationMs: 2400,
      },
      {
        speaker: "brenda",
        clearText:
          "Customers are fine on Login and Search, right? Alex, you pulled the incident report!",
        garbledText:
          "Customers are fine on [mumble], right? Alex, you pulled the [yawn] report!",
        durationMs: 2400,
      },
    ],
    question:
      "Alex, you checked the deploy logs this morning. Which service crashed, and which commit broke it?",
    followUpHint: {
      speaker: "priya",
      text: "Login and Search are healthy. Look at what Chad tried to sneak into the payments code.",
    },
    transcriptSnippet:
      "Auto-Captions: '...2:14 AM ... force-push ... not Login ... Alex?'",
    clues: {
      sticky: {
        title: "STAGING STATUS",
        lines: [
          "Login API: 100% GREEN",
          "Search API: 100% GREEN",
          "Billing API: CRASHING!",
        ],
        accent: "mint",
      },
      phone: {
        sender: "Sam (Work Bestie)",
        channel: "#eng-gossip",
        messages: [
          {
            from: "Sam",
            time: "2:14 PM",
            text: "BRO CHAD IS LYING LOL",
          },
          {
            from: "Sam",
            time: "2:15 PM",
            text: "he pushed 'add-confetti-v9' to the Billing API and blew it up!!",
            urgent: true,
          },
        ],
      },
      notebook: {
        heading: "Incident Postmortem",
        chartType: "table",
        chartItems: [
          { label: "Login Service", value: 100, note: "Healthy" },
          {
            label: "Billing API",
            value: 5,
            note: "DOWN (commit: add-confetti-v9)",
            highlight: true,
          },
          { label: "Author", value: 99, note: "git blame: chad_growth" },
        ],
        marginNote: "Why did Billing need confetti?!",
      },
    },
    answers: [
      {
        id: "c1",
        text: "The Billing API went down from that add-confetti-v9 commit.",
        kind: "correct",
        reactionSpeaker: "priya",
        reactionLine:
          "Aha! Thank you, Alex. Chad, we need to talk about your git permissions.",
      },
      {
        id: "c2",
        text: "Looks like an intermittent upstream caching wobble, keeping an eye on it.",
        kind: "bluff",
        reactionSpeaker: "priya",
        reactionLine:
          "That is literally five buzzwords in a trench coat, Alex, but fine...",
        bluffBackfireLine:
          "Stop blaming caching for everything! Look at the logs!",
      },
      {
        id: "c3",
        text: "The Login API went down because of a database migration.",
        kind: "wrong",
        reactionSpeaker: "priya",
        reactionLine:
          "Login has 100 percent uptime, Alex. Did you open the wrong tab?",
      },
      {
        id: "c4",
        text: "Everything is completely green on my screen, zero outages!",
        kind: "wrong",
        reactionSpeaker: "greg",
        reactionLine:
          "Our billing dashboard is literally flashing bright red right now, Alex.",
      },
    ],
  },
  {
    id: "secret-nda",
    title: "Top-Secret Enterprise Pitch",
    asker: "chad",
    timerSeconds: 18,
    ramble: [
      {
        speaker: "chad",
        clearText:
          "Huge hype alert! Our mystery whale client loved the teaser deck and wants a Friday demo!",
        garbledText:
          "Huge hype alert! Our mystery [buzzword] loved the [blah blah] and wants a Friday demo!",
        durationMs: 2500,
      },
      {
        speaker: "brenda",
        clearText:
          "Strict reminder: this call is recorded and we signed an ironclad NDA. Never say their real name out loud!",
        garbledText:
          "Strict reminder: this call is [static] and we signed an [mumble]. Never say their...",
        durationMs: 2700,
      },
      {
        speaker: "greg",
        clearText:
          "And focus only on the ONE feature they actually begged for, not Chad's weird AI mascot.",
        garbledText:
          "And focus only on the ONE [elevator music] they begged for, not Chad's...",
        durationMs: 2400,
      },
    ],
    question:
      "Yo Alex! Hype up Greg: which client codename are we pitching Friday, and what feature do they want most?",
    followUpHint: {
      speaker: "brenda",
      text: "Remember the NDA sticky note! Use the animal codename, NOT their bank name!",
    },
    transcriptSnippet:
      "Auto-Captions: '...strict NDA ... codename ... Friday demo ... Alex?'",
    clues: {
      sticky: {
        title: "NDA RED ALERT",
        lines: [
          "NEVER say 'MegaBank'!",
          "Use Codename: PROJECT WALRUS",
          "Recording is ON!",
        ],
        accent: "pink",
      },
      phone: {
        sender: "Sam (Work Bestie)",
        channel: "Direct Message",
        messages: [
          {
            from: "Sam",
            time: "2:21 PM",
            text: "DO NOT SAY MEGABANK!! Greg will turn purple!!",
            urgent: true,
          },
          {
            from: "Sam",
            time: "2:21 PM",
            text: "Call them Project Walrus. They ONLY want Dark Mode Export (they hated the AI Chatbot).",
          },
        ],
      },
      notebook: {
        heading: "Friday Pitch Plan",
        chartType: "checklist",
        chartItems: [
          { label: "Codename", value: 100, note: "Project Walrus", highlight: true },
          {
            label: "Top Request",
            value: 95,
            note: "Dark Mode Export",
            highlight: true,
          },
          { label: "AI Chatbot", value: 10, note: "CLIENT HATED IT" },
        ],
        marginNote: "Walrus + Dark Mode Export = signed deal!",
      },
    },
    answers: [
      {
        id: "d1",
        text: "We are pitching Project Walrus on Friday, leading with Dark Mode Export.",
        kind: "correct",
        reactionSpeaker: "greg",
        reactionLine:
          "Impeccable NDA discipline, Alex! That is executive presence right there.",
      },
      {
        id: "d2",
        text: "Our tier-one strategic partner is thrilled with the core value roadmap.",
        kind: "bluff",
        reactionSpeaker: "chad",
        reactionLine:
          "Whoa, smooth corporate dodge! Still did not name the feature though, bro.",
        bluffBackfireLine:
          "Bro, even I can tell you are just making up LinkedIn words now!",
      },
      {
        id: "d3",
        text: "MegaBank is super hyped for our brand-new AI Chatbot!",
        kind: "wrong",
        reactionSpeaker: "greg",
        reactionLine:
          "YOU SAID THE REAL NAME ON A RECORDED LINE! Legal is going to eat my lunch!",
      },
      {
        id: "d4",
        text: "Project Walrus wants us to demo the AI Chatbot front and center!",
        kind: "wrong",
        reactionSpeaker: "brenda",
        reactionLine:
          "Nooo! They literally wrote in all caps that they hate chatbots!",
      },
    ],
  },
  {
    id: "banned-word",
    title: "Greg's New Vocabulary Rule",
    asker: "greg",
    timerSeconds: 18,
    ramble: [
      {
        speaker: "greg",
        clearText:
          "I read a billionaire mindset book on my boat this weekend, and I am banning one negative word from all meetings!",
        garbledText:
          "I read a [pompous droning] on my boat this weekend, and I am banning one [static] word!",
        durationMs: 2800,
      },
      {
        speaker: "brenda",
        clearText:
          "Haha yes Greg, so inspiring! Instead of saying that B-word, we call them spicy opportunities now!",
        garbledText:
          "Haha yes Greg, so inspiring! Instead of [mumble], we call them [blah blah] now!",
        durationMs: 2600,
      },
      {
        speaker: "priya",
        clearText:
          "Anyway, the Q4 cloud migration is eighty percent done and just waiting on Legal sign-off.",
        garbledText:
          "Anyway, the Q4 [fuzz] is [mumble] percent done and waiting on...",
        durationMs: 2400,
      },
    ],
    question:
      "Alex! Give me a quick status on the Q4 migration. And keep my brand-new vocabulary rule in mind.",
    followUpHint: {
      speaker: "brenda",
      text: "Hint: Check your phone! Do NOT say the B-word in front of Greg!",
    },
    transcriptSnippet:
      "Auto-Captions: '...banned word ... Q4 migration ... Legal ... Alex?'",
    clues: {
      sticky: {
        title: "Q4 MIGRATION",
        lines: [
          "Progress: 80% complete",
          "Waiting on: Legal sign-off",
          "Target: End of sprint",
        ],
        accent: "yellow",
      },
      phone: {
        sender: "Sam (Work Bestie)",
        channel: "Direct Message",
        messages: [
          {
            from: "Sam",
            time: "2:27 PM",
            text: "CODE RED!! Greg just BANNED the word 'BLOCKER'!!",
            urgent: true,
          },
          {
            from: "Sam",
            time: "2:28 PM",
            text: "You MUST call issues 'SPICY OPPORTUNITIES' instead!! I am dead serious!!",
            urgent: true,
          },
        ],
      },
      notebook: {
        heading: "Migration Tracker",
        chartType: "bar",
        chartItems: [
          { label: "Data Moved", value: 80, note: "80% Done", highlight: true },
          { label: "Legal Review", value: 20, note: "Pending sign-off" },
          { label: "BANNED WORD", value: 100, note: "Never say B-L-O-C-K-E-R" },
        ],
        marginNote: "Say 'spicy opportunity' to survive Greg.",
      },
    },
    answers: [
      {
        id: "e1",
        text: "Migration is 80 percent done, with one spicy opportunity in Legal review.",
        kind: "correct",
        reactionSpeaker: "greg",
        reactionLine:
          "Pure poetry, Alex! Spicy opportunity! Put that on a motivational poster!",
      },
      {
        id: "e2",
        text: "We are trending nicely at 80 percent with strong cross-functional momentum.",
        kind: "bluff",
        reactionSpeaker: "greg",
        reactionLine:
          "Good energy, zero negative words, though a bit light on details.",
        bluffBackfireLine:
          "Alex, that sounded like a fortune cookie! What is holding up Legal?",
      },
      {
        id: "e3",
        text: "Migration is 80 percent done, we just have one big blocker in Legal.",
        kind: "wrong",
        reactionSpeaker: "greg",
        reactionLine:
          "YOU SAID THE B-WORD! Put five dollars in the synergy jar right now!",
      },
      {
        id: "e4",
        text: "Migration is 100 percent finished and Legal already signed off!",
        kind: "wrong",
        reactionSpeaker: "priya",
        reactionLine:
          "Legal has not even opened the doc yet, Alex. Do not promise 100 percent!",
      },
    ],
  },
  {
    id: "lunch-allergy",
    title: "Team Offsite Lunch Order",
    asker: "brenda",
    timerSeconds: 18,
    ramble: [
      {
        speaker: "brenda",
        clearText:
          "Quick fun item! Everyone voted on Friday lunch and Taco Comet won by a landslide over Sushi Barn!",
        garbledText:
          "Quick fun item! Everyone voted on [blah blah] and [mumble] won by a landslide!",
        durationMs: 2600,
      },
      {
        speaker: "priya",
        clearText:
          "Thank goodness! Just remember I am wildly allergic to cilantro, so strictly NO cilantro on anything.",
        garbledText:
          "Thank goodness! Just remember I am wildly allergic to [static fuzz], so strictly NO...",
        durationMs: 2600,
      },
      {
        speaker: "greg",
        clearText:
          "And tell them Greg demands extra guac. Non-negotiable.",
        garbledText:
          "And tell them Greg demands [elevator music]. Non-negotiable.",
        durationMs: 2100,
      },
    ],
    question:
      "Alex, you are placing the team lunch order right after this! Which spot won, and what MUST we leave off?",
    followUpHint: {
      speaker: "priya",
      text: "Check your dietary notes! My allergy is underlined three times!",
    },
    transcriptSnippet:
      "Auto-Captions: '...Friday lunch ... allergic ... extra guac ... Alex?'",
    clues: {
      sticky: {
        title: "LUNCH VOTE TALLY",
        lines: [
          "Taco Comet: 4 votes (WINNER!)",
          "Sushi Barn: 1 vote (just Greg)",
          "Salad Lab: 0 votes",
        ],
        accent: "yellow",
      },
      phone: {
        sender: "Sam (Work Bestie)",
        channel: "Direct Message",
        messages: [
          {
            from: "Sam",
            time: "2:33 PM",
            text: "Taco Comet won!! NOT Sushi Barn!",
          },
          {
            from: "Sam",
            time: "2:34 PM",
            text: "Priya is super allergic to CILANTRO so say NO CILANTRO (plus extra guac for Greg)!",
            urgent: true,
          },
        ],
      },
      notebook: {
        heading: "Lunch Order Notes",
        chartType: "bar",
        chartItems: [
          { label: "Taco Comet", value: 90, note: "4 votes", highlight: true },
          { label: "Sushi Barn", value: 25, note: "1 vote" },
          { label: "Priya Allergy", value: 100, note: "NO CILANTRO!", highlight: true },
        ],
        marginNote: "Taco Comet, zero cilantro, extra guac!",
      },
    },
    answers: [
      {
        id: "f1",
        text: "Ordering from Taco Comet, strictly no cilantro, and extra guac for Greg.",
        kind: "correct",
        reactionSpeaker: "priya",
        reactionLine:
          "Wait, you actually remembered my allergy?! You are my favorite coworker today!",
      },
      {
        id: "f2",
        text: "I will fire off one quick poll in Slack to lock down final preferences.",
        kind: "bluff",
        reactionSpeaker: "brenda",
        reactionLine:
          "Sigh... we literally just voted, Alex, but fine, keep it brief.",
        bluffBackfireLine:
          "We do NOT need a fourth lunch poll, Alex! Just read the tally!",
      },
      {
        id: "f3",
        text: "Taco Comet with double cilantro on every single tray!",
        kind: "wrong",
        reactionSpeaker: "priya",
        reactionLine:
          "Are you actively trying to send me to the nurse, Alex?!",
      },
      {
        id: "f4",
        text: "Locking in a giant Sushi Barn boat for the whole squad!",
        kind: "wrong",
        reactionSpeaker: "chad",
        reactionLine:
          "Literally only one person voted for Sushi Barn, bro!",
      },
    ],
  },
  {
    id: "metric-cliff",
    title: "The Tuesday Signup Cliff",
    asker: "chad",
    timerSeconds: 18,
    ramble: [
      {
        speaker: "chad",
        clearText:
          "Whoa guys, pull up the chart! Daily signups dropped forty percent on Tuesday! Should I panic-tweet?!",
        garbledText:
          "Whoa guys, pull up the [swoosh]! Daily signups dropped [mumble] on Tuesday! Should I...",
        durationMs: 2600,
      },
      {
        speaker: "priya",
        clearText:
          "Relax, Chad. Remember we turned on CAPTCHA Tuesday morning to block spam bots, and real paying users went up.",
        garbledText:
          "Relax, Chad. Remember we turned on [static fuzz] Tuesday morning, and real [blah blah]...",
        durationMs: 2800,
      },
      {
        speaker: "greg",
        clearText:
          "I only care about one thing: did actual revenue go up or down?",
        garbledText:
          "I only care about one thing: did actual [yawn] go up or down?",
        durationMs: 2100,
      },
    ],
    question:
      "Alex! Why did daily signups plunge 40 percent on Tuesday? Should I panic-tweet an apology or chill?",
    followUpHint: {
      speaker: "priya",
      text: "Check the graph in your notebook! Look at what happened to fake bots versus real revenue.",
    },
    transcriptSnippet:
      "Auto-Captions: '...Tuesday drop 40% ... CAPTCHA ... revenue ... Alex?'",
    clues: {
      sticky: {
        title: "CHAD ALERT",
        lines: [
          "DO NOT LET CHAD PANIC-TWEET!",
          "Servers were 100% fine.",
          "Real revenue is UP +12%!",
        ],
        accent: "mint",
      },
      phone: {
        sender: "Sam (Work Bestie)",
        channel: "Direct Message",
        messages: [
          {
            from: "Sam",
            time: "2:40 PM",
            text: "tell chad to chill!! the -40% drop is just our new CAPTCHA killing fake bot signups",
            urgent: true,
          },
          {
            from: "Sam",
            time: "2:41 PM",
            text: "real paying revenue actually went UP 12%!!",
          },
        ],
      },
      notebook: {
        heading: "Tuesday Growth Graph",
        chartType: "line",
        chartItems: [
          { label: "Mon Signups", value: 95, note: "Lots of fake bots" },
          {
            label: "Tue Signups",
            value: 55,
            note: "-40% (CAPTCHA blocked bots!)",
            highlight: true,
          },
          {
            label: "Real Revenue",
            value: 88,
            note: "UP +12%!",
            highlight: true,
          },
        ],
        marginNote: "Good drop! Only spam bots disappeared.",
      },
    },
    answers: [
      {
        id: "g1",
        text: "Chill! The new CAPTCHA blocked fake bots, and real revenue is up 12 percent.",
        kind: "correct",
        reactionSpeaker: "chad",
        reactionLine:
          "WHOA! Bullish!! Deleting my apology draft immediately, you are a legend!",
      },
      {
        id: "g2",
        text: "Let us let the cohort normalize for 48 hours before jumping to conclusions.",
        kind: "bluff",
        reactionSpeaker: "chad",
        reactionLine:
          "Fair point, data takes time to marinate. Still kinda nervous though.",
        bluffBackfireLine:
          "Bro, you cannot just say 'let the cohort normalize' every single meeting!",
      },
      {
        id: "g3",
        text: "Drop everything and panic-tweet an apology thread right now!",
        kind: "wrong",
        reactionSpeaker: "greg",
        reactionLine:
          "Absolutely NOT! Why would we apologize for blocking spam bots?!",
      },
      {
        id: "g4",
        text: "Our servers crashed all Tuesday so nobody could sign up.",
        kind: "wrong",
        reactionSpeaker: "priya",
        reactionLine:
          "My uptime monitor has zero downtime, Alex. Do not throw engineering under the bus!",
      },
    ],
  },
  {
    id: "final-volunteer",
    title: "The Surprise Volunteer Trap",
    asker: "greg",
    timerSeconds: 17,
    ramble: [
      {
        speaker: "greg",
        clearText:
          "Final item before we wrap this marathon sync! Two Q1 initiatives need a volunteer right this second.",
        garbledText:
          "Final item before we wrap this [yawn]! Two Q1 [buzzword] need a volunteer right this second.",
        durationMs: 2600,
      },
      {
        speaker: "brenda",
        clearText:
          "One is Project Comet, which is a tiny one-slide deck AND Greg is giving the owner Friday off!",
        garbledText:
          "One is Project [static], which is [blah blah] AND Greg is giving [mumble]!",
        durationMs: 2700,
      },
      {
        speaker: "priya",
        clearText:
          "The other is Project Printer, which is forty hours of crawling through basement cables. Nobody wants it.",
        garbledText:
          "The other is Project [garbled], which is forty hours of [elevator music].",
        durationMs: 2500,
      },
    ],
    question:
      "Last call, Alex! Project Comet or Project Printer: which one are you volunteering for, and what is the perk?",
    followUpHint: {
      speaker: "brenda",
      text: "Look at your sticky note right now! One of these is a dream and one is a basement nightmare!",
    },
    transcriptSnippet:
      "Auto-Captions: '...Project Comet ... Project Printer ... Friday off ... Alex?'",
    clues: {
      sticky: {
        title: "TRAP WARNING!!",
        lines: [
          "Project Printer = 40 hrs basement wiring",
          "Project Comet = 1 easy slide deck!",
          "DO NOT PICK PRINTER!",
        ],
        accent: "pink",
      },
      phone: {
        sender: "Sam (Work Bestie)",
        channel: "Direct Message",
        messages: [
          {
            from: "Sam",
            time: "2:49 PM",
            text: "TAKE PROJECT COMET RIGHT NOW!!",
            urgent: true,
          },
          {
            from: "Sam",
            time: "2:49 PM",
            text: "Greg just promised whoever takes Project Comet gets FRIDAY OFF!!",
            urgent: true,
          },
        ],
      },
      notebook: {
        heading: "Q1 Volunteer Choice",
        chartType: "table",
        chartItems: [
          {
            label: "Project Comet",
            value: 100,
            note: "1 slide + FRIDAY OFF!",
            highlight: true,
          },
          { label: "Project Printer", value: 10, note: "CURSED BASEMENT TRAP" },
        ],
        marginNote: "Pick Comet! Enjoy your 3-day weekend!",
      },
    },
    answers: [
      {
        id: "h1",
        text: "I will happily take Project Comet, and I will enjoy that Friday off!",
        kind: "correct",
        reactionSpeaker: "greg",
        reactionLine:
          "Decisive! Bold! Project Comet is yours, Alex. Enjoy the three-day weekend!",
      },
      {
        id: "h2",
        text: "Happy to split my bandwidth across both depending on team priorities!",
        kind: "bluff",
        reactionSpeaker: "greg",
        reactionLine:
          "Love the hustle! We will stick you with the basement printer too!",
        bluffBackfireLine:
          "Over-promising again, Alex! Congrats, you are fixing the basement printer alone.",
      },
      {
        id: "h3",
        text: "Sign me up for Project Printer, I love a gritty challenge!",
        kind: "wrong",
        reactionSpeaker: "priya",
        reactionLine:
          "Oh no... you just volunteered for forty hours of dusty basement cables.",
      },
      {
        id: "h4",
        text: "Actually I am going to pass on both and log off early!",
        kind: "wrong",
        reactionSpeaker: "greg",
        reactionLine:
          "Bold move saying that to the VP on a recorded line, Alex.",
      },
    ],
  },
];

export function pickMeetingScenarios(count = 6): MeetingScenario[] {
  // Always open with the warm-up and close with the grand finale; shuffle the middle!
  const first = SCENARIOS[0];
  const last = SCENARIOS[SCENARIOS.length - 1];
  const middle = SCENARIOS.slice(1, -1);
  for (let i = middle.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [middle[i], middle[j]] = [middle[j], middle[i]];
  }
  return [first, ...middle.slice(0, Math.max(0, count - 2)), last];
}
