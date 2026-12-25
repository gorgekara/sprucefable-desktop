# SpruceFable · Command discovery, Find and startup

All 1,000 scripted workflows completed in the full hour. The expected command ranked first in every session. **48 of 50** long-thread searches showed the count and the matching message sooner. Routine startup p95 improved **9 ms** and remained 3 ms above the first study.

[Previous comparison](COMPARISON.md) · [Paired sessions](refined/paired.csv) · [All measurements](refined/sessions.csv) · [Comparison data](refined/comparison.json) · [Run log](refined/progress.jsonl)

## Results from the two hours

| Measure | Previous build | Updated build | Sample per build |
| --- | ---: | ---: | ---: |
| Intended command visible | 975 | **1,000** | 1,000 queries |
| Intended command first | 965 | **1,000** | 1,000 queries |
| Direct matches | 400 | 400 | 1,000 queries |
| Suggestions requiring review | 575 | 600 | 1,000 queries |
| Exact label ranked first | 1,000 | 1,000 | 1,000 controls |
| Find count, median / p95 | 300 / 353 ms | **193 / 249 ms** | 50 searches |
| Matching row visible, median / p95 | 304 / 357 ms | **195 / 253 ms** | 50 searches |
| Largest frame gap during Find, median / p95 | 21 / 34 ms | 21 / 34 ms | 50 searches |
| Routine startup, median / p95 | 107 / 126 ms | **105 / 117 ms** | 400 sessions |
| Startup with 120 ms added per selected read, median / p95 | 456 / 465 ms | **438 / 457 ms** | 400 sessions |
| Palette opening, median / p95 | 40 / 51 ms | 40 / 52 ms | 1,000 sessions |
| Pending-send feedback, median / p95 | 12 / 16 ms | 12 / 16 ms | 200 sends |

Both builds restored both drafts after rejection in 100/100 reload checks, passed 100/100 duplicate-send checks and reached Skip to composer on the first Tab in 100/100 keyboard cases. Both completed all workflows with no browser or runner errors.

## Command discovery

The palette now recognizes a wider range of goals, handles valid plural words alongside misspelled verbs and corrects a letter entered a few positions early or late in a longer word. It distinguishes a request to go back from one to go back to settings. The work is local to the available commands. Inferred actions still require review before they run.

The five phrases that missed previously were “go back”, “pick up work”, “serach messages”, “termainl” and “exprts”. Each appeared five times. The 25 new matches all require review. Two other phrases, “proejct” and “automaiton”, moved to first place in their ten sessions. No target dropped in rank. Developer profiles found the target in 700/700 sessions, up from 682. Other profiles reached 300/300, up from 293.

| Separate Chromium check | Previous | Updated |
| --- | ---: | ---: |
| [40 known follow-up phrases](refined/fresh.json) | 29/40 | **40/40** |
| [40 new phrases written after freezing the build](refined/additional.json) | 21/40 | **31/40** |

The hourly queries and first supplementary set informed implementation. Each of the two supplementary samples used two expressions per target. These are authored checks, and all hits on those samples were review suggestions. Nine new expressions still missed. For example, “can you spend longer thinking before answering” surfaced cost, and “turn this discussion into a text file” surfaced the forum. The new set measures how well the changes transfer to different wording. It was kept separate from development and the timed replay.

## Find

A pasted or replaced query of at least three characters can start immediately. Short or incremental input still coalesces to reduce work, and replacing a query cancels the old request. The browser regressions hold a stale search while the replacement resolves and check count, target, focus and reading position.

Find times include opening the search control and filling it. All 50 cases searched 1,000-message histories. Without injected latency, median count time fell from 96 to 41 ms across 24 cases. With the extra latency it fell from 340 to 239 ms across 26 cases. Browser automation also contributes to the timings.

WebKit improved in all 27 matched cases. Chromium improved in 21 of 23. Its count p95 fell from 345 to 240 ms, though its median rose from 137 to 141 ms. The two slower Chromium cases were 2 and 28 ms slower. Per-browser medians can move differently from the pooled median because the browser groups have different mixes of delayed reads.

## Startup

The client requests projects while the UI initializes and fetches the selected project's thread list once the project is validated. Thread selection and read receipts stay in the normal view. Six closed editors now initialize on first use, with state and cleanup preserved afterward. Rejected startup reads still reach the existing retry UI.

Routine startup ends on the first animation frame containing the newest message and excludes onboarding and deliberate project-load failures. Without injected delays, Chromium p95 went from 123 to 117 ms and WebKit from 133 to 117 ms. The pooled median fell by 2 ms. There were 248 quicker opens, 29 ties and 123 slower opens. The [earliest study](data/summary.json) measured 114 ms at p95. The two full-hour runs alone cannot isolate all differences between builds or machine load.

A separate [64-pair startup check](refined/startup-pairs.json) compared the client built immediately before these edits with the frozen candidate. Each browser ran four ordinary profiles per workflow, excluding setup and recovery, without injected delays. The order alternated across the pairs. Median startup went from **98 to 96 ms** and p95 went from **110 to 110 ms**. The candidate opened sooner in 44 of 64 pairs. This smaller check ran back-to-back after the full hour and its timings are reported separately.

## Reproducibility and limits

The previous hour ran 19:02:17–20:02:17 UTC and the new hour ran 20:28:25–21:28:25 UTC on 24 December 2026. The new run took 3,600,002 ms on the monotonic clock. The [plan](refined/plan.json) was byte-identical to the preceding hour. Every session ID, scheduled offset, browser, profile, scenario, query, motion preference, theme, viewport, network delay and transcript size matched. The comparison uses the nearest-rank percentile and retains slow cases.

Each hour covered 700 developer profiles and 300 others across 20 roles, five familiarity levels and 10 workflows. The runner distributed 500 Chromium and 500 WebKit sessions across the hour. It used disposable SQLite data and simulated providers. This does not measure satisfaction, model quality, or the capacity to serve 1,000 simultaneous users. See the [method](METHOD.md), [previous build hashes](after/meta.json) and [updated build hashes](refined/meta.json).

The frozen candidate passed 169 tests in each mode and both browser suites. Concurrent workspace edits were preserved. The later working tree passed type checking, isolated client and server builds, 171/171 tests in development, 171/171 tests in production and both browser suites. The client build continues to warn about a large JavaScript bundle. The hour covers the frozen candidate. The later changes were checked separately.

To regenerate the comparison and interactive report from the saved measurements, run these commands from the repository root.

```sh
R=research/ux-hour-1000
node "$R/analyze.mjs" "$R/refined"
node "$R/compare-refinements.mjs" "$R/refined" /tmp/SpruceFable-refinements.html
```

To collect new observations, use a fresh output directory with [run.mjs](run.mjs) in hour mode. [fresh-queries.mjs](fresh-queries.mjs) takes the previous client, updated client and output JSON path. Pass [additional-queries.json](additional-queries.json) as its fourth argument for the second sample. [startup-pairs.mjs](startup-pairs.mjs) takes the immediate pre-edit client, candidate client and output JSON path. The historical bundle checks require the corresponding frozen assets.
