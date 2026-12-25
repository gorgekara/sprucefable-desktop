# SpruceFable · Before and after the six changes

**Both drafts survived every tested reload.** Every long-thread search brought the requested message into view faster. In command search, 575 more sessions surfaced the intended action through suggestions that require review. The number of direct matches stayed at 400.

[Original report](README.md) · [Original sessions](data/sessions.csv) · [Updated sessions](after/sessions.csv) · [Paired results](after/comparison.json) · [Updated run log](after/progress.jsonl)

## Study design

The original run was 17:22:42–18:22:42 UTC and the updated run was 19:02:17–20:02:17 UTC on 24 December 2026. Each ran for 3,600 seconds. The two [profile plans](after/plan.json) were byte-identical. Every session ID had the same scheduled offset, browser, role, expertise, workflow, phrasing, viewport, theme, motion setting, network condition and conversation size.

Each hour covered 700 developer profiles and 300 other profiles across 20 roles and five familiarity levels. Ten scripted tasks ran 100 times each, with equal numbers in Chromium and WebKit. Both runs completed all 1,000 in-session workflows without browser exceptions or driver errors. Command discovery, first Tab destination and recovery after a competing-draft reload were measured separately.

This is a repeatable browser simulation with synthetic data and controlled failures. The tests used the working tree, disposable SQLite fixtures and simulated provider responses. No external model, microphone, real project data or human ratings were involved. The measurements cannot establish satisfaction, perceived speed, native accessibility or real-world failure rates. See the [full method](METHOD.md).

## What shipped in the working tree

| Change | Behavior and evidence |
| --- | --- |
| Persistent outbox | Draft text and file basenames are written together, including both sides of a swap. Reload requires reattaching files. An interrupted request restores a delivery warning instead of automatically sending again. Storage failure raises an alert. Both drafts survived **100/100** competing-draft reloads, previously **0/100**. [Original screen](data/recheck/after.png) · [Updated screen](after/recheck/after.png) |
| Reversible decisions | The client and server share the decision rule. A new explicit choice supersedes previous delegation. The composer exposes the detected preference and can insert an editable change into the next prompt. Asking after delegation improved from **4/12 to 12/12**. All 20 prompt checks passed, previously 8. This controls prompt instructions and does not replace tool permissions. |
| Intent-aware commands | Local goal matching, spelling corrections, scope information and a review step surface existing actions without automatically running a guess. [Cost example](after/recheck/cost.png) · [Typo example](after/recheck/hint.png) |
| Transcript navigation | Find uses a bounded window around the match on paged threads. The user can jump between nearby excerpts and return to the original reading position. All 25 reduced-motion Find cases stopped requesting smooth scrolling. |
| Contextual follow-ups | The inspector detects more unresolved requests, suppresses resolved issues and quoted copy, links to the source and lets the user dismiss the suggestion. The same 20 prose cases went from **9/20 to 20/20**. Missed issues fell from 6 to 0 and false alarms from 5 to 0. [Cases](after/precision.json) |
| Adaptive assistance | After a typing pause, the composer offers relevant local actions for cost, changes, handoff, Find, models or shortcuts. Using or dismissing a tip retires that action’s hint on the device. The hint stores only action names. First Tab reached Skip to composer in **100/100** draft sessions, previously 50/100. Browser regressions covered the cost tip, draft preservation and dismissal. |

The earlier failures informed implementation. Prompt and follow-up checks are authored regression sets. The hour did not measure how often real users choose a hint or whether they like it.

## Command discovery

| Initial search | Before | After | Additional matches requiring review |
| --- | ---: | ---: | ---: |
| Product vocabulary | 200 / 200 | 200 / 200 | 0 |
| Related keyword | 145 / 200 | 200 / 200 | 55 |
| Everyday wording | 30 / 200 | 190 / 200 | 160 |
| Described goal | 5 / 200 | 200 / 200 | 195 |
| Typo | 20 / 200 | 185 / 200 | 165 |
| **All** | **400 / 1,000** | **975 / 1,000** | **575** |

The intended action ranked first in **965** cases, up from **365**. No previous match disappeared or moved down. All 35 previously lower-ranked targets moved up. Each exact display name still ranked first. Developer profiles saw the intended result in 682/700 sessions, up from 281. Other profiles went from 119/300 to 293/300. These numbers reflect the assigned wording.

There were 200 distinct English queries, repeated five times each. The updated palette still missed “go back”, “pick up work”, “serach messages”, “termainl” and “exprts”. The scripted alternate query recovered each miss. Selecting an inferred action first fills the exact label for review. The result counts describe visibility, not completed commands.

**Additional check** — After freezing both builds, 40 other queries were authored and tried in Chromium against the two client bundles on the same fixture. The intended target appeared for **0/40 before and 29/40 after**, all through suggestions. Indirect requests such as “make room for more messages” still failed. The check was exploratory, with two examples per target and no random sample of user requests. [Phrases, results and build hashes](after/fresh.json)

## Responsiveness

| Measurement | Original | Updated |
| --- | ---: | ---: |
| First row on routine open, no extra latency, median / p95 | 107 / 114 ms | 107 / 126 ms |
| First row with 120 ms per selected read, median / p95 | 457 / 464 ms | 456 / 465 ms |
| Pending-send feedback, median | 12 ms | 12 ms |
| Palette opening, median | 40 ms | 40 ms |
| Long thread, match count shown, median | 273 ms | 300 ms |
| Long thread, target visible, median | 564 ms | 304 ms |
| Target visible in Chromium, 23 pairs | 1,609 ms | 140 ms |
| Target visible in WebKit, 27 pairs | 513 ms | 309 ms |
| Largest gap between animation frames per long search, median | 371 ms | 21 ms |
| Mounted messages during a long search, median | 1,000 | 13 |
| Mounted messages after closing Find, median | 1,000 | 60 |
| Page elements after closing Find, median | 24,796 | 1,762 |

All 50 matched searches of 1,000 messages reached the target sooner. **Two measurements got slower** — the pooled median for the result counter increased by 27 ms and the normal-open p95 increased by 12 ms. The search implements a short debounce and scans the searchable fields of the thread on the server. Only a window of up to 21 messages is returned. Very large threads with rich output remain a separate performance risk. Timings are nearest-rank values from two runs on one machine and include driver work. The new read endpoint received the same injected delay as the original transcript reads. The test now records whether a result requires review.

## Verification and reproduction

The measured build passed both 148-test suites, type checking, client and server builds, and the Chromium and WebKit regression tests. The hour used a frozen copy of that client. Other workspace edits, including voice features, arrived during the hour. The latest source was then built separately, passed 160 tests in each mode, both browser tests and a 20-session smoke run. The full-hour timings belong to the [frozen build](after/meta.json).

To reconstruct the comparison with the saved data, run these commands from the repository root.

```sh
R=research/ux-hour-1000
node "$R/analyze.mjs" "$R/after"
node "$R/compare.mjs" "$R/after" /tmp/SpruceFable-before-after.html
```

The comparison checks the identical plans, browser versions, scheduled offsets, elapsed time, repeated-query rankings and asset hashes. To reproduce the extra wording check with archived builds, run `node --import tsx research/ux-hour-1000/fresh-queries.mjs ORIGINAL_CLIENT_DIR UPDATED_CLIENT_DIR OUTPUT.json`. Keep the original study’s HTML generator for its historical results. The comparison uses its own template.
