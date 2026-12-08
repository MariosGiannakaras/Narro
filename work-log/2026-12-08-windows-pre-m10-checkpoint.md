# December 8 Windows verification checkpoint

M1–M4 are already accepted. M5–M9 remain open. The local results below are scoped to one Windows host with 100% scaling and zoom and enabled animations. The bundled build used source `9bd72f3`. Later work ran locally at `26f403d` and `cffa97c`. Writable checks used an isolated profile. No media or raw logs are published here.

| Milestone | Verified scope | Remaining |
|---|---|---|
| M5 | Valid JPEG preview, truncated JPEG rejection and preview retention, archive previews, list title/color after archive/restart/restore. | Native file-picker flow and saved icon persistence, Home previews, scheduled/recurring groups and menus, Done grouping and any remaining reference review under the current quality rule. |
| M6 | Notes toggle and paused state preservation. Manual Break hid and retained the draft. A natural 5 min Work → 5 min Break → paused Work cycle hid the draft during Break and restored it on the same task at 05:00. SQLite recorded closed 300-second Work and Break rows. A separate timed task reached Time's Up, extended into overtime and persisted completion with the success screen and timer idle. | Scope those observations against selector/hover, Break presentation and history, completion feedback and remaining Focus cases. The default 25-minute configuration was not run in this pass. Sound playback was not verified. |
| M7 | Normal-motion Board → Focus and Home → Focus, Panel → Compact → Expanded → Compact → Panel, paused task and timer retention, four-corner breakaway and reacquisition, both bottom-edge sizes, tray Quit and placement restored with the preference on or reset with it off. | Global toggle/find shortcuts, expanded subtask actions, topmost behavior over maximized/borderless windows, idle effects, actual display changes and integration. Historic isolated frame remains a low-priority observation under the quality rule. No frame-by-frame or second-display PASS. |
| M8 | Dedicated shortcuts dialog with three global and seven in-app bindings, real current monitor identity, scale and automatic Windows timezone. | Actual shortcut activation, audio/volume and timed flash behavior, and remaining preferences/display scenarios. |
| M9 | Keyboard detail/picker return, filters, Break visibility and counts matched to SQLite, a manual seven-minute entry persisted after restart, generated PDF content matched the report and CSV contained the expected rows. Corrected and locally verified the Sessions CSV filename in Europe/Athens with byte-identical row payload. | Remaining chart hover, reference/layout and editing scenarios, plus integration of the filename fix. |

[PR #522](https://github.com/MariosGiannakaras/Narro/pull/522) is draft and stacked. The latest verified head for this checkpoint is `cffa97c23745ec1b4f0cb2929c4c8f802cab7862`. [The passing Windows CI run](https://github.com/MariosGiannakaras/Narro/actions/runs/48006589072) applies to `9bd72f3`. The two later source changes were verified locally within their reported scopes. No tracked milestone checkbox is closed by this checkpoint. The M5–M9 TODO still has 59 unchecked rows, including rows with scoped coverage and legacy reference clauses. Second-display scenarios are outside this operator batch. M10 remains separately gated by user approval.


## Evidence reuse follow-up

- M5 archive/create/edit/restore title/color across processes and M9 Search keyboard, list/Today filters and Break visibility already had scoped local PASS on the November 28 build. The applicable recent checks corroborate the observable flows. Drop routine repeats for these scopes. Retain the distinct saved JPG icon and Windows picker clauses. [November 28 receipt](2026-11-28-chatgpt-m5-m9-scoped-interaction-visual-verdicts.md).
- M6 the 25+5 default automatic boundary already ran on historical PR499 source `30dc838`, with 1500/300 seconds and the same paused task. That build failed the draft-visibility clause. The current 5+5 run exercised the repaired draft with the same automatic boundaries and 300/300 seconds. Reuse these complementary results and do not schedule another long run solely to replay the same boundaries. [November 29 receipt](2026-11-29-chatgpt-long-recording-natural-boundaries-and-ab-review.md).
- M7 retire the repeat for bottom/taskbar containment. Both lower corners passed with actual Win32 extents (300 expanded, 110 compact) and a fixed 340×700 host. Later #522 changes concern Board handoff recovery and Reports filenames, with no change to Timer drag/region sizing. Marked the corresponding standalone TODO row. Retain separate monitor recovery, shortcut, and topmost coverage.
- M8 shortcut dialog and current monitor identity already have scoped reads. Check actual bindings and audible/visible alert behavior separately if needed. M9 do not rerun checked keyboard focus, manual session persistence or PDF/CSV solely to re-count evidence. Later changes are scoped to CSV filenames and were verified locally for that effect.

The follow-up closes one standalone TODO criterion. 58 unchecked M5–M9 rows remain, including rows with reusable partial evidence, independent reference clauses and integration dependencies. No milestone closure is implied.


## One-session Windows batch

Local Windows `cffa97c` build, isolated profile, one display at 100%, normal system motion. One grouped operator session with actual tray Quit and restart where persistence mattered.

- M5 PASS for open via native Windows picker, valid 48 px JPEG preview, saving a disposable list, and seeing its decoded icon on Home after Quit/restart. The earlier truncated-image rejection remains applicable.
- M7 PASS for native Ctrl+Shift+T in both directions. Ctrl+Shift+P produced one attention pulse that ended while the Timer remained compact. Ctrl+Alt+N opened the notes editor and expanded the Timer. Adding, editing, reordering, completing and deleting disposable subtasks worked in the expanded Timer. After restart the surviving completed subtask and 1/1 progress were visible.
- M8 PASS for Ctrl+Shift+B bringing Main to the foreground. Both sound previews produced signal on the actual default Windows audio endpoint after a silent baseline. The same Victory Bell preview measured peak 0.270 at 100% and 0.054 at 20%. Only peak values were read. Scheduled timed flash and OS notifications were not exercised in this batch.
- M9 PASS for pointer hover activating the date band/tooltip and clearing when the pointer left. Editing the manual session end time from 08:17 to 08:19 updated its persisted duration to 540 s. The new end time was still displayed after Quit and restart.

Three standalone M7 rows are complete. The open count is 55, including rows with partial evidence, upstream integration, reference review or hardware dependencies. No full milestone closure is implied.


## Timed alerts, topmost and daily recurrence

Local Windows `cffa97c` build and isolated profile. No system settings changed.

- M5 PASS for creating a daily recurrence using the Schedule / Repeat editor. The parent showed its Daily marker and repeat actions. The board grouped one occurrence in Today and five in This Week, with the six exact dates confirmed in SQLite. This is native functional coverage, with the reference composition clause still open.
- M7 PASS for always-on-top with a real foreground maximized ordinary Windows window and a real foreground borderless full-screen window. The two windows overlapped the Timer and Win32 hit testing still selected the Timer above them. Exclusive fullscreen was not tested.
- M8 PASS for real automatic timed-alert behavior. One 300-second effect was decided and claimed in SQLite. The visible compact Timer applied its one-iteration flash and cleared it, and the default Windows audio endpoint peaked near 0.280 at the same boundary. A separate local test notification reported successful submission and its exact test title appeared in the Windows notification store. Banner presentation and installed-app attribution remain open, as do automatic Pomodoro toast checks on the installed build.

This follow-up closes one standalone TODO criterion, leaving 54 unchecked M5–M9 rows. Hardware scenarios that need the owner, including a second display, stay pending until the owner schedules them.


## Timer idle and hover follow-up

Local Windows `cffa97c` build and isolated profile at 100%, with normal system motion.

- M7 PASS for all six compact action icons. Real pointer hover displayed each tooltip, kept the center of each action stable and kept the WebView width at 340 px. A label could widen its own button within that width.
- M7 PASS for steady idle presentation. After transitions settled, 16 samples each in Compact and Expanded showed zero running decorative animations and the same paused 05:09. No horizontal overflow observed in either Timer mode. Explorer accessibility did not provide a positive taskbar control, so taskbar presence/absence remains unverified.
- M8 PASS for Timed task alerts disclosing its four controls. Disabling hid interval, volume, sound and flash. Re-enabling restored them and retained the five-minute interval.
- M9 PASS for native chart date completeness on the preset ranges tested. The inclusive UI ranges for Last 30, 60 and 90 days produced 31, 61 and 91 consecutive dates respectively, with zero-activity days retained. The multi-range source visual and PDF comparison remains open.

Two standalone M7 rows close here. 52 unchecked M5–M9 rows remain. Hardware cooperation remains pending until the owner schedules it.
