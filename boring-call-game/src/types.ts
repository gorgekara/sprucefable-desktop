export type CoworkerId = "brenda" | "chad" | "priya" | "greg";

export type CameraTarget =
  | "desk"
  | "spotlight"
  | "notebook"
  | "stickies"
  | "phone";

export type GamePhase =
  | "title"
  | "ramble"
  | "question"
  | "reaction"
  | "gameover";

export type CoworkerMood =
  | "idle"
  | "talking"
  | "staring"
  | "happy"
  | "suspicious"
  | "shocked";

export interface CoworkerProfile {
  id: CoworkerId;
  name: string;
  role: string;
  slotIndex: number;
  shirtHex: string;
  accentHex: string;
  skinHex: string;
  hairHex: string;
  wallHex: string;
  badgeColor: string;
}

export interface RambleBeat {
  speaker: CoworkerId;
  clearText: string;
  garbledText: string;
  durationMs: number;
}

export interface StickyClue {
  title: string;
  lines: string[];
  accent: "yellow" | "pink" | "mint";
}

export interface PhoneMessage {
  from: string;
  time: string;
  text: string;
  urgent?: boolean;
}

export interface PhoneClue {
  sender: string;
  channel: string;
  messages: PhoneMessage[];
}

export interface NotebookChartItem {
  label: string;
  value: number;
  note?: string;
  highlight?: boolean;
}

export interface NotebookClue {
  heading: string;
  chartType: "bar" | "line" | "checklist" | "table";
  chartItems: NotebookChartItem[];
  marginNote: string;
}

export interface AnswerChoice {
  id: string;
  text: string;
  kind: "correct" | "bluff" | "wrong";
  reactionSpeaker: CoworkerId;
  reactionLine: string;
  bluffBackfireLine?: string;
}

export interface MeetingScenario {
  id: string;
  title: string;
  asker: CoworkerId;
  timerSeconds: number;
  ramble: RambleBeat[];
  question: string;
  followUpHint: {
    speaker: CoworkerId;
    text: string;
  };
  transcriptSnippet: string;
  clues: {
    sticky: StickyClue;
    phone: PhoneClue;
    notebook: NotebookClue;
  };
  answers: AnswerChoice[];
}

export interface RunStats {
  nailed: number;
  bluffed: number;
  bombed: number;
  timedOut: number;
  coffeesDrunk: number;
  duckSqueaks: number;
  caughtOnMute: number;
  stallsUsed: number;
  streak: number;
  bestStreak: number;
}

export interface GameState {
  phase: GamePhase;
  roundIndex: number;
  totalRounds: number;
  score: number;
  suspicion: number;
  alertness: number;
  isMuted: boolean;
  sfxMuted: boolean;
  isFrozen: boolean;
  freezeCharges: number;
  buyTimeCharges: number;
  buyTimeUsedThisRound: boolean;
  bluffsUsed: number;
  activeTarget: CameraTarget;
  timeRemaining: number;
  timeMax: number;
  phoneUnread: boolean;
  inspectedClues: {
    sticky: boolean;
    phone: boolean;
    notebook: boolean;
  };
  stats: RunStats;
}
