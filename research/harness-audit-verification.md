# SpruceFable harness verification

The eight release blockers were F2, F3, F22, F23, F25, F26, F27 and F28. Regression tests use disposable workspaces, fake providers and loopback servers.

## Release blockers

| Finding | Behavior | Regression coverage |
| --- | --- | --- |
| F2 | Shift+Tab moves backward. Choosing Full access requires confirmation. Draft choices leave new-chat defaults alone. | composer |
| F3 | Only a focused approval card handles one-time keyboard decisions. A thread-wide grant needs a separate confirmation. | composer |
| F22 | Moving a thread preserves its checkout. Permanent deletion and purge guard attached worktrees. Explicit removal checks for staged, unstaged, untracked and ignored work. | gitSafety |
| F23 | Dispatch and restore validate the original checkout, branch and subdirectory. Missing worktrees offer Locate, Recreate or Detach. | gitSafety, qaSafety |
| F25 | Compaction writes model context separately. Original messages, search results, attachments and checkpoint references survive. Rewinding past the boundary invalidates the summary. | contextHistory, turnSafety |
| F26 | Stop invalidates the current run and signals provider startup. Late results cannot resume streaming or drain the queue. | turnSafety |
| F27 | Recording requires an affirmative request or an opted-in eligible change. Refusals override recording intent. | qaSafety |
| F28 | Child tasks inherit permission limits. QA surfaces new requests and refuses recording in advisory modes. | qaSafety, turnSafety |

## Other findings

| Finding | Behavior | Main check |
| --- | --- | --- |
| F1 | The composer offers recovery for the selected provider. The inspector separates connection status and idle state. | composer, workspace |
| F4 | Display, submission and retry use the selected provider and model. Unavailable destinations require an explicit choice. | composer, turnSafety |
| F5 | Setup names the effect of Full access and identifies the scope of defaults. | discovery |
| F6 | A native modal makes the background inert, moves focus into setup, cycles visible controls and restores focus on close. | workspace |
| F7 | Skip to composer and the command palette provide direct keyboard access. | workspace, paletteRecovery |
| F8 | Setup prioritizes detected providers and offers an explicit offline path. | workspace, discovery |
| F9 | Failed loads keep the composer unavailable and display Retry. Switching away supersedes pending loads. | workspace |
| F10 | The inspector quotes a likely unresolved issue or failed command from the latest reply. View source and Draft follow-up keep the user in control. Project handoff has its own label. | contextHistory, workspace |
| F11 | The Experts picker previews locally matched playbooks and their reasons separately from permissions. | expertPreview, composer |
| F12 | Dismissible first-message hints teach slash commands, mentions and the palette. | composer |
| F13 | Changes pins the relevant excerpt and a link back to the message on narrow windows. | workspace |
| F14 | A pending message appears immediately. A client ID follows thread creation, sending and retry. SQLite stores a fingerprint and receipt IDs to prevent duplicate dispatch. | contextHistory, turnSafety, workspace |
| F15 | All four permission choices fit above the setup footer at 960 × 640. | workspace |
| F16 | The commit shortcut and file count appear with the action. | workspace |
| F17 | Restore requests 60 messages. Older pages retain a scroll anchor. Search, rewind, cost and jump requests can load the full history on demand. | contextHistory, workspace |
| F18 | Setup accepts input immediately. A 260 ms inline logo animation respects reduced motion. The full intro remains available for replay. | workspace |
| F19 | Sidebar shortcuts use the full muted color at 11.5 px. | themeContrast, workspace |
| F20 | Message timestamps use the full muted color at 11.5 px. | themeContrast, workspace |
| F21 | A 2 px keyboard outline uses the control text color. Tests check selected-row contrast across 14 presets. | themeContrast, workspace |
| F24 | Restore starts with no files selected. A preview, drift check and durable safety snapshot precede writes. Restore history remains available after the notification expires. | gitSafety, restoreDialog |
| F29 | Settings → Providers controls access per project for chat and helpers. Disabling both keeps future project requests offline. Helper failure no longer sends the request to another account. | turnSafety, workspace |
| F30 | Review requests avoid speculative implementation steps. Suggestions are labeled as proposals and give way to observed activity. | turnPlan, checklistEvidence |
| F31 | Tool IDs link evidence to steps. Failures stay visible. Unverified, skipped and completed work remain distinct. Unknown progress has no fabricated percentage. | turnPlan, checklistEvidence |
| F32 | QA uses the configured loopback origin. Test and recording outcomes are independent. | qaSafety |
| F33 | Restoring the selected conversation proceeds while voice, forum and other secondary requests are outstanding. | workspace |
| F34 | A failed project listing displays persistent recovery instead of an empty-folder prompt. | workspace |
| F35 | Drafts retain attachment basenames. After reload, users reattach files or explicitly continue without them. | composer |
| F36 | Default and production test commands run the same suite. React fixtures drain outstanding work before removing the DOM. | Both full suites |

## Checks and measurements

Run `npm run typecheck`, `npm run build`, `npm test` and `npm run test:production`. The two test modes each passed 140 tests. Install the browser binaries with `npx playwright install chromium webkit` on a fresh machine. `npm run test:ui` builds the client and runs [the browser fixture](../tests/browser/workspace.test.ts) in both engines. Both passed.

A separate warm-server timing run used the production client and server, a disposable SQLite database, a 960 × 640 viewport and 1,000 short alternating messages. The timer ran from navigation until two animation frames after the last visible message mounted. Each engine had 30 measured runs per condition after warm-up, alternating normal requests and a 1,250 ms delay on voice and forum requests.

| Browser | Normal median | Normal p95 | Delayed median | Delayed p95 |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 74 ms | 77 ms | 74 ms | 79 ms |
| WebKit | 78 ms | 95 ms | 78 ms | 94 ms |

The initial feed mounted 60 rows in both engines. The browser regression fixture measured less than one CSS pixel of shift when prepending 60 more. Large attachments, native app launch and first-token latency require separate measurements.

## Limits and operational choices

- The tests use provider doubles. Real sign-in, model output, actual screen recording, VoiceOver and a signed macOS app still need a live pass.
- The project allowlist applies to future dispatches. Stop cannot reverse an operation already performed by an external process. Automatic QA recording starts disabled until explicitly enabled.
- Legacy checkpoints without verifiable identity are blocked. Restore locks coordinate this server's operations. Other applications can still change files. Retained history and pinned backups use additional disk space.
- Follow-up extraction and recording detection use conservative English patterns. A routing preview is a local prediction. A completed check describes the recorded run. Later external edits can make it stale.
- Full-history operations can materialize the entire thread. The production client still triggers Vite’s large-chunk warning.
