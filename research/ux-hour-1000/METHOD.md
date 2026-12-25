# How to read and repeat this study

The question was how SpruceFable handles common tasks, interruptions and different ways of asking for the same thing. This is an automated usability and reliability study. People did not participate. The study cannot measure sentiment, aesthetic preference, retention, actual typing time, popularity of a feature or the likelihood of a problem in production.

## Design

[The seeded plan](profiles.mjs) crosses 20 occupational profiles with five levels of familiarity and ten tasks. Each combination runs once. Every workflow has 70 developer profiles and 30 other profiles. Each browser engine has 500 sessions. Each familiarity group has 200. A profile starts in a fresh Playwright context with its own browser storage.

- The 14 developer roles span frontend, backend, full stack, mobile, embedded, game, data engineering, machine learning, infrastructure, test automation, desktop, developer tools, database and platform work.
- The remaining six roles cover design, product, technical writing, operations, education and business ownership.
- Roles supply a balanced coverage plan and identify the drafts. The scripts do not model individual psychology. A person with a different job can receive the same task and wording. Familiarity affects the scripted rephrase and use of the Find shortcut. It does not impose a success probability.
- Each task has 20 sessions at each of 800 × 540, 960 × 640, 1100 × 700, 1280 × 720 and 1440 × 900 CSS pixels. There are 25 reduced-motion sessions and 50 light-mode sessions per task. Half of each task adds 120 ms per selected project, provider, thread-list and thread read. The fixture injects this delay independently for each selected request.
- Each session starts about 3.6 seconds after the previous one, with a concurrency limit of three. The final start is scheduled six seconds before the hour ends. The runner waits for every context to finish and for the full hour on a monotonic clock. [Minute samples](data/progress.jsonl) and [run metadata](data/meta.json) record the actual timing. This measures a stream of independent sessions. It does not represent 1,000 simultaneous connections or an hour of activity per person.

## What ran

A frozen production client built from the working tree ran against an isolated local Express server and disposable SQLite database. The revision in the metadata identifies the base commit. The working tree included uncommitted app changes. The metadata hashes the built JavaScript so a rerun can identify differing bundles.

[The fixture](fixture.mjs) uses the app’s real project and thread lists, message pagination and global search against four synthetic threads. The three populated threads contain 12, 120 and 1,000 short alternating messages. Each includes an early unique reference and the same final reply. Setup runs over a seeded project with a signed-out provider. It is not a complete first installation. Optional services, Git changes, providers, message submissions and failures are controlled fixtures. Unrelated API endpoints return a fixture error. WebSockets are intercepted, external page requests are blocked and no paid model calls or real file changes are involved.

The [journey scripts](journey.mjs) run a known workflow, then test the palette. A pass on the workflow means the named scripted assertions succeeded. It does not imply independent discovery, draft durability, command success or user satisfaction.

| Workflow | In-session criterion | Additional observation |
| --- | --- | --- |
| Setup | Contain focus across 24 Tab and Shift-Tab presses and enter offline | Four permission controls clear of the footer, logo animation |
| Restore | Show Retry after a 503 without suggesting an empty workspace, then mount the expected rows | Optional voice and forum requests held open until restoration |
| Switch | Recover an unavailable second thread with no composer during the error and no text crossing threads | Return to the original text |
| Draft | Skip to the composer, type, reload and recover the text | Record first Tab destination, then explicitly focus the skip control when needed |
| Attachment | Block Enter on a restored draft with a missing file and preserve text on explicit dismissal | Verify the dismissal control is unobstructed |
| Retry | Abort the first request and receive an identical retry with a stable client ID and one visible copy | Provider-side execution is outside the test |
| Rejection | Hold a 422 while typing a second draft and swap both ways | Reload after 350 ms and inspect both drafts and the swap control separately |
| History | Load 60 earlier messages while keeping the old anchor within four CSS pixels | Measure absolute displacement after two frames |
| Find | Locate the third message, verify the center is visible, close Find and return focus to the composer | Compare match count time, visibility time, frame gaps, scroll requests and retained rows |
| Follow-up | Quote the last reply and keep an existing draft without sending | Check that the quote names the outstanding sandbox test |

## Command discovery

Each of 20 preassigned actions has ten hand-written English queries, two per style. Every phrase runs five times, once per familiarity level. There are 200 distinct queries. Two overlap the [earlier study](../ux-1000/attempts.csv), “new thread” and “expert squad”. The product-terms category includes some exact names. A second lookup uses the display name even when a first search used the same words with different capitalization. The phrase mix deliberately stresses language sensitivity. It is not a forecast of the mix of queries people will type.

The harness opens the palette by shortcut, waits for the local search response and two animation frames, then records the intended action's one-based position in the list. Zero means absent. An absent command can still have a spelling hint, and a related result may help another route. For example, the automation hub is a reasonable answer to “schedule job” even though the requested direct creation action did not appear. No command executes. The exact-label control checks availability separately for every session.

If the first attempt misses, a fixed alternate phrase is entered. Newcomer and beginner retries use everyday words or goals, intermediate levels use shorter terms and expert retries use product terminology. Counts after that retry are properties of those choices. Do not read the differences as estimates of how people at different levels perform.

## Measurements and limits

- `readyMs` runs from navigation to the first animation-frame callback that sees the newest row. The reported initial timings exclude setup and the deliberate project failure. They do not measure native startup, first model response or time until every service is ready.
- `feedbackMs` runs from the scripted Enter press to observing the pending label. `matchMs` starts before the Find interaction and ends when “1 / 1” appears. `foundMs` uses the same start and ends when the match's center passes a browser hit test. Timing includes test-driver work and short local requests.
- `frameGap` is the largest interval between animation-frame callbacks during the scripted action. It includes browser scheduling and test activity. It cannot attribute a stall to one component. `afterNodes` counts elements in the whole document. Element count by itself does not establish a memory leak.
- Medians and p95 use the nearest rank. Measures mix two headless engines on one machine unless split explicitly. Browser processes are reused with isolated contexts. Secondary checks shared the machine for part of the run. Exact timings can vary. Rich outputs, real provider delays, assistive technology, native window behavior and concurrent production traffic need separate testing.

## Additional checks outside the 1,000

[Prompt and evidence checks](precision.mjs) use 20 authored inputs apiece. One set inspects the actual prompt assembled for a normal turn. The other checks the inspector’s condition for surfacing a follow-up on a completed prose reply with no tool calls. Ground truth was manually assigned. These examples can expose a defect. They cannot estimate accuracy for a model or a user population.

[Draft and typo checks](diagnostics.mjs) repeat the failure with zero or one swap in both engines and inspect stored text. They also retype each suggested spelling in Chromium. [Motion checks](motion.mjs) use eight alternating pairs per engine, each in a new tab with reduced motion, a 1,000-message thread, no added latency and a keyboard shortcut. The intervention changes only the target's smooth scroll to an instant jump inside the test tab. [Keyboard checks](keyboard.mjs) compare Tab, Option-Tab and a temporary explicit tab stop. None of these interventions modified the app build.

## Reproduce

From the repository root, with dependencies and both Playwright browsers installed, use a fresh output path. A pilot normally takes seconds. The main command takes at least one hour. On macOS the original long run used `caffeinate -i` to prevent idle sleep.

```sh
R=research/ux-hour-1000
D=$(mktemp -d)
node_modules/.bin/vite build --outDir "$D/client"
node --import tsx "$R/run.mjs" pilot "$D/pilot" "$D/client"
node --import tsx "$R/run.mjs" hour "$D/run" "$D/client"
node --import tsx "$R/precision.mjs" "$D/run/precision.json"
node --import tsx "$R/diagnostics.mjs" "$D/run/recheck" "$D/client"
node --import tsx "$R/keyboard.mjs" "$D/run/keyboard.json" "$D/client"
node --import tsx "$R/motion.mjs" "$D/run/motion.json" "$D/client"
node "$R/analyze.mjs" "$D/run" --html "$D/study.html"
```

To verify the saved study and regenerate the report without another hour, run `node research/ux-hour-1000/analyze.mjs research/ux-hour-1000/data --html /tmp/spruce-study.html`. The analyzer reconstructs the seeded profile plan and checks it against the original when present. It validates duration, all 60 start-minute buckets, IDs, cohort counts, task coverage and completion. It writes [session data](data/sessions.csv) and [aggregate results](data/summary.json). The [raw observations](data/observations.jsonl) contain no real project or user data. In the CSV, blank fields denote an inapplicable or unmeasured condition.
