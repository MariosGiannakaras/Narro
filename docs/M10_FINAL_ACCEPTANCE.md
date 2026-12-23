# M10 final acceptance · 24 December 2026

**18/18 accepted for the Windows candidate.** M11 and M12 remain optional and inactive. No release was published. The milestone is an acceptance decision for the evidence and scope below. It does not imply a signed release, a tested upgrade from a different installed version or a guarantee of invisible transitions.

## Candidate and evidence

[PR535](https://github.com/MariosGiannakaras/Narro/pull/535) head `14b567776e896260471cbc22daeb2a98c78fc8e3` and [main](https://github.com/MariosGiannakaras/Narro/commit/f39e3aa9dccae2a7701c9354dfb67d8b92e2516c) have identical tree `f16994728e38374ec79fbdde993662d4339d5d1b`. [Windows CI](https://github.com/MariosGiannakaras/Narro/actions/runs/51324936413) passed 3/3 including 494 library tests. [Main CI](https://github.com/MariosGiannakaras/Narro/actions/runs/51459641254) succeeded with duplicate fast and Windows jobs skipped. On the preceding [PR534 main run](https://github.com/MariosGiannakaras/Narro/actions/runs/51313434340) the owned-popup lookup failed once at focus_frame_hold.rs:992. The retry and PR535 both passed that test. Cause unknown. Keep this as one intermittent diagnostic and reopen if it recurs.

[Production install run](https://github.com/MariosGiannakaras/Narro/actions/runs/51325040014) on the same head passed both formats on disposable Windows. Downloaded [receipt](https://github.com/MariosGiannakaras/Narro/actions/runs/51325040014/artifacts/17659489049) and [packages](https://github.com/MariosGiannakaras/Narro/actions/runs/51325040014/artifacts/17660037131). Verified the following SHA256 values locally.

| File | SHA256 |
|---|---|
| Standalone 0.1.0 | `9c69fac403fc23fbb100d6105aad3230e2af772c10bbf980e7a6b385ddd48859` |
| MSI | `3a48c3f78fee4f36a769fe78b093e70a2d87ce12e4c8bc977171c305f18b4622` |
| NSIS | `3b1b9047406a3db9f8f58938d455b4d63d058a5a8015d46ec230e5cb9f3d15a0` |

The user's installed NSIS is still the PR534 build. Its [tray, Quit, HDMI and sign-in observations](M10_ACCEPTANCE_INVENTORY.md#joint-windows-receipt-december-23-utc) remain applicable. Compared with 98337b1a the only application source changes are ReportsSessions.tsx and ReportsSessionsView.tsx. No change to native windows, launcher, installer configuration, storage or autostart. Do not reinstall over user data for acceptance.

[Draft evidence](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-c80fb4ef0c1c609e98cb) file `m10-final-14b56777.zip`, downloaded and matched SHA256 `f05f6caf1a30dc5f72730baf493872b285be920cf46c1ddc33215bea275fb0a1`. Native QA with synthetic data, main display 96 DPI, default zoom, animations on. Window capture excludes unrelated desktop content. The optimized local binaries used a distinct QA identifier. Full hashes, selected PTS, test names and comparisons are in the packet. Controlled stop was used only for QA cleanup.

## Row 11 · case routing

The [176-row ledger](M10_ACCEPTANCE_INVENTORY.md#frozen-ledger) supplies each original criterion and immutable text. Apply this table by ID, specific rows first. The [milestone receipts](M10_ACCEPTANCE_INVENTORY.md#evidence-by-milestone) supply the original sources and limits. [December index](../work-log/2026-12-15-m1-m9-open-checks-and-evidence-index.md) and [cross-recording decisions](../work-log/2026-12-09-chatgpt-residual-cross-recording-acceptance.md) trace earlier native packets. A planning route is not an execution receipt. The 49 scoped outcomes overlap the ledger.

| Ledger IDs | Dependency or original scope | Final decision |
|---|---|---|
| M1.12, M1.14 | Launcher and tray assets plus final clock sample changed after PR216 | NEW_CHECK_REQUIRED → satisfied. PR534 NSIS PID 12636, recreated Main, exit 0. Session 2 launched PID 11044 via Explorer. Verified setting returned to OFF. |
| M3.01–26 | PR531 moved clock sampling under lock. Old uninterrupted runs alone cannot detect ordering races. | REUSED_VALID for unchanged domain cases. NEW_CHECK_REQUIRED → shared serialization, rollback, forced recovery, live completion, Quit and report checks in rows 2, 4, 12, 13 and 17. |
| M6.05, .07, .16 and M8.05 | Live timing and break surface, PR524 87bb6520 and PR528 | REUSED_VALID actions and geometry. Shared PR531 pause/resume and completion, PR532 content/Notes and PR533 elapsed-label checks cover changed dependencies. |
| M6.19 | Actual removal had never enumerated in December 8 managed recovery | NEW_CHECK_REQUIRED → satisfied once in joint-22792, 2→1→2, same host, paused task and saved display. |
| M9.06 and .07 | Sessions shares the date-range behavior. Former .06 RETAIN applies to Overview only for keyboard dismissal. | NEW_CHECK_REQUIRED → both popovers fixed, new handler contracts, physical verification below. Retain prior query, export and mutation results. |
| Other M1–M4 rows | PR216, Sept 3 identity, Sept 5 timer and Sept 7 reminder receipts | REUSED_VALID. No replacement of storage, calendar or reminder writers. Apply PR531 migration and ordering evidence wherever shared. |
| Other M5–M9 rows | December 8 list/Reports, December 14 Focus, PR524 Motion v4, PR528 Preferences and [Reports evidence](../work-log/2026-12-08-chatgpt-preferences-reports-reference-closure.md) | REUSED_VALID within original bounds. Apply PR532 packaged resource checks, PR533 card/archive rounding and Overview loading, and this final static comparison across shared consumers. |

This resolves the original 142 retained, 33 shared deltas and single deferred case. M9.06 receives the additional scoped exception above. No second hardware, sign-in or full-duration timer run. Reopen only for a relevant change, new failure or invalid evidence.


## Row 14 · visual identity and transitions

The [38-state crosswalk](M10_ACCEPTANCE_INVENTORY.md#screenshot-evidence-crosswalk) supplies the retained screen comparisons against the [UI specification](UI_UX_SPEC.md), [calibration tracker](BLITZIT_VISUAL_CALIBRATION_TRACKER.md) and approved Narro assets. Use its dark/light, reduced motion and responsive states alongside this delta. The physical run used dark mode and enabled animations. No Windows preference matrix was repeated.

Compared [final fixtures](https://github.com/MariosGiannakaras/Narro/actions/runs/51324936413/artifacts/17660296409) with PR533 artifact 17436577821. All 198 dimensions matched. 183 matched pixel for pixel in RGBA including all 12 Sessions images covering empty, populated, detail, add and keyboard states across both themes. Review of the remaining 15 difference regions covered board metrics and narrow layouts, Focus editor Notes and Timer geometry, task Notes helpers and hover. No new material clipping, missing control or identity regression identified. Motion decisions come from native observations.

Times are seconds within each clip. The new clips contain synthetic tasks. main.mkv used 98337b1a PID 3196, HWND 131776. after.mkv and esc.mkv used 14b56777 PID 5320, HWND 2228264. The second clip continues the open calendar after the first capture hit its limit. An empty prelaunch capture was discarded. The installed instance held Ctrl+Shift+P during QA, explaining the shortcut collision warning in this setup.

| Surface and owner | State and evidence | Expected behavior, observation and decision |
|---|---|---|
| Shell and Home | after.mkv 0–0.983 | Initial white window frames 0–14 (~250 ms), then dark surface, Home 0.883, populated 0.983. Low priority startup polish. Window capture cannot establish exact desktop visibility. |
| Search | main.mkv 6.750, 18.300, 21.500, 24.233–24.250 | Search found Live, Esc dismissed. Warm reopen retained previous result for about 17 ms before reset. Low priority, no persistent stale result. |
| Lists and storage | main.mkv 27.733, 51.867, 71.800–71.850 | New List under synthetic SQLite write lock disabled save while pending and preserved title on failure. Technical database locked text is a copy improvement. After rollback, retry returned Home with exactly one M10 Review. SQLite quick_check OK, no foreign key errors. |
| Lists and Archive | main.mkv 81.333–84.683, 87.133–87.233, 93.050 | Overflow Edit List cancelled with Esc. Archived lists settled to empty, Archived Done reached. Retain [list and board coverage](../work-log/2026-12-08-windows-pre-m10-checkpoint.md). |
| Reports and navigation | PR533 m10-reports-98337b1a.zip 4.933–5.067, 11.783–11.800, 17.433–17.500. main.mkv 95.217–95.267 and 102.900–102.933. after.mkv 16.617–16.800 and 23.033–23.083 | Overview placeholders gave way to data, Home and Board returned, Sessions resolved. Brief loading states accepted. Retain [Preferences and Reports comparisons](../work-log/2026-12-08-chatgpt-preferences-reports-reference-closure.md). |
| Sessions filters | main.mkv 107.933, 131.967, 139.133 | Escape failed on calendar and list popup. Cancel worked. Both keyboard defects fixed in PR535. |
| Sessions keyboard retest | after.mkv 29.033 and esc.mkv 21.433, 24.150, 26.633, 29.433 | Yesterday draft dismissed with Esc, Nov 23–Dec 23 preserved. Enter reopened calendar from trigger. Switching to list dismissed calendar. PASS. |
| Sessions list retest | esc.mkv 32.400, 35.950, 38.933, 47.383, 49.867 | Esc and Enter reopened list, empty list selected then All Lists restored. Visible focus returned and one Clock check session showed 1 min. PASS. |
| Focus, Timer and editors | PR531 M10-13-17-focus.mkv and PR532 focus.mkv, [Motion v4](../work-log/2026-12-19-m7-integration-and-evidence-reconciliation.md), [Notes and recreation](../work-log/2026-12-14-pr524-m6-notes-main-recreation.md) | Work pause, resume, completion and Reports retained. Notes closed with 00:05 intact. Retain compact and expanded transitions, quick task, subtask and popup interactions within original limits. |
| Preferences, tray and monitor | [Preferences](../work-log/2026-12-13-pr526-integrated-preferences-and-focus.md) and joint Windows receipt above | Retain Preferences entry, return to Main, display recovery and tray identity. Tray actions rely on operator and process evidence, without continuous tray video. |

Decoded 9,988 + 29,172 + 3,330 frames across the three new recordings. Only the initial 15 met the near-white or near-black screen diagnostic. This check supplements scene review and cannot exclude localized artifacts. No unresolved material transition defect in reviewed scope.

## Row 17 · source-product risks

Apply the [source audit](SOURCE_AUDIT.md) and [history index](BLITZIT_HISTORY_RISK_INDEX.md) to the following independent checks. Named automated guards are in the candidate test evidence. Native receipts are carried forward only where their dependencies remain applicable.

| Risk and owner | Evidence and disposition |
|---|---|
| Tracked time · runtime | normal_exit_checkpoint_preserves_final_interval_identity_and_excludes_downtime and failed_normal_exit_checkpoint_does_not_exit_and_can_retry_without_duplicate_session plus joint Quit persisted 5.551 seconds. PASS. |
| Duplicate tasks · board | repeated_reorder_changes_only_positions_and_preserves_exact_identity_set and repeated_scheduled_lane_moves_and_reorders_preserve_identity_count_and_schedule. PASS. |
| Wrong day · scheduling | date_only_schedule_remains_calendar_stable_across_timezone_changes and timed_schedule_keeps_its_instant_when_display_timezone_changes distinguish calendar dates from instants. PASS. |
| Monitor restart · placement | joint-22792 physical HDMI unplug and reconnect recovered the same paused Focus without restart. PASS. |
| Surprise URL · Notes | PR532 scoped opener and Notes URL checks retain explicit activation. Focus entry alone did not open a URL. PASS within that scope. |
| Pause and manual edit · ledger | paused_edit_rebases_effective_time_without_rewriting_raw_session_history, paused_edit_survives_recovery_and_future_work and failed_paused_edit_rolls_back_and_leaves_runtime_unchanged. PASS. |
| Implicit start · shell | Retained fresh-profile empty Home observation without automatic task or timer start. Windows autostart is a separate launcher check. PASS. |
| Metadata edits · runtime | Retained 60a00b92 title and Notes probe at 60 s with byte-identical clock checkpoint, session retained at 120 s and stale edit rejected. Shared clock ordering covered by PR531. PASS. |

## Row 18 · handoff

README, STATUS, TODO and routing documents now point here. All 49 scoped M5–M9 decisions are resolved, including hardware recovery. The user's clarification concerned changing the setting only. The installed app started 32 seconds after sign-in without manual launch. The TV stayed at 100% by request. No further physical action required for M10. Public distribution and optional M11/M12 work remain separate decisions.
