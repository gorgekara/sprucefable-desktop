# SpruceFable · 1,000 simulated users in one hour

**Fix recovery and user control first.** When a request failed while a second message was being written, reloading lost one draft every time. A separate prompt check found that an old “don't ask” instruction could survive a direct request to ask first. The biggest opportunity for everyday usability is making existing commands discoverable in the user's own words.

The study ran on 24 December 2026 from **17:22:42 to 18:22:42 UTC**. The scheduled hour covered 700 developer profiles and 300 other profiles across 20 roles and five familiarity levels. Each of ten workflows ran 100 times, split evenly between Chromium and WebKit. The workload peaked at 2 concurrent sessions. Each session used a fresh browser context.

These are scripted checks over a local production build. The numbers apply to this workload. There were no human ratings or live model calls. [Method, limits and reproduction](METHOD.md) · [Raw session table](data/sessions.csv) · [Computed results](data/summary.json) · [Run log](data/progress.jsonl)

## What works well

| Behavior worth keeping | Measured result |
| --- | --- |
| Fast conversation restore | With no added latency, the newest row appeared at a median of 107 ms and p95 of 114 ms over 400 routine opens. Adding 120 ms to selected requests brought the median to 457 ms across the other 400. |
| Feedback during a send | The pending label appeared in a median of 12 ms and p95 of 16 ms across 200 sends. All 100 interrupted sends retried with an identical payload and a single visible message. Provider delivery was simulated. |
| Recovery from outages | All 100 project-list retries restored the conversation while optional services were pending. All 100 thread-switch failures kept users out of the wrong composer and preserved the original text. |
| Keyboard and motion in setup | All 100 setup runs kept keyboard focus inside the dialog, showed all four permission choices above the footer and reached the workspace offline. The logo animation was off in all 25 reduced-motion cases. |
| Draft and file safety | All 100 ordinary drafts survived reload. All 100 restored drafts with missing files blocked Enter and required an explicit choice before continuing. |
| Reading position | Loading 60 older messages moved the current reading position by at most 0.9 CSS pixels in 100 checks. |
| Useful anticipation | In 100 runs of the same clear follow-up example, the inspector quoted the outstanding payment test, kept the existing draft and sent nothing. |

All 1,000 scripted workflows met their in-session criteria. The script knew where to click and assisted with keyboard focus where needed. The following reload, discovery, precision and timing checks explain why a single completion percentage would be misleading.

## What went wrong

### 1. A failed request can cost the user a draft

Send a message, start another before the server replies, then reject the first. The app offers **Swap drafts** and both are accessible. Reloading lost the inactive one in **100 of 100** cases. Separate tests on both engines showed that swapping once reverses which text survives. Only the active text was present in draft storage.

[Before reload](data/recheck/before.png) · [After reload](data/recheck/after.png) · [Stored text checks](data/recheck/diagnostics.json) · [Draft handling](../../src/client/components/ChatCanvas.tsx#L949)

**Release criterion** — Persist both drafts per thread, including safe reminders for any files to reattach. Verify reload, switching, discard, retry and a second failure. Never resend on reopen without the user's choice.

### 2. A new instruction can conflict with a previous one

In a separate set of local prompt checks, **8 of 12** requests to resume asking after an earlier “don't ask” still produced a prompt instructing the model to proceed without questions. One example was “Ask me before making any changes.” All four quoted, neutral or negated cases also triggered that instruction, including “Do not decide for me. Ask first.” This demonstrates a conflicting instruction before dispatch. It does not show what a live model would do.

**Release criterion** — Let the latest explicit choice override earlier preferences. Exclude quotes and negation. Display the active choice and make it reversible. [Prompt cases](data/precision.json) · [Routing logic](../../src/server/experts/router.ts#L164) · [Prompt assembly](../../src/server/experts/router.ts#L1027)

### 3. Users have to guess the application's vocabulary

The palette opened in a median of 40 ms and placed the exact display name first in 1,000 of 1,000 control lookups. Across first attempts, **365 of 1,000** ranked the intended command first and **400** included it anywhere. 595 had zero runnable results. A scripted alternate phrase recovered 308 additional misses.

| Search style | Distinct phrases with the target | Sessions with the target | Example |
| --- | ---: | ---: | --- |
| Product vocabulary | 40 / 40 | 200 / 200 | “git checkpoints” matched rewind |
| Related keyword | 29 / 40 | 145 / 200 | “theme” ranked settings above the theme switch |
| Everyday wording | 6 / 40 | 30 / 200 | “open my folder” matched, “change AI” missed |
| Description of a goal | 1 / 40 | 5 / 200 | “what did I spend here” returned no results |
| Typo | 4 / 40 | 20 / 200 | “expotr” produced a text hint |

Every phrase ran five times. Each phrase returned the same target rank across all five runs. No goal description placed the intended command first. Developer profiles found the intended action in 281 of 700 attempts and other profiles in 119 of 300. Those differences reflect the assigned wording. They cannot establish a difference in ability or satisfaction between professions.

A [separate spelling check](data/recheck/diagnostics.json) recovered **26 more of 40 typo cases** by retyping the suggested word. Of those 26, 23 placed the target first. The app already knows many of the corrections. Turn each hint into a focusable suggestion that updates the query without executing anything. For phrases like “what did I spend here,” offer the likely action alongside a short explanation of its scope. Validate future changes with new wording held out from development.

[Empty cost search](data/recheck/cost.png) · [Spelling hint](data/recheck/hint.png) · [Search ranking](../../src/client/components/CommandPalette.tsx#L610)

### 4. Find can report a match long before the user can read it

| 1,000-message threads | Sessions | Match count, median | Message visible, median | Message visible, p95 |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 23 | 230 ms | 1609 ms | 1691 ms |
| WebKit | 27 | 315 ms | 513 ms | 567 ms |

All 50 long threads opened with 60 messages and retained all 1,000 after closing search. Median page element count grew from 1,762 to 24,796. The median longest frame gap during these searches was 371 ms. All 25 reduced-motion searches still requested smooth scrolling.

A [paired experiment](data/motion.json) changed only the scroll to an instant jump inside disposable tabs. With reduced motion on, median time to a visible match fell from **1,535 to 138 ms** in Chromium and **385 to 226 ms** in WebKit, using nearest ranks and eight pairs per engine. This isolates a practical motion improvement. It leaves the cost of loading all messages unresolved.

Use an instant jump for reduced motion and distant matches. Highlight the destination briefly without moving the whole transcript. Search the thread on the server, load a window around the hit and offer **Back to reading position**. [History requests](../../src/client/App.tsx#L2861) · [Scrolling](../../src/client/components/ChatCanvas.tsx#L1685)

### 5. The skip control depends on the browser

In the draft task, Tab reached **Skip to composer** on 50 of 50 Chromium sessions. In 50 of 50 WebKit sessions it reached **Resize left sidebar** instead. The script then focused the skip button directly. An explicit zero tab index on the button made Tab work in an isolated WebKit check. Option-Tab also worked. Verify the result in the native app with system keyboard navigation on and off. [Keyboard checks](data/keyboard.json) · [Skip control](../../src/client/App.tsx#L4925)

## What is missing

| Priority | User need | Proposed experience |
| --- | --- | --- |
| First | Keep my work and respect a change of mind | A thread outbox with recovery after restart, plus a visible, reversible “Ask before proceeding” choice. |
| Next | Help me find the right action | Selectable spelling corrections, plain-language suggestions and previews of which project or thread an action affects. |
| Next | Get me to the right passage immediately | A lightweight result list, direct jumps, context around each result and a one-step return to the previous position. |
| Next | Notice what is genuinely unfinished | Show the supporting sentence or failed check, recognize later resolutions and let the user dismiss stale suggestions. |
| Validate with people | See where new users hesitate or feel surprised | Observe first-time and experienced participants opening a project, recovering a rejected send and finding a cost without supplying command names. Include native keyboard and screen-reader use. |

The follow-up opportunity comes from [20 additional prose examples](data/precision.json). The inspector caught 4 of 10 outstanding issues and flagged 5 of 10 resolved or neutral replies. It offered follow-up on “No next steps are required” but overlooked “Waiting for your approval before going ahead.” These examples expose limits of [the text heuristic](../../src/client/lib/threadEvidence.ts). Treat them as regression cases. They are too small and deliberately challenging to estimate real-world accuracy.
