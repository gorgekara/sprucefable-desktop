import { COWORKERS } from "../data/scenarios";
import {
  AnswerChoice,
  CameraTarget,
  CoworkerId,
  GameState,
  MeetingScenario,
} from "../types";

export interface HudActions {
  onStartGame: () => void;
  onRestartGame: () => void;
  onToggleMicMute: () => void;
  onToggleSfxMute: () => void;
  onSelectCamera: (target: CameraTarget) => void;
  onPickAnswer: (choice: AnswerChoice) => void;
  onUseFreeze: () => void;
  onUseBuyTime: () => void;
  onSipCoffeeClick: () => void;
}

export class HudController {
  private readonly root: HTMLElement;
  private readonly actions: HudActions;

  private sleepyVignette!: HTMLElement;
  private freezeOverlay!: HTMLElement;
  private spotlightBanner!: HTMLElement;
  private toastPill!: HTMLElement;
  private hoverChip!: HTMLElement;

  private roundLabel!: HTMLElement;
  private clockLabel!: HTMLElement;
  private scoreLabel!: HTMLElement;
  private suspicionPct!: HTMLElement;
  private suspicionFill!: HTMLElement;
  private awakePill!: HTMLElement;
  private sfxBtn!: HTMLButtonElement;

  private questionCard!: HTMLElement;
  private questionSpeaker!: HTMLElement;
  private timerChip!: HTMLElement;
  private questionText!: HTMLElement;
  private timerBarFill!: HTMLElement;
  private transcriptLine!: HTMLElement;
  private hintCallout!: HTMLElement;

  private clueInspector!: HTMLElement;
  private clueContent!: HTMLElement;

  private speechBubble!: HTMLElement;
  private speechWho!: HTMLElement;
  private speechText!: HTMLElement;
  private rambleTip!: HTMLElement;

  private answersGrid!: HTMLElement;
  private callDock!: HTMLElement;

  private micBtn!: HTMLButtonElement;
  private nbBtn!: HTMLButtonElement;
  private stickyBtn!: HTMLButtonElement;
  private phoneBtn!: HTMLButtonElement;
  private phoneUnreadDot!: HTMLElement;
  private freezeBtn!: HTMLButtonElement;
  private buyTimeBtn!: HTMLButtonElement;
  private coffeeHudBtn!: HTMLButtonElement;

  private titleModal!: HTMLElement;
  private gameoverModal!: HTMLElement;
  private gameoverBody!: HTMLElement;

  private toastTimeout: number | null = null;
  private spotlightTimeout: number | null = null;

  constructor(root: HTMLElement, actions: HudActions) {
    this.root = root;
    this.actions = actions;
    this.renderShell();
  }

  private renderShell(): void {
    this.root.innerHTML = `
      <div class="sleepy-vignette" id="sleepy-vignette"></div>
      <div class="freeze-overlay" id="freeze-overlay">
        <div class="freeze-badge">RECONNECTING... (TIMER PAUSED!)</div>
      </div>
      <div class="spotlight-banner" id="spotlight-banner">ALEX! YOU'RE UP!</div>
      <div class="toast-pill" id="toast-pill"></div>
      <div class="hover-chip" id="hover-chip"></div>

      <header class="top-hud">
        <div class="hud-group interactive">
          <div class="comic-pill">
            <span class="live-dot"></span>
            <span>Q4 Alignment Sync</span>
            <span id="round-label" style="color:#ff6b4a">1 / 6</span>
          </div>
          <div class="comic-pill" id="clock-label">00:00</div>
          <div class="comic-pill" id="awake-pill">Zoned Out</div>
        </div>

        <div class="hud-group interactive">
          <div class="comic-pill meter-wrap">
            <span>Suspicion</span>
            <div class="meter-track">
              <div class="meter-fill" id="suspicion-fill"></div>
            </div>
            <span id="suspicion-pct">15%</span>
          </div>
          <div class="comic-pill" style="background:#ffd166">
            <span>Score:</span>
            <span id="score-label">0</span>
          </div>
          <button class="icon-btn" id="sfx-btn" type="button">Sound: ON</button>
        </div>
      </header>

      <main class="mid-stage">
        <section class="question-card interactive" id="question-card">
          <div class="question-header">
            <span class="speaker-chip" id="question-speaker">Brenda asks:</span>
            <span class="timer-chip" id="timer-chip">20s</span>
          </div>
          <p class="question-text" id="question-text"></p>
          <div class="timer-bar-track">
            <div class="timer-bar-fill" id="timer-bar-fill"></div>
          </div>
          <div class="transcript-line" id="transcript-line"></div>
          <div class="hint-callout" id="hint-callout"></div>
        </section>

        <aside class="clue-inspector interactive" id="clue-inspector">
          <div id="clue-content"></div>
          <button class="close-clue-btn" id="close-clue-btn" type="button">
            Back to Call [Esc]
          </button>
        </aside>
      </main>

      <footer class="bottom-zone">
        <div class="speech-bubble interactive" id="speech-bubble">
          <div class="speech-body">
            <div class="speech-who" id="speech-who"></div>
            <p class="speech-text" id="speech-text"></p>
            <div class="ramble-tip" id="ramble-tip"></div>
          </div>
        </div>

        <div class="answers-grid interactive" id="answers-grid"></div>

        <nav class="call-dock interactive" id="call-dock">
          <button class="icon-btn unmuted-btn" id="mic-btn" type="button">Mic: ON</button>
          <button class="icon-btn" id="coffee-hud-btn" type="button">Coffee</button>
          <div class="dock-divider"></div>
          <button class="icon-btn clue-pill-btn" id="nb-btn" type="button">1 Notebook</button>
          <button class="icon-btn clue-pill-btn" id="sticky-btn" type="button">2 Notes</button>
          <button class="icon-btn clue-pill-btn" id="phone-btn" type="button">
            3 Phone
            <span class="unread-dot" id="phone-unread-dot">NEW</span>
          </button>
          <div class="dock-divider"></div>
          <button class="icon-btn" id="freeze-btn" type="button">Fake Lag (2)</button>
          <button class="icon-btn" id="buytime-btn" type="button">Buy Time (2)</button>
        </nav>
      </footer>

      <div class="modal-backdrop interactive" id="title-modal">
        <div class="comic-modal">
          <div class="title-kicker">3D ONLINE MEETING SURVIVAL</div>
          <h1 class="modal-title">Uhh... Good Question!</h1>
          <p class="modal-sub">
            You are trapped on a painfully boring work call. Everyone is rambling in corporate fuzz. When they suddenly put you on the spot, snoop around your 3D desk and figure out the right answer!
          </p>
          <div class="how-grid">
            <div class="how-card">
              <strong>1. Zone Out</strong>
              Coworkers ramble while your focus drifts. Click the 3D coffee mug to wake up, or squeak your duck!
            </div>
            <div class="how-card">
              <strong>2. Snoop Clues</strong>
              When they call your name, click your Notebook, Sticky Notes, and buzzing Phone DMs on the desk!
            </div>
            <div class="how-card">
              <strong>3. Survive</strong>
              Pick the real answer before awkward silence hits. Use Fake Lag or Buy Time if you panic!
            </div>
          </div>
          <button class="primary-cta" id="start-btn" type="button">Join Call</button>
        </div>
      </div>

      <div class="modal-backdrop interactive hidden" id="gameover-modal">
        <div class="comic-modal" id="gameover-body"></div>
      </div>
    `;

    // Bind elements
    this.sleepyVignette = this.root.querySelector("#sleepy-vignette")!;
    this.freezeOverlay = this.root.querySelector("#freeze-overlay")!;
    this.spotlightBanner = this.root.querySelector("#spotlight-banner")!;
    this.toastPill = this.root.querySelector("#toast-pill")!;
    this.hoverChip = this.root.querySelector("#hover-chip")!;

    this.roundLabel = this.root.querySelector("#round-label")!;
    this.clockLabel = this.root.querySelector("#clock-label")!;
    this.scoreLabel = this.root.querySelector("#score-label")!;
    this.suspicionPct = this.root.querySelector("#suspicion-pct")!;
    this.suspicionFill = this.root.querySelector("#suspicion-fill")!;
    this.awakePill = this.root.querySelector("#awake-pill")!;
    this.sfxBtn = this.root.querySelector("#sfx-btn")!;

    this.questionCard = this.root.querySelector("#question-card")!;
    this.questionSpeaker = this.root.querySelector("#question-speaker")!;
    this.timerChip = this.root.querySelector("#timer-chip")!;
    this.questionText = this.root.querySelector("#question-text")!;
    this.timerBarFill = this.root.querySelector("#timer-bar-fill")!;
    this.transcriptLine = this.root.querySelector("#transcript-line")!;
    this.hintCallout = this.root.querySelector("#hint-callout")!;

    this.clueInspector = this.root.querySelector("#clue-inspector")!;
    this.clueContent = this.root.querySelector("#clue-content")!;

    this.speechBubble = this.root.querySelector("#speech-bubble")!;
    this.speechWho = this.root.querySelector("#speech-who")!;
    this.speechText = this.root.querySelector("#speech-text")!;
    this.rambleTip = this.root.querySelector("#ramble-tip")!;

    this.answersGrid = this.root.querySelector("#answers-grid")!;
    this.callDock = this.root.querySelector("#call-dock")!;

    this.micBtn = this.root.querySelector("#mic-btn")!;
    this.nbBtn = this.root.querySelector("#nb-btn")!;
    this.stickyBtn = this.root.querySelector("#sticky-btn")!;
    this.phoneBtn = this.root.querySelector("#phone-btn")!;
    this.phoneUnreadDot = this.root.querySelector("#phone-unread-dot")!;
    this.freezeBtn = this.root.querySelector("#freeze-btn")!;
    this.buyTimeBtn = this.root.querySelector("#buytime-btn")!;
    this.coffeeHudBtn = this.root.querySelector("#coffee-hud-btn")!;

    this.titleModal = this.root.querySelector("#title-modal")!;
    this.gameoverModal = this.root.querySelector("#gameover-modal")!;
    this.gameoverBody = this.root.querySelector("#gameover-body")!;

    // Event bindings
    this.root
      .querySelector("#start-btn")!
      .addEventListener("click", () => this.actions.onStartGame());
    this.sfxBtn.addEventListener("click", () => this.actions.onToggleSfxMute());
    this.micBtn.addEventListener("click", () => this.actions.onToggleMicMute());
    this.coffeeHudBtn.addEventListener("click", () =>
      this.actions.onSipCoffeeClick()
    );

    this.nbBtn.addEventListener("click", () =>
      this.actions.onSelectCamera("notebook")
    );
    this.stickyBtn.addEventListener("click", () =>
      this.actions.onSelectCamera("stickies")
    );
    this.phoneBtn.addEventListener("click", () =>
      this.actions.onSelectCamera("phone")
    );
    this.root
      .querySelector("#close-clue-btn")!
      .addEventListener("click", () => this.actions.onSelectCamera("desk"));

    this.freezeBtn.addEventListener("click", () => this.actions.onUseFreeze());
    this.buyTimeBtn.addEventListener("click", () =>
      this.actions.onUseBuyTime()
    );
  }

  public syncState(
    state: GameState,
    elapsedCallSec: number,
    scenario: MeetingScenario | null
  ): void {
    this.titleModal.classList.toggle("hidden", state.phase !== "title");
    this.gameoverModal.classList.toggle("hidden", state.phase !== "gameover");
    this.callDock.style.visibility =
      state.phase === "title" || state.phase === "gameover"
        ? "hidden"
        : "visible";

    // Round & Call Clock
    this.roundLabel.textContent = `${Math.min(state.roundIndex + 1, state.totalRounds)} / ${state.totalRounds}`;
    const mins = Math.floor(elapsedCallSec / 60);
    const secs = Math.floor(elapsedCallSec % 60);
    this.clockLabel.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    this.scoreLabel.textContent = String(state.score);

    // Suspicion gauge
    const susp = Math.round(state.suspicion);
    this.suspicionPct.textContent = `${susp}%`;
    this.suspicionFill.style.width = `${susp}%`;
    this.suspicionFill.classList.remove("warn", "danger");
    if (susp >= 70) {
      this.suspicionFill.classList.add("danger");
    } else if (susp >= 40) {
      this.suspicionFill.classList.add("warn");
    }

    // Awake status + dreamy vignette
    if (state.phase === "ramble") {
      if (state.alertness >= 65) {
        this.awakePill.textContent = "Awake!";
        this.awakePill.style.background = "#86efac";
        this.sleepyVignette.style.opacity = "0";
      } else {
        this.awakePill.textContent = "Zoned Out";
        this.awakePill.style.background = "#e0e7ff";
        this.sleepyVignette.style.opacity = String(
          Math.max(0.15, (70 - state.alertness) / 85)
        );
      }
    } else {
      this.sleepyVignette.style.opacity = "0";
      this.awakePill.textContent =
        state.phase === "question" ? "YOUR TURN!" : "In Call";
      this.awakePill.style.background =
        state.phase === "question" ? "#ff6b4a" : "#fff6e5";
      this.awakePill.style.color =
        state.phase === "question" ? "#fff6e5" : "#1f1d2b";
    }
    if (state.phase !== "question") {
      this.awakePill.style.color = "#1f1d2b";
    }

    // Freeze glitch overlay
    this.freezeOverlay.classList.toggle("active", state.isFrozen);

    // Buttons
    this.sfxBtn.textContent = state.sfxMuted ? "SFX: OFF" : "SFX: ON";
    this.micBtn.textContent = state.isMuted ? "Mic: MUTE" : "Mic: ON";
    this.micBtn.className = `icon-btn ${state.isMuted ? "muted-btn" : "unmuted-btn"}`;

    this.nbBtn.classList.toggle("active", state.activeTarget === "notebook");
    this.stickyBtn.classList.toggle("active", state.activeTarget === "stickies");
    this.phoneBtn.classList.toggle("active", state.activeTarget === "phone");
    this.phoneUnreadDot.classList.toggle("show", state.phoneUnread);

    const canUseStalls = state.phase === "question";
    this.freezeBtn.textContent = `Fake Lag (${state.freezeCharges})`;
    this.freezeBtn.disabled =
      !canUseStalls || state.freezeCharges <= 0 || state.isFrozen;

    this.buyTimeBtn.textContent = `Buy Time (${state.buyTimeCharges})`;
    this.buyTimeBtn.disabled =
      !canUseStalls ||
      state.buyTimeCharges <= 0 ||
      state.buyTimeUsedThisRound;

    // Question timer & visibility
    this.questionCard.classList.toggle("visible", state.phase === "question");
    if (state.phase === "question") {
      const sec = Math.ceil(state.timeRemaining);
      this.timerChip.textContent = state.isFrozen ? "PAUSED" : `${sec}s`;
      this.timerChip.classList.toggle(
        "urgent",
        !state.isFrozen && state.timeRemaining <= 5.5
      );
      this.timerChip.classList.toggle("frozen", state.isFrozen);

      const pct = Math.max(
        0,
        Math.min(100, (state.timeRemaining / Math.max(1, state.timeMax)) * 100)
      );
      this.timerBarFill.style.width = `${pct}%`;
      this.timerBarFill.style.background = state.isFrozen
        ? "#38bdf8"
        : pct < 30
          ? "#ff6b4a"
          : pct < 55
            ? "#ffd166"
            : "#34d399";
    }

    // Answers grid visible during question ONLY when looking back at call (or always visible if not inspecting clue)
    const inspectingClue =
      state.activeTarget === "notebook" ||
      state.activeTarget === "stickies" ||
      state.activeTarget === "phone";

    this.answersGrid.classList.toggle(
      "visible",
      state.phase === "question" && !inspectingClue
    );

    // Clue Inspector Card
    if (inspectingClue && scenario && state.phase !== "title" && state.phase !== "gameover") {
      this.renderClueInspector(state.activeTarget, scenario);
      this.clueInspector.classList.add("visible");
      this.clueInspector.classList.toggle(
        "left-side",
        state.activeTarget === "phone" || state.activeTarget === "stickies"
      );
    } else {
      this.clueInspector.classList.remove("visible");
    }
  }

  private renderClueInspector(
    target: CameraTarget,
    scenario: MeetingScenario
  ): void {
    if (target === "stickies") {
      const s = scenario.clues.sticky;
      this.clueContent.innerHTML = `
        <div class="clue-sheet sticky-${s.accent}">
          <h3 class="clue-title">
            <span>${this.escape(s.title)}</span>
            <span style="font-size:13px">Sticky Note</span>
          </h3>
          <ul class="sticky-lines">
            ${s.lines.map((l) => `<li>${this.escape(l)}</li>`).join("")}
          </ul>
        </div>
      `;
    } else if (target === "phone") {
      const p = scenario.clues.phone;
      this.clueContent.innerHTML = `
        <div class="clue-sheet phone-theme">
          <div class="phone-header">
            <span>${this.escape(p.sender)}</span>
            <span>${this.escape(p.channel)}</span>
          </div>
          ${p.messages
            .map(
              (m) => `
            <div class="dm-bubble ${m.urgent ? "urgent" : ""}">
              <div class="dm-meta">${this.escape(m.from)} at ${this.escape(m.time)}</div>
              <div>${this.escape(m.text)}</div>
            </div>
          `
            )
            .join("")}
        </div>
      `;
    } else if (target === "notebook") {
      const n = scenario.clues.notebook;
      this.clueContent.innerHTML = `
        <div class="clue-sheet notebook-theme">
          <h3 class="clue-title">
            <span>${this.escape(n.heading)}</span>
            <span style="font-size:13px">Notebook</span>
          </h3>
          <div class="notebook-bars">
            ${n.chartItems
              .map(
                (item) => `
              <div class="nb-row">
                <div class="nb-row-top">
                  <span>${this.escape(item.label)}</span>
                  <span>${this.escape(item.note ?? `${item.value}%`)}</span>
                </div>
                <div class="nb-bar-bg">
                  <div class="nb-bar-val ${item.highlight ? "hl" : ""}" style="width:${Math.max(8, Math.min(100, item.value))}%"></div>
                </div>
              </div>
            `
              )
              .join("")}
          </div>
          <div class="nb-margin">Note: ${this.escape(n.marginNote)}</div>
        </div>
      `;
    }
  }

  public showRambleLine(
    speaker: CoworkerId,
    text: string,
    isGarbled: boolean
  ): void {
    const profile = COWORKERS[speaker];
    this.speechBubble.className = "speech-bubble interactive visible";
    this.speechWho.innerHTML = `
      <span class="speaker-chip" style="background:${profile.badgeColor};color:#fff">${profile.name}</span>
      <span style="color:#64748b;font-size:12.5px">${profile.role}</span>
    `;

    // Highlight bracketed garbled gibberish in purple italic comic pills
    const formatted = this.escape(text).replace(
      /\[([^\]]+)\]/g,
      '<span class="garble">[$1]</span>'
    );
    this.speechText.innerHTML = formatted;
    this.rambleTip.textContent = isGarbled
      ? "You are zoning out! Click the Coffee Mug to catch clear words, or wait and check desk clues!"
      : "Caffeinated! You are actually catching their real words!";
  }

  public showQuestion(
    scenario: MeetingScenario,
    shuffledAnswers: AnswerChoice[]
  ): void {
    this.speechBubble.classList.remove("visible");

    const asker = COWORKERS[scenario.asker];
    this.questionSpeaker.textContent = `${asker.name} (${asker.role}) asks:`;
    this.questionSpeaker.style.background = asker.badgeColor;
    this.questionSpeaker.style.color = "#ffffff";
    this.questionText.textContent = scenario.question;
    this.transcriptLine.textContent = scenario.transcriptSnippet;
    this.hintCallout.classList.remove("visible");
    this.hintCallout.textContent = "";

    const keys = ["A", "B", "C", "D"];
    this.answersGrid.innerHTML = "";
    shuffledAnswers.forEach((choice, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "answer-btn";
      btn.innerHTML = `
        <span class="answer-key">${keys[idx]}</span>
        <span>${this.escape(choice.text)}</span>
      `;
      btn.addEventListener("click", () => this.actions.onPickAnswer(choice));
      this.answersGrid.appendChild(btn);
    });
  }

  public showFollowUpHint(speaker: CoworkerId, text: string): void {
    const profile = COWORKERS[speaker];
    this.hintCallout.textContent = `${profile.name} adds: "${text}"`;
    this.hintCallout.classList.add("visible");
  }

  public showReaction(
    speaker: CoworkerId,
    line: string,
    outcome: "correct" | "bluff" | "wrong",
    detailNote: string
  ): void {
    const profile = COWORKERS[speaker];
    this.speechBubble.className = `speech-bubble interactive visible outcome-${outcome}`;
    const badgeLabel =
      outcome === "correct"
        ? "NAILED IT!"
        : outcome === "bluff"
          ? "SMOOTH BLUFF"
          : "OOF! CAUGHT!";
    const badgeBg =
      outcome === "correct"
        ? "#34d399"
        : outcome === "bluff"
          ? "#ffd166"
          : "#ff6b4a";

    this.speechWho.innerHTML = `
      <span class="speaker-chip" style="background:${profile.badgeColor};color:#fff">${profile.name}</span>
      <span class="speaker-chip" style="background:${badgeBg}">${badgeLabel}</span>
    `;
    this.speechText.textContent = `"${line}"`;
    this.rambleTip.textContent = detailNote;
  }

  public hideSpeechBubble(): void {
    this.speechBubble.classList.remove("visible");
  }

  public flashSpotlight(text = "ALEX! YOU'RE UP!"): void {
    this.spotlightBanner.textContent = text;
    this.spotlightBanner.classList.add("show");
    if (this.spotlightTimeout !== null) {
      window.clearTimeout(this.spotlightTimeout);
    }
    this.spotlightTimeout = window.setTimeout(() => {
      this.spotlightBanner.classList.remove("show");
    }, 1050);
  }

  public showToast(message: string): void {
    this.toastPill.textContent = message;
    this.toastPill.classList.add("show");
    if (this.toastTimeout !== null) {
      window.clearTimeout(this.toastTimeout);
    }
    this.toastTimeout = window.setTimeout(() => {
      this.toastPill.classList.remove("show");
    }, 1850);
  }

  public setHoverLabel(label: string | null): void {
    if (label) {
      this.hoverChip.textContent = `Click: ${label}`;
      this.hoverChip.classList.add("show");
    } else {
      this.hoverChip.classList.remove("show");
    }
  }

  public showGameOver(state: GameState, fired: boolean): void {
    let rank = "B-RANK: GOOD QUESTION PRO";
    let subtitle =
      "Mostly survived on good instincts, sticky notes, and Sam's panicked DMs.";
    if (fired) {
      rank = "CALLED INTO HR!";
      subtitle =
        "Greg just scheduled a mandatory 1-on-1 titled 'Quick Chat' with zero agenda.";
    } else if (state.stats.nailed >= state.totalRounds - 1 && state.suspicion <= 25) {
      rank = "S-RANK: VP OF NODDING";
      subtitle =
        "Nobody had a single clue you zoned out for 90 percent of the call. Instant raise!";
    } else if (state.stats.nailed >= Math.ceil(state.totalRounds * 0.66)) {
      rank = "A-RANK: MEETING NINJA";
      subtitle =
        "Crisp deductions under pressure! Brenda praised your 'proactive synergy'.";
    } else if (state.suspicion >= 70) {
      rank = "C-RANK: SUSPICIOUSLY QUIET";
      subtitle =
        "You survived, barely. Priya is definitely watching your Slack status tomorrow.";
    }

    this.gameoverBody.innerHTML = `
      <div class="rank-stamp ${fired ? "fired" : ""}">${rank}</div>
      <h2 class="modal-title">${fired ? "Call Ended Early!" : "Call Survived!"}</h2>
      <p class="modal-sub">${subtitle}</p>
      <div class="stats-grid">
        <div class="stat-box">
          <div class="stat-num">${state.score}</div>
          <div class="stat-lbl">Final Score</div>
        </div>
        <div class="stat-box">
          <div class="stat-num">${state.stats.nailed} / ${state.totalRounds}</div>
          <div class="stat-lbl">Nailed Answers</div>
        </div>
        <div class="stat-box">
          <div class="stat-num">${Math.round(state.suspicion)}%</div>
          <div class="stat-lbl">Final Suspicion</div>
        </div>
        <div class="stat-box">
          <div class="stat-num">${state.stats.bluffed}</div>
          <div class="stat-lbl">Bluffs Used</div>
        </div>
        <div class="stat-box">
          <div class="stat-num">${state.stats.coffeesDrunk}</div>
          <div class="stat-lbl">Coffees Slurped</div>
        </div>
        <div class="stat-box">
          <div class="stat-num">${state.stats.duckSqueaks}</div>
          <div class="stat-lbl">Duck Squeaks</div>
        </div>
      </div>
      <button class="primary-cta" id="restart-btn" type="button">Join Next Call</button>
    `;

    this.gameoverBody
      .querySelector("#restart-btn")!
      .addEventListener("click", () => this.actions.onRestartGame());
  }

  private escape(str: string): string {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
}
