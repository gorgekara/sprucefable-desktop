import "./style.css";
import { SoundEngine } from "./audio/soundEngine";
import { COWORKERS, pickMeetingScenarios } from "./data/scenarios";
import { InteractivePropId } from "./scene/deskProps";
import { OfficeScene } from "./scene/OfficeScene";
import {
  AnswerChoice,
  CameraTarget,
  CoworkerId,
  GameState,
  MeetingScenario,
} from "./types";
import { HudController } from "./ui/hudController";

class BoringCallGame {
  private readonly sound = new SoundEngine();
  private readonly scene: OfficeScene;
  private readonly hud: HudController;

  private scenarios: MeetingScenario[] = [];
  private currentShuffledAnswers: AnswerChoice[] = [];
  private state: GameState;

  private callElapsedSec = 0;
  private lastTickTime = performance.now();
  private rambleBeatIndex = 0;
  private rambleBeatTimerMs = 0;
  private gibberishCooldownMs = 0;
  private lastSecondTick = -1;
  private freezeRemainingSec = 0;
  private reactionTimerSec = 0;
  private lastSpokenGarbled = true;
  private phoneBuzzScheduled = false;

  constructor() {
    this.state = this.createInitialState();

    const canvasRoot = document.getElementById("canvas-root")!;
    const uiRoot = document.getElementById("ui-root")!;

    this.scene = new OfficeScene(canvasRoot, {
      onPropClick: (id) => this.handlePropClick(id),
      onHoverChange: (label) => this.hud.setHoverLabel(label),
    });

    this.hud = new HudController(uiRoot, {
      onStartGame: () => this.startNewCall(),
      onRestartGame: () => this.startNewCall(),
      onToggleMicMute: () => this.toggleMicMute(),
      onToggleSfxMute: () => this.toggleSfxMute(),
      onSelectCamera: (t) => this.selectCameraTarget(t),
      onPickAnswer: (c) => this.submitAnswer(c),
      onUseFreeze: () => this.useFakeLag(),
      onUseBuyTime: () => this.useBuyTime(),
      onSipCoffeeClick: () => this.sipCoffee(),
    });

    window.addEventListener("keydown", this.handleKeyDown);
    this.hud.syncState(this.state, 0, null);
    this.loop();
  }

  private createInitialState(): GameState {
    return {
      phase: "title",
      roundIndex: 0,
      totalRounds: 6,
      score: 0,
      suspicion: 15,
      alertness: 38,
      isMuted: false,
      sfxMuted: false,
      isFrozen: false,
      freezeCharges: 2,
      buyTimeCharges: 2,
      buyTimeUsedThisRound: false,
      bluffsUsed: 0,
      activeTarget: "desk",
      timeRemaining: 20,
      timeMax: 20,
      phoneUnread: false,
      inspectedClues: {
        sticky: false,
        phone: false,
        notebook: false,
      },
      stats: {
        nailed: 0,
        bluffed: 0,
        bombed: 0,
        timedOut: 0,
        coffeesDrunk: 0,
        duckSqueaks: 0,
        caughtOnMute: 0,
        stallsUsed: 0,
        streak: 0,
        bestStreak: 0,
      },
    };
  }

  private getCurrentScenario(): MeetingScenario | null {
    return this.scenarios[this.state.roundIndex] ?? null;
  }

  private startNewCall(): void {
    this.sound.unlock();
    this.sound.playJoinChime();

    this.scenarios = pickMeetingScenarios(6);
    const prevSfxMuted = this.state.sfxMuted;
    this.state = this.createInitialState();
    this.state.sfxMuted = prevSfxMuted;
    this.state.totalRounds = this.scenarios.length;
    this.callElapsedSec = 0;

    this.beginRound(0);
  }

  private beginRound(index: number): void {
    this.state.roundIndex = index;
    const scenario = this.getCurrentScenario();
    if (!scenario) {
      this.finishCall(false);
      return;
    }

    this.state.phase = "ramble";
    this.state.alertness = Math.max(25, this.state.alertness - 25);
    this.state.isFrozen = false;
    this.freezeRemainingSec = 0;
    this.state.buyTimeUsedThisRound = false;
    this.state.phoneUnread = false;
    this.phoneBuzzScheduled = false;
    this.state.inspectedClues = { sticky: false, phone: false, notebook: false };
    this.state.activeTarget = "desk";

    this.scene.updateScenarioClues(scenario);
    this.scene.setCameraTarget("desk");
    this.scene.setAllMoods("idle");
    this.scene.setWebcamStatus("live");
    this.scene.setPanicLevel(0);
    this.scene.setPhoneUnread(false);
    this.scene.setClueAttention(false);

    this.rambleBeatIndex = 0;
    this.rambleBeatTimerMs = 0;
    this.enterRambleBeat(0);
    this.hud.syncState(this.state, this.callElapsedSec, scenario);
  }

  private enterRambleBeat(beatIdx: number): void {
    const scenario = this.getCurrentScenario();
    if (!scenario) return;
    const beat = scenario.ramble[beatIdx];
    if (!beat) {
      this.enterQuestionPhase();
      return;
    }

    this.rambleBeatIndex = beatIdx;
    this.rambleBeatTimerMs = beat.durationMs;
    this.gibberishCooldownMs = 0;

    this.scene.setAllMoods("idle");
    this.scene.setActiveSpeaker(beat.speaker);

    const clear = this.state.alertness >= 65;
    this.lastSpokenGarbled = !clear;
    this.hud.showRambleLine(
      beat.speaker,
      clear ? beat.clearText : beat.garbledText,
      !clear
    );
  }

  private enterQuestionPhase(): void {
    const scenario = this.getCurrentScenario();
    if (!scenario) return;

    this.state.phase = "question";
    this.state.timeMax = scenario.timerSeconds;
    this.state.timeRemaining = scenario.timerSeconds;
    this.lastSecondTick = Math.ceil(scenario.timerSeconds);
    this.state.activeTarget = "spotlight";
    this.state.phoneUnread = true;

    // Shuffle answer choices each round
    this.currentShuffledAnswers = [...scenario.answers];
    for (let i = this.currentShuffledAnswers.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.currentShuffledAnswers[i], this.currentShuffledAnswers[j]] = [
        this.currentShuffledAnswers[j],
        this.currentShuffledAnswers[i],
      ];
    }

    // Dramatic 3D camera zoom + shake + coworkers staring right at you!
    this.scene.setBoredomLevel(0);
    this.scene.setCameraTarget("spotlight");
    this.scene.triggerShake(0.14, 0.36);
    this.scene.setAllMoods("staring");
    this.scene.setActiveSpeaker(scenario.asker);
    this.scene.setWebcamStatus("panic");
    this.scene.setClueAttention(true);
    this.scene.showCoworkerPop(scenario.asker, "ALEX?!", "#FF6B4A", 1.8);

    this.sound.playSpotlightAlert();
    this.hud.flashSpotlight(`${COWORKERS[scenario.asker].name.toUpperCase()} CALLED ON YOU!`);
    this.hud.showQuestion(scenario, this.currentShuffledAnswers);

    // Schedule Sam's frantic phone DM buzz 0.9s into the question!
    this.phoneBuzzScheduled = true;
    window.setTimeout(() => {
      if (this.state.phase === "question" && this.phoneBuzzScheduled) {
        this.phoneBuzzScheduled = false;
        this.scene.triggerPhoneBuzz(true);
        this.sound.playPhoneBuzz();
        this.hud.showToast("Phone buzzed! Sam sent a DM!");
      }
    }, 850);

    this.hud.syncState(this.state, this.callElapsedSec, scenario);
  }

  private submitAnswer(choice: AnswerChoice): void {
    if (this.state.phase !== "question") return;
    const scenario = this.getCurrentScenario();
    if (!scenario) return;

    this.phoneBuzzScheduled = false;
    this.state.isFrozen = false;
    this.freezeRemainingSec = 0;
    this.state.activeTarget = "desk";
    this.scene.setCameraTarget("desk");
    this.scene.setClueAttention(false);
    this.scene.setPanicLevel(0);
    this.scene.setWebcamStatus("live");

    // Funny "Oops, you were on mute!" gag (auto-unmutes cleanly)
    let mutePenaltyNote = "";
    if (this.state.isMuted) {
      this.state.isMuted = false;
      this.state.stats.caughtOnMute += 1;
      mutePenaltyNote = " (Oops, you were muted for a sec!)";
      this.hud.showToast("You were on mute! Auto-unmuted!");
    }

    let effectiveOutcome: "correct" | "bluff" | "wrong" = choice.kind;
    let reactionLine = choice.reactionLine;
    let detail = "";

    if (choice.kind === "correct") {
      this.state.stats.nailed += 1;
      this.state.stats.streak += 1;
      this.state.stats.bestStreak = Math.max(
        this.state.stats.bestStreak,
        this.state.stats.streak
      );
      const speedBonus = Math.round(this.state.timeRemaining * 12);
      const streakBonus = (this.state.stats.streak - 1) * 50;
      const points = 250 + speedBonus + streakBonus;
      this.state.score += points;
      this.state.suspicion = Math.max(0, this.state.suspicion - 15);
      detail = `+${points} pts! Suspicion -15%.${mutePenaltyNote}`;

      this.scene.setAllMoods("happy");
      this.scene.setActiveSpeaker(choice.reactionSpeaker);
      this.scene.showCoworkerPop(choice.reactionSpeaker, "NICE!", "#34D399", 2.0);
      this.scene.spawnConfettiBurst();
      this.sound.playOutcome("correct");
    } else if (choice.kind === "bluff") {
      this.state.bluffsUsed += 1;
      this.state.stats.bluffed += 1;

      if (this.state.bluffsUsed >= 3) {
        // Bluff fatigue! Too many corporate dodges backfires!
        effectiveOutcome = "wrong";
        reactionLine =
          choice.bluffBackfireLine ??
          "Alex, that is your third corporate dodge today! Answer the question!";
        this.state.stats.streak = 0;
        this.state.suspicion = Math.min(100, this.state.suspicion + 25);
        detail = `Bluff backfired! Suspicion +25%.${mutePenaltyNote}`;
        this.scene.setAllMoods("suspicious");
        this.scene.setCoworkerMood(choice.reactionSpeaker, "shocked");
        this.scene.setActiveSpeaker(choice.reactionSpeaker);
        this.scene.showCoworkerPop(choice.reactionSpeaker, "SUS!!", "#FF6B4A", 2.0);
        this.scene.triggerShake(0.11, 0.25);
        this.sound.playOutcome("wrong");
      } else {
        this.state.score += 90;
        this.state.suspicion = Math.min(100, this.state.suspicion + 8);
        detail = `+90 pts. Worked this time, but do not spam bluffs! (+8% Suspicion)${mutePenaltyNote}`;
        this.scene.setAllMoods("suspicious");
        this.scene.setActiveSpeaker(choice.reactionSpeaker);
        this.scene.showCoworkerPop(choice.reactionSpeaker, "HMM...", "#FFD166", 1.8);
        this.sound.playOutcome("bluff");
      }
    } else {
      this.state.stats.bombed += 1;
      this.state.stats.streak = 0;
      this.state.suspicion = Math.min(100, this.state.suspicion + 30);
      detail = `Total miss! Suspicion +30%.${mutePenaltyNote}`;
      this.scene.setAllMoods("shocked");
      this.scene.setActiveSpeaker(choice.reactionSpeaker);
      this.scene.showCoworkerPop(choice.reactionSpeaker, "WHAT?!", "#FF6B4A", 2.0);
      this.scene.triggerShake(0.16, 0.35);
      this.sound.playOutcome("wrong");
    }

    this.state.phase = "reaction";
    this.reactionTimerSec = 3.1;
    this.hud.showReaction(
      choice.reactionSpeaker,
      reactionLine,
      effectiveOutcome,
      detail
    );
    this.hud.syncState(this.state, this.callElapsedSec, scenario);
  }

  private handleTimeout(): void {
    const scenario = this.getCurrentScenario();
    if (!scenario) return;

    this.phoneBuzzScheduled = false;
    this.state.phase = "reaction";
    this.state.stats.timedOut += 1;
    this.state.stats.streak = 0;
    this.state.suspicion = Math.min(100, this.state.suspicion + 35);
    this.state.activeTarget = "desk";

    this.scene.setCameraTarget("desk");
    this.scene.setClueAttention(false);
    this.scene.setPanicLevel(0);
    this.scene.setAllMoods("suspicious");
    this.scene.setCoworkerMood(scenario.asker, "shocked");
    this.scene.setActiveSpeaker(scenario.asker);
    this.scene.showCoworkerPop(scenario.asker, "HELLO?!", "#FF6B4A", 2.0);
    this.scene.triggerShake(0.15, 0.35);
    this.sound.playOutcome("timeout");

    this.reactionTimerSec = 3.2;
    this.hud.showReaction(
      scenario.asker,
      "Uh... Alex? Awkward silence much? Are you even at your desk?!",
      "wrong",
      "Time ran out! Suspicion +35%."
    );
    this.hud.syncState(this.state, this.callElapsedSec, scenario);
  }

  private finishCall(fired: boolean): void {
    this.state.phase = "gameover";
    this.state.activeTarget = "desk";
    this.scene.setCameraTarget("desk");
    this.scene.setClueAttention(false);
    this.scene.setPanicLevel(0);
    this.scene.setBoredomLevel(0);
    this.scene.setActiveSpeaker(null);
    this.scene.setAllMoods(fired ? "shocked" : "happy");
    if (!fired) {
      this.scene.spawnConfettiBurst();
    }
    this.hud.hideSpeechBubble();
    this.hud.showGameOver(this.state, fired);
    this.hud.syncState(this.state, this.callElapsedSec, null);
  }

  private handlePropClick(id: InteractivePropId): void {
    if (this.state.phase === "title" || this.state.phase === "gameover") {
      // Allow fun desk toy clicks even on title screen!
      if (id === "duck") {
        this.sound.unlock();
        this.squeakDuck();
      } else if (id === "lamp") {
        this.sound.unlock();
        this.toggleLamp();
      }
      return;
    }

    if (id === "coffee") {
      this.sipCoffee();
    } else if (id === "duck") {
      this.squeakDuck();
    } else if (id === "lamp") {
      this.toggleLamp();
    } else if (id === "stickies") {
      this.selectCameraTarget(
        this.state.activeTarget === "stickies" ? "desk" : "stickies"
      );
    } else if (id === "phone") {
      this.selectCameraTarget(
        this.state.activeTarget === "phone" ? "desk" : "phone"
      );
    } else if (id === "notebook") {
      this.selectCameraTarget(
        this.state.activeTarget === "notebook" ? "desk" : "notebook"
      );
    }
  }

  private selectCameraTarget(target: CameraTarget): void {
    if (this.state.phase === "title" || this.state.phase === "gameover") return;

    // Clicking the already-open clue snaps back to call
    const resolved: CameraTarget =
      target === this.state.activeTarget && target !== "desk"
        ? this.state.phase === "question"
          ? "spotlight"
          : "desk"
        : target === "desk" && this.state.phase === "question"
          ? "spotlight"
          : target;

    this.state.activeTarget = resolved;
    this.scene.setCameraTarget(resolved);

    if (resolved === "phone") {
      this.state.phoneUnread = false;
      this.state.inspectedClues.phone = true;
      this.scene.setPhoneUnread(false);
      this.sound.playPaperFlip();
    } else if (resolved === "notebook") {
      this.state.inspectedClues.notebook = true;
      this.sound.playPaperFlip();
    } else if (resolved === "stickies") {
      this.state.inspectedClues.sticky = true;
      this.sound.playPaperFlip();
    }

    this.hud.syncState(
      this.state,
      this.callElapsedSec,
      this.getCurrentScenario()
    );
  }

  private sipCoffee(): void {
    this.sound.unlock();
    this.sound.playSlurp();
    this.scene.triggerCoffeeSlurp();
    this.state.stats.coffeesDrunk += 1;
    this.state.alertness = 100;

    if (this.state.phase === "ramble") {
      const scenario = this.getCurrentScenario();
      const beat = scenario?.ramble[this.rambleBeatIndex];
      if (beat) {
        this.lastSpokenGarbled = false;
        this.hud.showRambleLine(beat.speaker, beat.clearText, false);
      }
      this.hud.showToast("SLURP! Focus restored, audio un-garbled!");
    } else {
      this.hud.showToast("SLURP! Liquid courage!");
    }

    if (!this.state.isMuted && this.state.phase === "ramble") {
      // Coworker notices loud slurp if unmuted!
      this.scene.showCoworkerPop("greg", "LOUD SIP!", "#FFD166", 1.2);
    }
    this.hud.syncState(
      this.state,
      this.callElapsedSec,
      this.getCurrentScenario()
    );
  }

  private squeakDuck(): void {
    this.sound.unlock();
    this.sound.playDuckSqueak();
    this.scene.triggerDuckSqueak();
    this.state.stats.duckSqueaks += 1;

    if (
      !this.state.isMuted &&
      (this.state.phase === "ramble" || this.state.phase === "question")
    ) {
      const ids: CoworkerId[] = ["brenda", "chad", "priya", "greg"];
      const who = ids[Math.floor(Math.random() * ids.length)];
      this.scene.showCoworkerPop(who, "A DUCK?!", "#FFD166", 1.4);
      this.hud.showToast("SQUEAK! Oops, your mic is LIVE!");
    } else {
      this.hud.showToast("SQUEAK! Stress relief achieved.");
    }
  }

  private toggleLamp(): void {
    this.sound.playLampClick();
    const isOn = this.scene.toggleLamp();
    this.hud.showToast(isOn ? "Desk lamp ON" : "Cozy dark desk mode");
  }

  private toggleMicMute(): void {
    this.state.isMuted = !this.state.isMuted;
    this.sound.playMuteBlip(this.state.isMuted);
    this.hud.showToast(
      this.state.isMuted
        ? "Mic MUTED (safe to squeak duck!)"
        : "Mic LIVE (coworkers can hear you!)"
    );
    this.hud.syncState(
      this.state,
      this.callElapsedSec,
      this.getCurrentScenario()
    );
  }

  private toggleSfxMute(): void {
    this.state.sfxMuted = !this.state.sfxMuted;
    this.sound.setMuted(this.state.sfxMuted);
    this.hud.syncState(
      this.state,
      this.callElapsedSec,
      this.getCurrentScenario()
    );
  }

  private useFakeLag(): void {
    if (
      this.state.phase !== "question" ||
      this.state.freezeCharges <= 0 ||
      this.state.isFrozen
    ) {
      return;
    }
    this.state.freezeCharges -= 1;
    this.state.stats.stallsUsed += 1;
    this.state.isFrozen = true;
    this.freezeRemainingSec = 6.0;

    this.sound.playFreezeGlitch();
    this.scene.setWebcamStatus("frozen");
    this.scene.showCoworkerPop("chad", "U FROZE!", "#38BDF8", 2.0);
    this.hud.showToast("Bzzzt! Faked bad Wi-Fi! Timer paused 6s!");
    this.hud.syncState(
      this.state,
      this.callElapsedSec,
      this.getCurrentScenario()
    );
  }

  private useBuyTime(): void {
    if (
      this.state.phase !== "question" ||
      this.state.buyTimeCharges <= 0 ||
      this.state.buyTimeUsedThisRound
    ) {
      return;
    }
    const scenario = this.getCurrentScenario();
    if (!scenario) return;

    this.state.buyTimeCharges -= 1;
    this.state.stats.stallsUsed += 1;
    this.state.buyTimeUsedThisRound = true;
    this.state.timeRemaining = Math.min(
      this.state.timeMax + 4,
      this.state.timeRemaining + 4.5
    );

    this.sound.playGibberishSyllable(scenario.followUpHint.speaker, true);
    this.scene.showCoworkerPop(scenario.followUpHint.speaker, "HINT!", "#34D399", 2.0);
    this.hud.showFollowUpHint(
      scenario.followUpHint.speaker,
      scenario.followUpHint.text
    );
    this.hud.showToast("'Great question, pulling that up...' (+4.5s + Hint!)");
    this.hud.syncState(this.state, this.callElapsedSec, scenario);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.state.phase === "title" && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      this.startNewCall();
      return;
    }
    if (this.state.phase === "title" || this.state.phase === "gameover") return;

    if (e.key === "1") {
      this.selectCameraTarget("notebook");
    } else if (e.key === "2") {
      this.selectCameraTarget("stickies");
    } else if (e.key === "3") {
      this.selectCameraTarget("phone");
    } else if (e.key === "Escape" || e.key === " ") {
      if (
        this.state.activeTarget === "notebook" ||
        this.state.activeTarget === "stickies" ||
        this.state.activeTarget === "phone"
      ) {
        e.preventDefault();
        this.selectCameraTarget("desk");
      }
    } else if (e.key.toLowerCase() === "m") {
      this.toggleMicMute();
    } else if (e.key.toLowerCase() === "c") {
      this.sipCoffee();
    } else if (
      this.state.phase === "question" &&
      this.state.activeTarget === "spotlight"
    ) {
      const map: Record<string, number> = { a: 0, b: 1, c: 2, d: 3 };
      const idx = map[e.key.toLowerCase()];
      if (idx !== undefined && this.currentShuffledAnswers[idx]) {
        this.submitAnswer(this.currentShuffledAnswers[idx]);
      }
    }
  };

  private loop = (): void => {
    requestAnimationFrame(this.loop);

    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastTickTime) / 1000);
    this.lastTickTime = now;

    if (this.state.phase === "title" || this.state.phase === "gameover") {
      return;
    }

    this.callElapsedSec += dt;
    const scenario = this.getCurrentScenario();

    if (this.state.phase === "ramble" && scenario) {
      // Boredom slowly rises during the ramble!
      this.state.alertness = Math.max(12, this.state.alertness - dt * 11);
      const boredom = Math.max(0, (70 - this.state.alertness) / 70);
      this.scene.setBoredomLevel(boredom);

      const beat = scenario.ramble[this.rambleBeatIndex];
      if (beat) {
        // Play cartoon gibberish voice syllables while coworker talks
        this.gibberishCooldownMs -= dt * 1000;
        if (this.gibberishCooldownMs <= 0) {
          this.sound.playGibberishSyllable(beat.speaker, false);
          this.scene.pulseSpeaker(beat.speaker);
          this.gibberishCooldownMs = 130 + Math.random() * 110;
        }

        // If player just crossed back into zoned-out territory, re-garble text!
        const shouldGarble = this.state.alertness < 65;
        if (shouldGarble !== this.lastSpokenGarbled) {
          this.lastSpokenGarbled = shouldGarble;
          this.hud.showRambleLine(
            beat.speaker,
            shouldGarble ? beat.garbledText : beat.clearText,
            shouldGarble
          );
        }

        this.rambleBeatTimerMs -= dt * 1000;
        if (this.rambleBeatTimerMs <= 0) {
          this.enterRambleBeat(this.rambleBeatIndex + 1);
        }
      }

      this.hud.syncState(this.state, this.callElapsedSec, scenario);
    } else if (this.state.phase === "question" && scenario) {
      if (this.state.isFrozen) {
        this.freezeRemainingSec -= dt;
        if (this.freezeRemainingSec <= 0) {
          this.state.isFrozen = false;
          this.scene.setWebcamStatus("panic");
          this.hud.showToast("Connection restored! Answer quick!");
        }
      } else {
        this.state.timeRemaining = Math.max(0, this.state.timeRemaining - dt);
        const urgency =
          this.state.timeRemaining <= 6
            ? 1 - this.state.timeRemaining / 6
            : 0;
        this.scene.setPanicLevel(urgency);

        const secCeil = Math.ceil(this.state.timeRemaining);
        if (secCeil !== this.lastSecondTick && secCeil > 0 && secCeil <= 6) {
          this.lastSecondTick = secCeil;
          this.sound.playTick(secCeil <= 3);
        }

        if (this.state.timeRemaining <= 0) {
          this.handleTimeout();
        }
      }

      this.hud.syncState(this.state, this.callElapsedSec, scenario);
    } else if (this.state.phase === "reaction") {
      this.reactionTimerSec -= dt;
      if (this.reactionTimerSec <= 0) {
        if (this.state.suspicion >= 100) {
          this.finishCall(true);
        } else if (this.state.roundIndex + 1 >= this.state.totalRounds) {
          this.finishCall(false);
        } else {
          this.beginRound(this.state.roundIndex + 1);
        }
      } else {
        this.hud.syncState(this.state, this.callElapsedSec, scenario);
      }
    }
  };
}

new BoringCallGame();
