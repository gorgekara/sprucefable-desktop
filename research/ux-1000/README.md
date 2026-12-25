# SpruceFable usability simulation · 23 December 2026

## Follow-up after implementation

The current attempts.csv and previews.json contain the latest rerun. The tables below preserve the original baseline. On the same 60 phrases, all 3,000 attempts now include the requested action or route, with 2,920 first results. The remaining 80 second-place results use ambiguous “restore” and “cron” queries. These phrases informed implementation, so this is regression coverage only. Run tests/discovery.test.tsx for additional phrasing, project isolation, draft and setup checks.

## Original findings

**Prioritize finding existing features.** Of 800 initial misses, 710 reached the intended action with one scripted keyword hint. The other 90 involved team management. Even the fallback “experts” missed the singular “Expert” label. This is a product vocabulary test, not an estimate of retention or real user behavior.

## What we actually tested

Run from the repository root with Node 26 and installed dependencies.

    TZ=Europe/Skopje node_modules/.bin/tsx research/ux-1000/run.mts

1,000 synthetic profiles, 100 per role. Each role has 25 profiles in each of four familiarity groups. Each profile tries three independent goals. The harness renders the real React command palette in LinkeDOM with an active Git project and thread, enters text, and checks which result buttons invoke the intended callback. Callbacks are spies. Workspace search returns no saved data. The two social roles also exercise the real X chat intent router for one of their three goals, with no previous queue. A hit there requires the inline Orbit timeline. No external requests, live model calls, file restores, schedules or posts are triggered.

The 60 initial phrases (five per goal) are hand-authored and reused. Familiarity controls how often a profile uses app vocabulary. Each successive group gets more exact labels. The resulting gap is a sensitivity check built into the experiment. Roles differ by task assignment, not assumed ability. Repetition weights cases and adds no independent evidence. No statistical inference, timing, concurrency, visual usability, screen-reader validation or end-to-end task completion is implied. Other entry points could succeed when a command misses.

| Profile | Goals | First matches / 300 |
|---|---|---:|
| Student | Add project, start chat, undo | 235 |
| Founder | Start chat, inspect cost, manage team | 225 |
| Engineer | Isolate changes, undo, resume | 200 |
| Designer | Start chat, export, undo | 220 |
| Team lead | Manage team, convene forum, resume | 185 |
| Writer | Add project, export, find archive | 240 |
| Marketer | Start chat, view Orbit today, schedule automation | 240 |
| Creator | View Orbit today, export, inspect cost | 210 |
| Operations | Schedule automation, inspect cost, find archive | 240 |
| Consultant | Add project, manage team, resume | 205 |

First visit 345/750, occasional 495/750, regular 645/750 and power 715/750. Across all 3,000 attempts, 2,080 returned the target first or routed directly. Another 120 included it lower down. 471 profiles matched all three immediately somewhere in results, 307 matched two, 173 matched one and 49 matched none. With a supplied retry term for each miss, 910 matched all three. These counts assume recognition anywhere in the list.

## Results by goal

| Target | First match anywhere | First result or direct route | Missed example | Working example |
|---|---:|---:|---|---|
| Add project | 255/300 | 255 | import folder | open folder |
| Start thread | 340/400 | 340 | ask a question | new chat |
| Open rewind | 195/300 | 195 | undo changes | undo |
| Thread cost | 210/300 | 210 | spending | cost |
| Expert management | 210/300 | 210 | add expert | manage agents |
| Git worktree | 85/100 | 85 | try changes separately | new branch |
| Project handoff | 150/300 | 150 | where did I leave off | handoff |
| Export markdown | 210/300 | 210 | share chat | save conversation |
| Team forum | 65/100 | 65 | team discussion | debate |
| Search archive | 170/200 | 130 | get chat back | trash |
| Orbit inline schedule | 140/200 | 140 | anything scheduled on Orbit X today? | check orbit x |
| New automation | 170/200 | 90 | run every morning | daily task |

In attempts.csv, rank and recovered are one-based result positions, with 0 meaning absent or no retry when retry is blank. previews.json contains a separate server check for the 200 scheduling profiles, independent of search performance. All returned the expected next three local daily runs for 12 distinct hours at a fixed December noon. This does not test execution, time zone changes or daylight saving transitions.

## Design review and acceptance checks

**Keep the safety controls.** ChatCanvas offers conversation rewind, files only and combined restore with confirmation. ArchiveModal previews conversations and identifies parent project restoration. HandoffModal protects unsaved edits during sync. AutomationEditorModal previews upcoming runs. These are code observations. The six existing checks in projectThreads, sidebarLayout, spruce and xVoiceNavigation also passed.

**1. Make common goals searchable.** CommandPalette requires every token as a substring. Add curated synonyms and plural handling. Keep exact matches first. Include a small set of useful suggestions on zero results. Test all missed phrases above plus unseen paraphrases, preserve existing hits and distinguish archive restore from Git rewind. Offer choices for ambiguous terms without executing anything automatically.

**2. Bring continuity into the workspace.** Give returning users a “Resume last session” action showing project, last task and next step with a link to the existing handoff. In a project without history offer a first task instead. Verify switching projects never displays another project's summary.

**3. Simplify first use.** OnboardingSetupModal starts with token budgets and automated verification, then provider and permissions, then appearance. Skip exists. Put provider readiness and one useful example first, preserve visible permission choices and make advanced review and theme settings optional. Test with a fresh profile and a missing provider. Verify a user can find the next step without knowing what UAT means.

**4. Improve schedule and search recovery.** For clear Orbit read requests, support common paraphrases. For ambiguous ones offer “View today's Orbit posts” and allow continuing the draft. Preserve explicit intent, avoid fetching on open and never turn writing requests into queue reads. Sidebar title filtering could offer global message search on a miss. The palette supports arrows but lacks an active-descendant link from the input to results. Verify highlighted options are announced with VoiceOver before claiming accessibility.

**Validate next with people.** Observe first-time and returning participants adding a folder, resuming yesterday's work, and restoring a file without touching chat. Start without pointing them at the palette. Record where they look first, whether they finish unaided and whether they understand what will change. Use a disposable project. Reserve new phrases for validation before adjusting search rules.
