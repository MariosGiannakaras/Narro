# M10 acceptance inventory | 2026-12-20

**2026-12-24 — M10 COMPLETE · 18/18.** [Final acceptance and evidence](M10_FINAL_ACCEPTANCE.md). Windows candidate f39e3aa9 accepted, including PR535 Sessions keyboard fixes. M5–M9 scoped checks 49/49. No public release. M11 and M12 remain inactive pending explicit opt-in. Earlier progress counts and holds below are historical.

## Joint Windows receipt, December 23 (UTC)

- **M6.19 and M10.5 PASS.** [Draft evidence](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-c80fb4ef0c1c609e98cb) `joint-22792.zip` downloaded and SHA256 verified `e4513d6c8d17a14193273548c029e5783956e0ec1360a5d6dfd2c524fae26be1`. Optimized isolated QA 98337b1a, EXE `2ff244820e0a1c9e42e3b6a4d61746f3d1aedf09cd4d4104b2ca8093dd9ccd81`. Operator changed TV from 125% to 100% and chose to retain it. Both displays 96 DPI, normal animations. Owner physically removed and reinserted HDMI. Windows reported 2→1→2. PID 22792, Focus HWND 1509106 moved from (-356,16) on TV to (2085,16) on primary at 10:43:22 and back at 10:43:49 without restart. Same paused Live test, 00:05, DISPLAY2 retained. 60.3s window-only video, geometry sampled separately. No per-frame continuity claim.
- **M10.3 and 4 PASS.** Owner selected Show Narro at 10:44:17 with Focus surviving. Quit wrote the same paused checkpoint at 5551 ms at 10:44:35.732, then process gone. SQLite quick_check ok and FK clean. QA numeric exit code unavailable. Separately, installed NSIS PID 12636, Main HWND 1246926 closed. Owner used tray Show Narro to recreate Main HWND 330088 with unchanged PID, then Quit Narro. Process handle signalled exit 0 at 10:49:57.499Z. Tray actions owner-confirmed, no desktop recording of personal data.
- **M10.8 PASS for packaging.** [PR534](https://github.com/MariosGiannakaras/Narro/pull/534) 4 checks passed including [hosted installation](https://github.com/MariosGiannakaras/Narro/actions/runs/51308057957). Merge differs from PR head only in tracking Markdown. [Main CI](https://github.com/MariosGiannakaras/Narro/actions/runs/51313434340) running at handoff. Hosted MSI/NSIS receipt below plus exact NSIS artifact 17651639635 installed on host, installer exit 0. Old registration pointed at absent files. Existing DB backed up locally before install. No distinct-version upgrade claim. Migration covered by row 2.
- **M10.9 PASS, installed NSIS, December 23 UTC.** EXE SHA256 `567095252d523502bb2bcf3172d2e050324750897ef92f7520a1c9832915b51d` matched the verified package. The initial lock retained session 1 and did not exercise sign-in. After actual sign-out, interactive logon at 11:40:58 started session 2. Explorer PID 21416 started at 11:41:07 and launched the only Narro process PID 11044 at 11:41:30 in that session. Observed the installed path and matching HKCU Run entry before UI interaction. The owner confirmed no manual launch and switched Start with Windows back OFF. Verified the switch off and Run value absent while the same process remained active. No reboot or disabled-state second logon claimed.

Older snapshots and deferred HDMI entries below are historical.

## December 23 — completed forensic review, actual hosted installation

### Row 12 — engineering audit accepted (application baseline, not release sign-off)

The December 21 PR531 engineering review, PR532 security disposition and December 23 dependency overlay together cover storage/migration and competing writers; timer/ledger/history and lock/event ownership; schedule/recurrence/timezone boundaries; native lifecycle/monitor/motion; renderer async state, focus and error/retry; local IPC, input/URL validation and privacy; report/export projection; installer identity, startup and delivery. The post-PR524 source delta is confined to the clock/power ordering guard, branding, CSP/opener and elapsed/Reports presentation changes. The corrective application PRs 531–533 are merged and exact-head validated; no new application source change in PR534.

| Material failure hypothesis / blind spot | Severity and current disposition |
|---|---|
| Time sampled before a contended mutex can be older than committed time; ordinary serial timer tests miss it. | High; CONFIRMED_DEFECT corrected by PR531 serialized monotonic/wall/power sampling and contention tests. Original poisoned-lock trigger UNKNOWN; fail-closed behavior and no SQLite/session corruption proven in current CI, not a root cause claim. |
| Competing readers/writers, duplicate mutations or stale title/list/order can corrupt identity or render stale state. | High for persisted corruption; COVERED_BY_EVIDENCE within existing NER007/009/013/014 scopes. PR533 Windows logs include stale source/anchor rejection, stale title/note CAS, competing_writer_and_stale_read_never_partially_clear_or_move_the_task, stale reorder and exact identity tests. Existing fast deferred-read/single-flight evidence retained. Physical responsiveness is not universal proof; maintain the register's PARTIAL/WATCH classifications. |
| Editing closed history after a reduced manual total can violate the aggregate despite passing independent edit/delete tests. | High; COVERED_BY_EVIDENCE. Current exact Windows logs: lowered_manual_taken_remains_readable_after_closed_history_edit_or_delete, history_mutations_preserve_nonnegative_manual_adjustments_and_cas_rollback, overflowing_time_taken_aggregate_fails_without_rebasing_task, closed_session_edit_and_delete_reconcile_authoritative_time_taken_from_ledger, open_session_cannot_be_edited_or_deleted_through_report_history_mutations. Retain NER015 multi-operation regression. |
| Partial migration/crash may preserve schema marker but lose identity or commit a partial write. | High; COVERED_BY_EVIDENCE for isolated v10→11 forced rollback/retry and child-process transaction interruption/recovery, quick_check, zero FK errors and ledger totals. Current actual hosted installer smoke additionally proves fresh schema and same-version uninstall/reinstall retention. No version-to-version installer upgrade inferred. |
| Calendar/recurrence and ambiguous monitor selection can silently move a task or place Focus on the wrong screen. | High; COVERED_BY_EVIDENCE for named date-only/timezone, recurring-task and stale/ambiguous selection tests. Prior managed recovery retained. M6 physical loss/return is an explicit release acceptance blocker, not evidence of a current defect. |
| Static image or success callback can hide overlay/focus/native transition regressions. | Medium/high depending on lost interaction; ordinary M7 motion acceptance retained, existing NER001/002/010 and fixture evidence used. PR533 Reports loading and duration discrepancies were corrected and re-observed within recorded scope. Whole-app transient audit remains row 14 OPEN; no speculative cosmetic patch. |
| Shared custom IPC, unexpected resource load or external URL opening may escape a local window trust boundary. | High if lower-trust content is admitted. PR532 production CSP and explicit HTTP(S) opener scope corrected previous hardening gap, current contracts and packaged local assets/IPC/notes observed. ACCEPTED_LIMITATION for both trusted local windows sharing app commands; reconsider before remote/untrusted content. No general security PASS, no new positive external browser/audio observation. |
| Installed runtime behaves differently from instrumented/fixture executable; installer cleanup or sign-in can break retained data. | High; actual production MSI/NSIS smoke now COVERED_BY_EVIDENCE for the exact operations below. Real tray menu/sign-in/remaining visual acceptance stay OPEN, not manufactured successes. Resident user installation deliberately untouched. |
| Validation fixture may accept old startup evidence, stale tree or downstream artifact error rather than prove intended execution. | High evidence-integrity impact; NER003/004/005/006/011/012 guards retained. PR534 startup readiness requires a new process-associated startup row, not merely a pre-existing SQLite file; bounded waits and consistent read transaction. No stale evidence substitution. |

Prioritize high-impact data loss/identity/clock/security paths over cosmetic differences; no unsupported new application defect established. Existing confirmed defects were repaired via PR531–533 with focused regression and exact source validation. Row 12 is an engineering audit disposition, not a claim that every possible failure is excluded. No new tests of the user's Windows profile. Retain release HOLD for outstanding installed tray/sign-in, actual HDMI, final candidate evidence matrix and whole-app transient review. Any materially changed application source invalidates the affected audit slice only.

### Hosted production installation receipt

[Run 51308057957](https://github.com/MariosGiannakaras/Narro/actions/runs/51308057957), job 158499797991, exact head `a4f6571394aa3937fc8a114ae181290be1039bac`, **SUCCESS**. Actual uninstrumented production build, fresh disposable GitHub Windows VM (no resident Narro process/registry/profile). Read the completed job log and artifact metadata. The two installed executables differed from standalone only at offset 13534634 for the expected three-byte Tauri bundle-format marker (MSI/NSS).

| Observation | Result |
|---|---|
| MSI actual install, registry, launch and uninstall | PASS; HKLM, 0.1.0, installed executable matched marker-only. First startup schema 11, empty task/session/checkpoint tables. |
| Main close and recreation | PASS; Main HWND 262332 destroyed; new HWND 131626 in PID 1032; secondary PID 1556 exited 0, no duplicate primary/startup. Not a tray-menu click. |
| Synthetic task after MSI uninstall, NSIS install and launch | PASS; exact task/list identity retained, second startup row, schema 11, no implicit session/checkpoint. |
| NSIS actual install, registry, launch and uninstall | PASS; HKCU, 0.1.0, marker-only match. Both uninstalls retained synthetic data; quick_check ok and zero FK violations throughout. |
| Boundaries | Same-version cross-installer retention only; not a version upgrade, real tray Quit, sign-in, hardware HDMI or physical visual proof. Cleanup stopped only owned processes in disposable VM. |

Artifact [receipt 17652527331](https://github.com/MariosGiannakaras/Narro/actions/runs/51308057957/artifacts/17652527331), ZIP SHA256 `6c01d6a72a3c1568eb6d6018596176e419b491790c0764c53297c246d631c864`; [packages 17651639635](https://github.com/MariosGiannakaras/Narro/actions/runs/51308057957/artifacts/17651639635), ZIP SHA256 `9b88747fe646fe80a1de36fab8761bc0a10f23d3a9b281cf6d05df92d54a2ea5`. Metadata digests agree with upload logs; ZIPs not independently downloaded/rehashed in this checkpoint.

- Standalone EXE: `f25f09e5a9196d98c7d2ac0df63a903d2c282d2555f54a7458a022a2830916a4`.
- MSI: `a5ed6c6b3ba2fb53ab5ad1c1252fcd7ac63710489d5721c3e22a123f5d11e46f`; installed EXE `d46f97d00dbda7608aa3354372500343f4d5ef9bc60003a58adea21f201dc69a`.
- NSIS: `a6dcdc2950c11007e0841c6ca03229c0ba0995ef9165b5c9fbcc204915c492d4`; installed EXE `567095252d523502bb2bcf3172d2e050324750897ef92f7520a1c9832915b51d`.

PR534 regular CI: validation/fast PASS, Windows IN_PROGRESS. No merge yet. Retain actual hosted evidence independent of PR integration. Row 8 not closed at this checkpoint; reconcile final package identity and remaining installer-specific upgrade scope against already accepted row 2 before deciding. No repeat of either successful installer just because tracking Markdown changed.

## December 23 independent review / dependency overlay

Application baseline `24c090698fe122c0972e62428456419a4ebb1b83`, tree `9182db04106ee35948be5a634766116801ade0ea`. Starting main `76947932dde99db2dda4db04f375ac471a63493f` differs only in seven tracking Markdown files. PR533 exact-head [CI50796943664](https://github.com/MariosGiannakaras/Narro/actions/runs/50796943664) passed all three gates. [Resulting-main 50801864183](https://github.com/MariosGiannakaras/Narro/actions/runs/50801864183) validation succeeded; fast and Windows jobs skipped as identical-tree duplicates, not newly executed. Rechecked named Windows tests and fast logs, not a new local execution. The main Rust library suite logged 494/494 PASS; separate suites also ran.

| Architecture / historical risk | Current evidence and disposition | Remaining limit |
|---|---|---|
| Domain and SQLite: NER007/009/013/014, stable identity, stale readers and competing writers | Retain earlier M2/M4/M5 acceptance and the exact fast single-flight/freshness contracts. Current Windows logs include repeated_reorder_changes_only_positions_and_preserves_exact_identity_set, repeated_scheduled_lane_moves_and_reorders_preserve_identity_count_and_schedule, recurrence_replace_existing and quick_clear_schedule. No post-PR524 schema/identity/order writer change. Forced v10→11 rollback/retry and child-process recovery are already evidenced in PR531. | Installed version-to-version upgrade is a different claim. |
| Timer/session/history: NER015, old poisoned lock, lifecycle/power and time reversal | PR531 samples under lock, passes power tick via callback, releases guard before deferred reports; normal shutdown requires final checkpoint before exit. Current CI passes contending_timer_workers_observe_monotonic_commit_order, timer_process_recovery and failed/retained/recovered paused-edit regressions. Original poison trigger UNKNOWN; proven ordering guard is not a retrospective root-cause claim. Prior local 65s completion and isolated 120s metadata-edit probe retained. | Forced stop is not actual tray Quit. Native sleep delivery not newly observed. |
| Calendar/recurrence/monitor identity | Exact logs confirm date_only_schedule_remains_calendar_stable_across_timezone_changes, persisted_sunday_date_only_schedule_never_gains_a_timezone_or_changes_calendar_date, timed_schedule_keeps_its_instant_when_display_timezone_changes, ambiguous_monitor_identity_is_never_an_automatic_return_target. Keep managed display recovery and M8 monitor-label/preview acceptance. Post-PR524 topology delta is power sampling only. | Enumerated physical HDMI disconnect/reconnect remains deferred, once for M6 and rows 5/17. |
| Native composition/geometry: NER001/002/008/010 | Retain Dec19 ordinary-use Motion v4 decision and accepted drag/shadow behavior. No subsequent motion/placement renderer change. Prior Main destruction, same-PID recreation and Focus survival retain their observed scope. | Real installed tray icon, menu Show and Quit; full transient sweep row 14. Do not revive retired strict A/B gates. |
| Packaged local trust boundary: NER007/009/013/014 | PR532 restrictive CSP and HTTP(S) opener allowlist; current exact config and explicit Note URL contracts PASS. Source search found only explicit-click TaskNotes openUrl and static whitelisted icon dangerouslySetInnerHTML. Both trusted local WebViews share registered custom commands; accept documented local-only boundary, revisit before admitting lower-trust content. Earlier optimized QA package observed local IPC/assets/notes. | No global security guarantee; positive browser launch/audio under changed policy unobserved, no known exploit. |
| Reports/elapsed presentation | PR533 shared integer duration formatter preserves exact ledger; prior local 65s observation now aligns Board and Reports. Back stays actionable while initial Reports data loads, inert placeholders, retry/error and export guards remain. Current fast Task-card and Reports contracts passed. | Archive comparison is code/fixture scope; no new native claim. |
| Delivery/provenance: NER003/004/005/006/011/012 | Exact CI and merge trees distinguish duplicate gates from fresh runs; production installer extraction matched only Tauri format marker previously. PR534 adds actual disposable VM installer/lifecycle smoke; corrected a readiness race before relying on old DB startup rows. | PR534 exact CI and hosted smoke pending. No user-host mutation or release publication. |

### Reuse and residual routing (rows 11, 12, 14, 17)

Preserve the existing 176-entry ledger (142 RETAIN, 33 DELTA, one DEFERRED) and linked source receipts below. This overlay maps the post-PR524 application deltas, not 176 new manual checks. Reuse unchanged identity, recurrence, notes, placement, keyboard, report-query/export and motion results; apply the clock change only to timer/recovery and shared dependent interaction; apply PR532 only to packaged resource/IPC/URL scope; apply PR533 only to elapsed presentation and Reports entry. Earlier real tray/position and autostart results retain their original scope, but the final installed path and sign-in are RC_ONLY. Final exact RC identity is not yet frozen, so row 11 is not checked. Row 12 evidence review advanced; keep it open until the remaining candidate-risk dispositions are reconciled. Row 17 nonhardware anti-regressions have existing scoped evidence above and in the integrated review below; do not repeat them solely because of a new SHA. Hardware clause remains open.

Row 15's 38-state static acceptance remains intact; PR533 compared 198 PNGs (176 identical, 22 reviewed changed regions) and did not prove whole-app motion. For row 14 preserve the previous accepted Home/list/Focus/Timer/Reports/Preferences source comparisons and the observed Reports entry correction. Short Home/Board loading observations are not confirmed disruptive defects. Remaining cold/warm, error/retry, overlay/menu/focus/scroll, tray return and hardware transition coverage must be reconciled against the actual RC and observed where missing, not inferred from static CI. No speculative UI change.

### Independent installation check

[PR534](https://github.com/MariosGiannakaras/Narro/pull/534), exact head `a4f6571394aa3937fc8a114ae181290be1039bac`. Adds only `.github/workflows/installed-candidate-smoke.yml` and `scripts/verify-installed-candidate.py`. Builds production configuration (not runtimeVisual fixture, not instrumented physical EXE). A guarded disposable hosted Windows runner refuses existing Narro processes, registration, installation or profile, exercises actual MSI/NSIS installs, verifies installed executable identity and SQLite startup/integrity, Main destruction and same-PID recreation, then checks retained synthetic task identity across uninstall/reinstall. It records source/run/hashes and actual outcomes. Same-version cross-installer retention is not a version upgrade; owned-process cleanup is not tray Quit; no real sign-in, HDMI or user-host test. [Regular CI](https://github.com/MariosGiannakaras/Narro/actions/runs/51308058086) validation/fast PASS and Windows RUNNING; [dedicated smoke](https://github.com/MariosGiannakaras/Narro/actions/runs/51308057957) RUNNING. No new checkbox closed on submission. Release HOLD.

## Windows follow-up | 2026-12-21

[PR532](https://github.com/MariosGiannakaras/Narro/pull/532) at `ca50e9f825fb3304d31540326a3fb083a2db727c` merged as `8d2ed5a2` after [3/3 CI](https://github.com/MariosGiannakaras/Narro/actions/runs/50795299671). [PR533](https://github.com/MariosGiannakaras/Narro/pull/533) at `98337b1a619e2acc35d62fc83f05525bb90a382c` merged as `24c09069` after [3/3 CI](https://github.com/MariosGiannakaras/Narro/actions/runs/50796943664). Both merges matched validated Git trees. [Main 532](https://github.com/MariosGiannakaras/Narro/actions/runs/50798854905) and [main 533](https://github.com/MariosGiannakaras/Narro/actions/runs/50801864183) succeeded, skipping duplicate jobs. Latest application tree `9182db04106ee35948be5a634766116801ade0ea`. CI physical artifact 17438391369 matched source, run and 5/5 manifest sizes and hashes. Its instrumented executable was not launched.

The following scoped checks used optimized local Tauri builds (QA identifier `com.mariosg.Narro.M10QA17f5`, existing synthetic profile). No installed user data was used. Both processes were stopped explicitly after observation. This gives no new tray Quit verdict. The [draft evidence](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-c80fb4ef0c1c609e98cb) was downloaded again and all four ZIP digests matched. The capture packets include EXE hashes and clip checksums.

| Change and prior evidence | Observed result | Remaining scope |
|---|---|---|
| 6, display. PR532, `m10-policy-ca50e9f8.zip`, SHA256 `cb8ef1873289cda25fcdb363f057fee75f235a0e9e60ed9c408e72a5b51f1230`. | PASS ordinary configuration. Windows 96×96 DPI, ClientAreaAnimation and MinimizeAnimation true, MinAnimate 1. Neither isolated WebView profile has a zoom override. In the 1000×700 client the 13rem sidebar ends at pixel 207. In 340×700 Focus the 32px control spans x224–255. Together these confirm effective 100% rendering without changing preferences. | Measured rendering, no direct WebView zoom API query. HDMI remains deferred. |
| 12, packaged content. PR532 PID 4532. Previously both local windows inherited default opener permissions and no production CSP. Browser fixtures alone cannot verify packaged IPC. | Home assets, Reports data, Preferences monitor thumbnail and Focus Notes open/close worked. Paused task remained at 00:05. Omitted monitor thumbnail from evidence for privacy. Config and Notes activation contracts passed. | No external browser launch, sound playback or installed build claim. |
| 13–14, elapsed time. PR533 PID 9736. CONFIRMED_DEFECT in presentation. TaskCard rounded up while Archive truncated and Focus rounded to nearest. Whole-minute tests miss this. | PASS for Clock check. Before, Taken 2m vs Focus and Reports 1min. After, board 1m and Reports 1min. Read-only SQLite 65s with adjustment 0, quick_check ok and no FK violations. Shared integer formatter covers short positive intervals, ties, hour carry, invalid input and large integers. Archive retry harness now imports it. | Estimates and exact clocks unchanged. Focus and task summaries retain a one-minute minimum for positive time. Independently rounded report totals can show zero for less than 30s. Archive verified by code and tests only. |
| 14, Reports entry. Before, `main.mkv` at 12.800–13.000s replaced a centered loading message with a full grid. After, `m10-reports-98337b1a.zip`, SHA256 `c3637e3de4c10fc566a87d64426b3f635f6ff2f56535f455274ff13bbf2a1d77`. | PASS for this entry. At 4.933s Back and Reports are already in position with inert placeholders. At 5.067s real data fills the view. Back remains available. No artificial delay. Existing query, failure, retry and PDF guards passed. | Short Home and board loading states at 11.783–11.800s and 17.433–17.500s recorded as observations. No functional interruption seen. Revisit if disruptive at normal speed. Whole-app review remains open. |

**Row 12 risk disposition.** Both local surfaces load packaged React code and share task operations. The production policy denies unspecified resource types and confines scripts to local assets. Inline style attributes support dynamic geometry. Local IPC, images including the monitor preview, local fonts and media have explicit rules. Dev HMR has a separate policy. TaskNotes can request explicit HTTP(S) links through the scoped opener. See [Tauri CSP](https://v2.tauri.app/security/csp/) and [opener](https://v2.tauri.app/plugin/opener/). This reduces resource and URL exposure. It does not isolate the application's own commands by window. `build.rs` uses the default builder and `lib.rs` dispatches the same registered commands for both trusted surfaces, including data mutations. Accept this shared trust boundary for the current local-only design. Revisit before introducing remote content, plugins that render untrusted markup or a lower-trust window. The physical tracing handler is feature-gated. No global security verdict.

**Row 15 delta.** Compared CI artifacts 17378730675 and 17436577821 by filename. All 198 dimensions matched, 176 images were RGBA-identical. Reviewed paired thumbnails for 22 changed regions, including expected elapsed-minute changes and minor rendering differences. No new obvious layout break observed at review scale. This static comparison does not certify motion. See `m10-visual-delta-98337b1a.zip` (SHA256 `08f4db497fa607386579e60c9559ee66b1a6b6618551fef1ffe44dac85b08c33`) for current images, checksums and changed bounds.

**Reuse boundary.** Preserve PR531 clock ordering, SQLite and motion evidence. Reuse earlier visual comparisons outside these changes. Supersede the old Reports entry and minute labels above. The PR533 production MSI and NSIS supersede PR531 package hashes. Extracted executables each have 17,148,416 bytes. Only offsets 13492082–13492084 differ from the standalone EXE (UNK → MSI/NSS). See `m10-packaging-98337b1a.zip`, SHA256 `39dc7f20f60658697b7fc494b474c7047574797b53beb57450faa27f418a4725`. Existing NSIS registration precludes a clean test on this profile. Use disposable Windows for install, upgrade, tray and sign-in. Keep release on hold.

## PR531 integration receipt | 2026-12-21

[PR531](https://github.com/MariosGiannakaras/Narro/pull/531) merged with a head SHA guard at `5994df21051833235b48daae214005e87afce845`. [PR CI](https://github.com/MariosGiannakaras/Narro/actions/runs/50654771269) passed all three jobs. The exact head and merged main share Git tree `2be40d90d45045143492864ebcc9924940ca4a3a`. [Resulting-main CI](https://github.com/MariosGiannakaras/Narro/actions/runs/50776848512) succeeded via the validation gate. The fast and Windows jobs were skipped as duplicates. Downloaded physical artifact 17379110692 and verified the source SHA, sizes and SHA256 for all five manifest entries, including physical EXE `ff8557cc406bc6474d495a86a5609b32dd73e9dc17de19855abab101dffd5390`. That instrumented executable was not used for the isolated session below. No release published.

Closed rows 1, 2, 6, 7, 10, 13, 15 and 16 including the follow-up above. Remaining rows are mixed acceptance work. The original symptom of the historical poisoned lock has no proven cause.

Basis [PR531](https://github.com/MariosGiannakaras/Narro/pull/531) at `17f5cd412586754fb3a6811f45f1020cdcbd0d71` compared to application `2f60b226`. The table enumerates the 176 top-level M1–M9 ledger entries, including implementation and documentation work. These are **not** 176 physical tests. IDs are local ordinals with immutable links to the full criteria. Earlier verdicts remain scoped to their receipts. This inventory does not imply a native pass for each item.

- RETAIN preserves prior accepted scope. The diff changes launcher/tray assets and serialized clock sampling. There is no new schema, layout, motion, scheduling, reporting query or persistence writer. Do not replay old journeys.
- DELTA preserves the underlying result and routes only clock ordering, recovery and installed lifecycle interactions to shared M10 checks. No independent rerun per row.
- DEFERRED is M6 physical loss/return only. Keep the existing managed topology result separate.

## Evidence by milestone

- [M1 evidence entry point](../work-log/2026-10-03-chatgpt-m1-pr216-main854-closure.md)
- [M2 evidence entry point](../work-log/2026-09-03-chatgpt-m2-completion.md)
- [M3 evidence entry point](../work-log/2026-09-05-chatgpt-m3-timer-reliability-boundaries.md)
- [M4 evidence entry point](../work-log/2026-09-07-chatgpt-m4-reminder-physical-acceptance-pass.md)
- [M5 evidence entry point](../work-log/2026-12-08-windows-pre-m10-checkpoint.md)
- [M6 evidence entry point](../work-log/2026-12-14-pr524-m6-notes-main-recreation.md)
- [M7 evidence entry point](../work-log/2026-12-19-m7-integration-and-evidence-reconciliation.md)
- [M8 evidence entry point](../work-log/2026-12-15-chatgpt-pr528-resulting-main-closure.md)
- [M9 evidence entry point](../work-log/2026-12-08-chatgpt-reports-filter-admission-and-final-residual-routing.md)

The [physical routes](M5_M9_PHYSICAL_CASE_ROUTES.md) and [cross-recording review](../work-log/2026-12-09-chatgpt-residual-cross-recording-acceptance.md) supply earlier case context. The Dec19 integration receipt supersedes previous M7 holds. [Placement and Windows-managed recovery](../work-log/2026-12-08-two-display-verification.md), [native recurrence](../work-log/2026-12-08-recurrence-and-taskbar.md), [working-set samples](../work-log/2026-12-13-pr524-main-snap-and-m1-quiet.md) and [autostart](../work-log/2026-09-03-chatgpt-autostart-restart-validation.md) have distinct scope. Hardware removal, sustained memory stability and sign-in for a newly installed release cannot be inferred from them.

## PR531 engineering review and release decision

**HOLD for release.** This candidate changes two runtime surfaces. Keep ordinary Motion v4, the selected shadow treatment and accepted drag/placement behavior. Do not treat the hosted fixture run as proof of the installed desktop. Recheck only the deltas below on an equivalent final tree.

| Area and failure mechanism | Disposition and evidence |
|---|---|
| Time ordering, high impact under contention | CONFIRMED_DEFECT by source ordering. A tick could sample t1, be preempted while another command commits t2, then trip the backwards-time guard in advance_controller_to. Single-threaded happy paths and orderly tick streams cannot exclude this. PR531 samples under the state mutex for tick, transition, power and final checkpoint. Windows power sampling follows the same lock. Four workers took 400 samples in serialized order. No claim that this caused the historical poisoned mutex. |
| Lock ownership and events | TimerService returns explicit poison errors. Deferred reports are constructed before the guard and published after release. Normal Quit suppresses overlapping requests and waits for a successful final checkpoint. Local poison, retry and report-order tests passed. Original poison trigger UNKNOWN without a first-fault trace. |
| SQLite upgrade | COVERED_BY_EVIDENCE for a v10 file with retained list/task. An index collision on the second v11 statement forced an error. Reopened at v10, removed the synthetic collision, upgraded and reopened again. Retained identity, NULL icon, quick_check ok and zero foreign-key violations. No production schema change. |
| Crash and ledger | COVERED_BY_EVIDENCE at runtime/storage level. Child exit code 73 while a write was uncommitted after a 300-second checkpoint. Reopen discarded that write and preserved paused session and task IDs. 100 synthetic resume/pause cycles added 300 seconds. One 600-second result agreed with task total. No open session, quick_check ok, foreign keys clean. This does not measure work after the last checkpoint or OS power loss. |
| Task identity, recurrence and scheduling | Retain M2/M4 and M5 receipts. Existing quick_clear_schedule_regression and recurrence_replace_existing suites include rollback and stale writer behavior. No writer change. Sleep policy snapshots and six session-policy cases passed. Actual OS suspend delivery remains separate. |
| Reports and shortcuts | No query or keymap change. Reuse prior report-to-SQLite, export and monitor results. Observe only a new timed task through completion and Reports in the candidate interaction check. |
| Window lifecycle | Prior Main destruction and Focus survival stand. Tray icon source changed. Observe new identity, Show, Quit and checkpoint recovery together. Win+Arrow unobserved, Windows 11 hover layouts outside this Windows 10 host. |
| Branding | Original script copied a generic launcher bitmap into the tray. Launcher now uses the square SVG, tray uses the dedicated transparent symbol. Preparation and config checks passed. No header redesign. |
| Performance | Dec13 median compact idle CPU 0.712% of one core, working set 373.3 MiB and private 237.2 MiB. Keep baseline only. Clock read moved inside lock. Assess contention with active timer and measure a separate quiet sample without recording. Short samples cannot certify absence of leaks. |
| IPC, notes and privacy | Checked local main/focusSurface capabilities, separate caption and drag permissions, explicit TaskNotes click and HTTP(S) validation in persistence. At PR531 production CSP was null. See PR532 above. Registered app commands lack a per-window allowlist in build.rs. At PR531 hardening decision OPEN, no exploit or global security PASS inferred. Evaluate local scripts, inline style dependencies, IPC, images, fonts and sounds in both packaged WebViews before enforcing a policy. See [Tauri CSP](https://v2.tauri.app/security/csp/) and [capabilities](https://v2.tauri.app/security/capabilities/). |

Focused Windows local results at 17f5cd41: 48 selected library cases, one process recovery, two recovery regressions, six sleep-policy cases, three frontend contracts (timed-alert runtime, task metrics, M6 parity), rustfmt and all-target all-feature Clippy with warnings denied passed. The two process-test executions before and after the clock change count once here. [Exact PR CI](https://github.com/MariosGiannakaras/Narro/actions/runs/50654771269).

## Windows evidence and disposition

[Verified private draft packet](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-c80fb4ef0c1c609e98cb) SHA256 `0fb62048c6e1f2e8ba03223adfbe171a039f95f36560b50851151d89caf9c04d`, downloaded and matched. Three H.264 window clips (30s, 42s, 28s), observations, markers, sample series, package hashes and fixture inventory. No raw desktop or profile data. The first GDI captures were blank. Switched to Windows Graphics Capture for completion, Reports and restart. Earlier setup and pause were observed live. No new frame-continuity verdict.

**Scope.** Local production EXE `1ff8c5dcae213ff9b5fc11d297fda2de29b0c681ebd09c170727e069f981c067`. Separate optimized QA EXE `8ca56b735e55f54cc0fb93472cf2ae29060619916cc2ee16cb677e699d56508b` with identifier com.mariosg.Narro.M10QA17f5, same built frontend, no runtimeVisual flag. Missing optional MSVC debug symbols generated LNK4099. No application profile or system preference was replaced.

| M10 row | Result and boundary |
|---|---|
| 1 | PASS isolated first launch. New database v11, empty Home and no implicit timer. |
| 2 | PASS schema v10 to v11 including rollback and retry. Installed upgrade remains separate under 8. |
| 3–4 | REUSED_VALID previous Close/Focus survival and tray/position behavior. NEW_CHECK_REQUIRED installed tray symbol, Show, actual Quit and exit on the new package. Taskbar was not targetable in Computer Use. Forced stops are not Quit. |
| 5 | REUSED_VALID managed recovery. Physical HDMI deferred under M6. |
| 6 | Scoped 96 logical DPI, 2560×1080 at 144 Hz, MinAnimate 1, fresh default zoom without overrides, Main 1000px client and Focus 340px. Zoom inferred from profile and geometry, no independent live WebView API readback. |
| 7 | PASS en-US and en-GB formatting fixtures in fast gate. Local 12h rendering observed. Native 24h environment unobserved, no machine preference change. |
| 8 | Production MSI and NSIS built and extracted. Both payloads 17,139,712 bytes. Only offsets 13484642–13484644 differ from the production binary, matching Tauri's UNK → MSI/NSS format marker. MSI ALLUSERS=1. Existing NSIS 0.1.0 registration uses the same product key. [Prior MSI scope](../work-log/2026-10-14-pa354-fixture-repair-and-msi-checkpoint.md) retained. No in-place overwrite or uninstall. Use a disposable Windows environment for the missing installed claims. |
| 9 | Previous sign-in PASS retained. New installed autostart requires coordinated real sign-in. |
| 10 | PASS implementation. Canonical launcher and tray assets inspected. Installed visibility remains with 3. |
| 11 | 142 retained ledger entries, 33 shared deltas and one deferred. This inventory does not replace final per-case binary reconciliation. Never add these to the earlier 49-case count. |
| 12–13,17 | New timer sample-order guard and isolation tests above. Native PID 10216, synthetic Today task → Focus running → paused at 15s → resumed → completed. SQLite 65s closed Work, Reports Overview/Sessions one task, one session and 1min. Forced exit after completion, PID 21148 reopened identical data. Two startup records, zero open sessions or checkpoints, quick_check ok and zero FK violations. QA process stopped. No live sleep test. |
| 14–15 | CI artifact 17378730675, 198 PNGs decoded and indexed. Sampled paired dark/light shell, Home, Reports, Floating Timer, Focus and preparation fixture. The nearly blank Ready hierarchy is intentional fixture content. Artifact 17378452475 has 63 PNGs, same 96 DPI Focus HWND in all three settled states. Static CI is not whole-app native or pixel parity. Remaining reference coverage must be reconciled before closure. |
| 16 | Idle Reports without recorder, 60.655s and seven samples. 14 stable process IDs, CPU 0.72% of one core, summed working set 800.9 → 798.6 MiB, private 529.3 → 525.8 MiB. Shared pages may repeat across processes. No growth in this window. Long-term leaks unassessed. |
| 18 | HOLD. Do not publish a release or activate M11/M12. Resolve remaining installed lifecycle, visual coverage, security disposition and hardware boundaries before final sign-off. |

## Historical checks in priority order

1. **Installed lifecycle** — Use a disposable Windows user or VM with no production registration. Verify the final installer, tray visibility, Show and real Quit with process exit, then sign-in and persisted data. Reuse earlier placement behavior. Never remove the existing registration as setup.
2. **Security** — Decide and test the policy on packaged Main and Focus. Both documents load local modules. Vite also emits fixture entry points. Restrict command exposure only after pairing each window with its required operations. IPC, preview images, Notes, sound and export need explicit compatibility coverage. This is a hardening gap, not an observed compromise.
3. **Evidence reconciliation** — Finish state-specific reference comparisons, candidate dependencies and remaining native coverage. Preserve practical M7 acceptance and M6 hardware deferral. No fresh run based only on a different commit.
4. **Release decision** — Hold for unresolved high-impact risks and required installed checks. Record material user-visible issues with a single owner and scoped retest. Defer negligible cosmetic differences. Sign-off requires updated final evidence.

## Integrated regression and animation review | 2026-12-21

Rows 13 and 16 accepted for the integrated tree. [Supplementary draft evidence](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-c80fb4ef0c1c609e98cb) file `m10-coverage-17f5cd41.zip`, SHA256 `177bee42c787d726cd08d71efcb787d051295bd923c68cdbb951b2ab4b243493` verified by download. Includes the successful Rust execution list and standalone metadata probe. CI50654771269 logged 597 successful Rust executions including observer tests, 596 distinct printed names. The local probe is separate.

- **Identity, schedules and recurrence.** Confirmed exact-head passes for repeated scheduled lane moves with invariant identity/count/date, repeated recurrence materialization, quick-clear rollback and timezone/Monday projection. Existing M2/M4 and native recurrence results remain scoped to those operations.
- **Timing and persistence.** The pipeline exercised interrupted upgrade, concurrent workers, process recovery, both work segments after pause, failed paused edits and later recovery. Additional isolated test on documentation head 60a00b92 used two connections. A second writer saved a rich Note and updated the title at 60 seconds of running Work. A stale title update failed. The checkpoint was byte-identical, session ID remained unchanged and both session and task time reached 120 seconds. No UI-level metadata claim beyond the Dec14 native receipt.
- **Interactions.** Fast gate covered Home/list and archive mutations, Reports Sessions single flight, keyboard/focus restoration, Windows shortcut dialog geometry, explicit URL activation and reduced-motion behavior. The packaged Focus runtime and local task-to-Reports route cover the integrated paths. The actual hardware hotplug clause of row 17 remains deferred, with no second managed simulation.
- **Motion and idle.** Confirmed the exact-head raster test `panel_task_rows_keep_their_native_pixels_in_both_directions`, task hover geometry, compact resize/idle contracts and Motion v4 choreography. Reuse the [ordinary native correction](../work-log/2026-12-15-pr524-m7-native-row-fix.md) and three recorder-free Compact samples. No motion, rendering loop or polling interval changed in PR531. The Reports idle observation above showed no sustained busy loop. This accepts the animation-specific criterion only. It does not certify every frame, all memory behavior or all surfaces.

## December 21 visual reconciliation

Row 15 accepted for the 38-state screenshot checklist. [Additional draft packet](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-c80fb4ef0c1c609e98cb) `m10-visual-20261221.zip`, SHA256 `68a46e8ce8b80ef485f41f6cf7a1a6aa0899c70183910434db4803560105cb2c`, downloaded and matched. Seven Edge fixture images and one Windows window recording. No new visual implementation or system changes. Row 14 remains open for whole-app transient behavior. Static samples cannot certify transitions or every control in each theme.

Compared against [calibrated references](BLITZIT_VISUAL_CALIBRATION_TRACKER.md) and selected original screenshots at d16cd5c9. SS-C04/05/16 show the outlined Create tile, subdued previews and centered Open. The Narro plus has a filled circular backing and its menu can cover the button until dismissed. Both controls remain legible in their respective states. SS-C07–09 use compact grouped Preferences. Narro retains hierarchy and right-aligned controls while using Windows monitor cards and additional settings. The dark Sessions source shows inline editing inside the overlay, mirrored by the two theme fixtures. Accepted differences in density and icon treatment at ordinary size. Historical Tool Finder examples provide context only.

The noninteractive Home sample has no actions. Used list-card-states to check Open after Escape instead. Focus fixtures disable queued task mutation. On the isolated PR531 application, checked the ordinary row with a paused task and queued task. Notes opened during pointer interaction. More displayed Schedule, Change list, Duplicate, Delete in [the recorded order](../work-log/2026-10-02-1602-chatgpt-blitzit-pass3-ve003.md), all inside the 340px window. Escape closed only the menu and restored the trigger outline. Notes stayed visible and time stayed at 00:05. No menu command was invoked. Forced QA cleanup is not Quit evidence.

## Screenshot evidence crosswalk

UI_UX_SPEC section 16 mapped to CI artifact 17378730675 by file stem. Both theme files were decoded for each stem except the three Preferences scroll positions. Mapping a related fixture does not establish that a specific control was open, hovered or pixel-matched. Use saved fixture DOM and previous references before requesting a missing state. Reduced motion is existing CI evidence only.

| Checklist | Fixture family | Scope |
|---|---|---|
| Home dark | home | Fixture available |
| Home light | home | Fixture available |
| list card rest/hover/Open | list-card-states | Study overflow in CI, Open centered after Escape in Edge |
| list overflow menu | list-card-states | Fixture available |
| Create List tile | list-card-states | Dashed Create tile with plus and label in list-card-states |
| Create/Edit List modal | list-editor-create, list-editor-edit | Fixture available |
| Search palette | search-palette-results | Fixture available |
| four-column board | list-board | Fixture available |
| inline Add Task | task-card-states | Inline create in task-card-states and Dec20 live Today entry |
| normal task with EST + Time Taken | task-metrics | Fixture available |
| scheduled group | list-board | Today scheduled count and scheduled state card |
| overdue group | list-board | Today overdue marker and contrasting state card |
| task hover/actions | task-card-states | Action-revealed state with controls in both themes |
| Notes-expanded task | task-notes | Fixture available |
| subtasks-expanded task | task-subtasks | Fixture available |
| destructive confirmation | archive-done-delete-confirm | Fixture available |
| Archived Lists empty | archive-lists-empty | Fixture available |
| Archived Done Tasks + filter | archive-done-filter | Fixture available |
| Preferences upper/middle/lower | theme-settings-preferences-upper, theme-settings-preferences-middle, theme-settings-preferences-lower | Light scroll captures plus dark Edge views through shortcuts |
| Windows Shortcuts modal | theme-settings-shortcuts-dialog | Fixture available |
| Reports Overview top | reports-overview | Fixture available |
| chart tooltip | reports-overview | Fixture available |
| Reports lower cards | reports-lower | Fixture available |
| list filter | reports-list-filter | Fixture available |
| date-range picker | reports-date-picker | Fixture available |
| Sessions dashboard | reports-sessions-populated | Fixture available |
| Sessions task-detail inline edit | reports-sessions-detail | Time field and confirm control visible in task overlay |
| Focus Panel normal | focus-panel | Fixture available |
| active card | focus-panel | Fixture available |
| focus hover actions | focus-panel-live-actions-focus | Action rail reached on native queued row and fixture |
| Focus Notes expanded | focus-panel-notes-expanded | Fixture available |
| focus overflow menu | focus-menu.mkv | Native QA menu and Escape, see follow-up above |
| paused state | focus-panel-paused-metrics | Fixture available |
| Time's Up/overtime state | focus-panel-time-up, focus-panel-overtime | Fixture available |
| break state | focus-panel-break | Fixture available |
| Floating Timer collapsed | floating-timer | Fixture available |
| Floating Timer expanded/subtasks | floating-timer-expanded | Fixture available |
| reduced-motion variants for representative animated interactions | focus-editor-m7-integration | Fixture available |

## Frozen ledger

| Requirement | Summary | Route |
|---|---|---|
| [M1.01](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L113) | Create a Tauri 2 + React + TypeScript scaffold targeting Windows 10/11 x64. | RETAIN |
| [M1.02](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L114) | Add Rust modules for app state, persistence, timers, scheduling, and window coordination. | RETAIN |
| [M1.03](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L115) | Add SQLite plus migration harness; create migration 0001 even if the initial schema is… | RETAIN |
| [M1.04](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L116) | Validate the replacement composition still uses only two initial webview windows: main… | RETAIN |
| [M1.05](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L118) | Prove programmatic create/show/hide/destroy/recreate/focus behavior for main without… | RETAIN |
| [M1.06](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L123) | Validate Focus Panel, compact Timer and expanded Timer presentations inside the single… | RETAIN |
| [M1.07](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L129) | Prove Panel ↔ compact Timer ↔ expanded Timer switching on the same persistent secondary… | RETAIN |
| [M1.08](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L134) | Revalidate always-on-top and skip-taskbar behavior for Floating Timer presentation on the… | RETAIN |
| [M1.09](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L135) | Revalidate Windows monitor enumeration and left/right positioning for Focus Panel… | RETAIN |
| [M1.10](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L139) | Revalidate display-topology change handling for the replacement host:… | RETAIN |
| [M1.11](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L144) | Prove global shortcut registration and conflict/error handling. | RETAIN |
| [M1.12](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L147) | Prove tray/background lifecycle plus explicit Quit. | DELTA |
| [M1.13](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L150) | Prove local Windows notification delivery while process remains running. | RETAIN |
| [M1.14](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L153) | Prove Windows autostart can be toggled locally and launches Narro after Windows… | DELTA |
| [M1.15](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L157) | Revalidate the consolidated focusSurface frontend entry/bundle remains Focus-only and… | RETAIN |
| [M1.16](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L158) | Re-measure replacement floating-only steady-state CPU and process memory with the main… | RETAIN |
| [M1.17](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L161) | Record the replacement composition measurements and obvious WebView2/process contributors… | RETAIN |
| [M1.18](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L162) | Reconfirm the M1 floating performance baseline supports the replacement… | RETAIN |
| [M1.19](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L163) | Add a minimal smoke-test harness for Rust commands/events. | RETAIN |
| [M2.01](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L191) | Define IDs and schema for lists, tasks, subtasks, notes, recurrence rules, reminders,… | RETAIN |
| [M2.02](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L192) | Implement list CRUD, ordering, archive, restore, permanent deletion. | RETAIN |
| [M2.03](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L193) | Revalidated narrow task-writer concurrency19: writer-before-read and controlled… | RETAIN |
| [M2.04](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L194) | Implement ordering within planning buckets as position changes on stable task identities. | RETAIN |
| [M2.05](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L195) | Implement task duplication as a new independent identity/copy. | RETAIN |
| [M2.06](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L196) | Implement EST, Time Taken, completion timestamp, scheduled date/time, recurrence… | RETAIN |
| [M2.07](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L197) | Distinguish date-only schedules from schedules with a specific local time in the… | RETAIN |
| [M2.08](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L198) | Implement subtasks with ordering/completion state. | RETAIN |
| [M2.09](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L199) | Implement rich-note storage using a constrained local document format. | RETAIN |
| [M2.10](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L200) | Implement preferences and schema defaults. | RETAIN |
| [M2.11](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L201) | Implement permanent-task-delete semantics so deleted tasks no longer appear in… | RETAIN |
| [M2.12](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L202) | Establish a persistence-first create/edit/move success boundary; future UI state must… | RETAIN |
| [M2.13](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L203) | Add deterministic fixture builders for tests. | RETAIN |
| [M2.14](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L204) | Add regression tests proving reorder/move cannot duplicate, alias, or silently delete… | RETAIN |
| [M2.15](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L205) | Add repeated reorder/move and scheduled-lane-move tests based on publicly reported… | RETAIN |
| [M3.01](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L224) | Implement session state machine: idle, running, paused, break, time-up/overtime. | DELTA |
| [M3.02](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L225) | Implement EST countdown mode. | DELTA |
| [M3.03](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L226) | Implement explicit Time's Up transition at EST expiry. | DELTA |
| [M3.04](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L227) | Implement Extend from Time's Up, preserving the same work runtime and exposing overtime. | DELTA |
| [M3.05](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L228) | Implement Done and Switch Task from Time's Up at the authoritative engine/runtime layer. | DELTA |
| [M3.06](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L229) | Implement Pomodoro countdown mode and automatic authoritative work -> break ->… | DELTA |
| [M3.07](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L230) | Emit automatic Pomodoro break/finish notifications exactly once at authoritative… | DELTA |
| [M3.08](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L231) | Implement the user-visible end-of-Pomodoro-break prompt/resume workflow per product… | DELTA |
| [M3.09](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L232) | Implement count-up mode. | DELTA |
| [M3.10](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L233) | Track actual work duration independently of displayed countdown. | DELTA |
| [M3.11](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L234) | Make pause/resume idempotent. | DELTA |
| [M3.12](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L235) | Implement skip and finish timer/session transitions. | DELTA |
| [M3.13](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L236) | Persist session transitions/timestamps without per-second SQLite writes. | DELTA |
| [M3.14](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L237) | Prevent duplicate unfinished focus sessions at the database layer. | DELTA |
| [M3.15](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L238) | Keep break sessions distinct from work sessions and exclude break time from Time Taken. | DELTA |
| [M3.16](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L239) | Atomically replace the open session at work<->break and task-switch boundaries; rollback… | DELTA |
| [M3.17](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L240) | Add durable runtime checkpoint/recovery and restore interrupted live sessions to the… | DELTA |
| [M3.18](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L241) | Couple task completion mutation and final timer/session close through one… | DELTA |
| [M3.19](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L242) | Integrate paused manual Time Taken edits with the authoritative runtime/session baseline… | DELTA |
| [M3.20](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L243) | Emit typed timer/session events consumed by both webviews; renderer/window lifecycle… | DELTA |
| [M3.21](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L244) | Add persistence regression proving one pause/resume/finish path excludes paused wall time… | DELTA |
| [M3.22](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L245) | Add source-derived pause/resume regression: 15m work -> pause -> wait -> resume -> 15m… | DELTA |
| [M3.23](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L246) | Add regression coverage for completing a live task after tracked work through the real… | DELTA |
| [M3.24](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L247) | Add crash/restart tests around running, paused, break, task-switch, Time's Up/overtime… | DELTA |
| [M3.25](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L248) | Define/test Windows sleep/resume behavior for no session/data loss. Default global policy… | DELTA |
| [M3.26](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L249) | Add long-duration/large-elapsed safety coverage so very long sessions cannot overflow or… | DELTA |
| [M4.01](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L275) | Implement Monday-based week classification. | RETAIN |
| [M4.02](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L276) | Implement official scheduling shortcuts: Today, Later today (+2h), Tomorrow, Next week… | RETAIN |
| [M4.03](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L277) | Classify scheduled tasks into Backlog / This Week / Today by Windows local date/timezone. | RETAIN |
| [M4.04](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L278) | Prevent future-timed Today tasks from auto-starting before due time. | RETAIN |
| [M4.05](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L279) | Preserve date-only schedule semantics without accidental timezone day shifts. | RETAIN |
| [M4.06](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L280) | Implement one-off local reminders. | RETAIN |
| [M4.07](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L281) | Implement recurrence presets and custom interval/unit/weekday rules documented in… | RETAIN |
| [M4.08](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L282) | Implement recurring parent in Backlog and Monday-of-due-week child materialization. | RETAIN |
| [M4.09](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L283) | Implement Replace Existing Tasks behavior. | RETAIN |
| [M4.10](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L284) | Implement recurrence detachment semantics while preserving already modified independent… | RETAIN |
| [M4.11](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L285) | Make recurrence materialization idempotent on startup/resume/date change. | RETAIN |
| [M4.12](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L286) | Add tray/background due-reminder processing while process is running. | RETAIN |
| [M4.13](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L287) | Format visible dates/times using Windows locale/system 12/24-hour convention by default. | RETAIN |
| [M4.14](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L288) | Add tests for DST, Monday/week boundaries, timezone changes, repeated startup, missed… | RETAIN |
| [M4.15](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L289) | Add regression tests ensuring moving a scheduled task between lanes cannot… | RETAIN |
| [M5.01](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L304) | RA01-A / scoped native CLOSED4/4: exactPR386 EXE7f10f66a normal/reduced cross-lane plus… | RETAIN |
| [M5.02](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L310) | Implement theme tokens for… | RETAIN |
| [M5.03](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L311) | Implement typography using Segoe UI Variable / Windows system fallbacks and tabular timer… | RETAIN |
| [M5.04](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L312) | Implement shared spacing/radius/elevation primitives. | RETAIN |
| [M5.05](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L313) | Implement shared motion primitives and duration/easing tokens from docs/UI_UX_SPEC.md. | RETAIN |
| [M5.06](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L314) | Implement prefers-reduced-motion behavior before adding component-specific animation. | RETAIN |
| [M5.07](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L315) | Implement accessible tooltip/popover/menu primitives with stable geometry. | RETAIN |
| [M5.08](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L316) | Establish a screenshot/visual-regression fixture harness for representative dark/light… | RETAIN |
| [M5.09](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L320) | App shell/navigation. | RETAIN |
| [M5.10](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L321) | Home dashboard/list cards. | RETAIN |
| [M5.11](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L324) | List-card rest, hover/Open, overflow-menu and create-list states. | RETAIN |
| [M5.12](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L326) | Create/Edit List modal with icon import, preset color selection, title, cancel/create… | RETAIN |
| [M5.13](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L328) | List board with Backlog, This Week, Today, Done. | RETAIN |
| [M5.14](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L337) | Task-card state model: normal, hover/action-revealed, scheduled, overdue, done,… | RETAIN |
| [M5.15](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L340) | Drag/drop or equivalent reorder/move behavior with stable placeholder/drop animation. | RETAIN |
| [M5.16](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L341) | Ensure hover actions use reserved/overlay slots and never reflow title/card geometry. | RETAIN |
| [M5.17](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L342) | Task creation and inline editing. | RETAIN |
| [M5.18](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L348) | EST and Time Taken display/edit states. | RETAIN |
| [M5.19](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L349) | Scheduling UI and recurrence editor. | RETAIN |
| [M5.20](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L357) | Subtasks UI. | RETAIN |
| [M5.21](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L361) | Rich task notes editor/viewer with clickable URLs. | RETAIN |
| [M5.22](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L363) | Require explicit click/keyboard activation to open note URLs; do not auto-launch links… | RETAIN |
| [M5.23](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L364) | Provide a larger/resizable Notes editing presentation in addition to compact inline focus… | RETAIN |
| [M5.24](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L365) | Use WebView/browser spellcheck where practical. | RETAIN |
| [M5.25](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L366) | List settings: name, icon, archive/delete flows. | RETAIN |
| [M5.26](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L367) | Search / quick-actions palette with keyboard-first behavior. | RETAIN |
| [M5.27](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L370) | Archived lists/tasks surfaces. | RETAIN |
| [M5.28](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L374) | Light/dark/system theme. | RETAIN |
| [M5.29](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L375) | Remove all account/trial/upgrade/cloud/integration controls. | RETAIN |
| [M5.30](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L392) | Reconcile confirmed production omissions discovered after Gate E without redoing the… | RETAIN |
| [M5.31](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L411) | P3-M5-01 — Today exposes source-style done/total Done progress while retaining the Today… | RETAIN |
| [M5.32](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L412) | P3-M5-02 — resting board tasks use an ordinal; hover/focus exposes completion plus… | RETAIN |
| [M5.33](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L413) | P3-M5-03 — drag presentation uses lifted-card feedback, live card-height… | RETAIN |
| [M5.34](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L414) | P3-M5-04 / B48: PR357 merged2378a632; PR/mainCI3/3SUCCESS, affected native/source… | RETAIN |
| [M5.35](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L415) | P3-M5-05 — active-list Archive applies directly from the menu; permanent archived-list… | RETAIN |
| [M6.01](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L421) | RA02-A/B / scoped corrective native CLOSED: PR387… | RETAIN |
| [M6.02](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L423) | Start Blitz from eligible Today tasks. | RETAIN |
| [M6.03](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L424) | Auto-select top eligible Today task. | RETAIN |
| [M6.04](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L426) | Reproduce Focus Panel hierarchy: list selector, Today, quick controls, aggregate… | RETAIN |
| [M6.05](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L427) | Render current task and authoritative timer with fixed/tabular timer geometry. | DELTA |
| [M6.06](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L430) | Show remaining/scheduled/done sections matching documented focus workflow. | RETAIN |
| [M6.07](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L432) | Implement break, notes, pause/resume, skip, finish. | DELTA |
| [M6.08](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L438) | Implement subtasks/progress in focus mode. | RETAIN |
| [M6.09](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L439) | Permit EST/Time Taken editing only while paused. | RETAIN |
| [M6.10](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L441) | Revalidate selected-monitor and left/right Focus Panel placement on the replacement fixed… | RETAIN |
| [M6.11](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L442) | Revalidate monitor/display-change reaction while Focus Mode is open on the replacement… | RETAIN |
| [M6.12](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L443) | Implement configured scrolling behavior for the live title. | RETAIN |
| [M6.13](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L444) | Allow ordinary focus-row task titles up to two lines where practical; expose full title… | RETAIN |
| [M6.14](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L445) | Reserve action slots for hover/focus controls so controls never push task text or move… | RETAIN |
| [M6.15](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L446) | Add tooltips for icon-only controls. | RETAIN |
| [M6.16](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L447) | Implement active-card, paused, break, time-up/overtime, overdue, notes-expanded and… | DELTA |
| [M6.17](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L451) | Handle empty/no-eligible-task states. | RETAIN |
| [M6.18](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L466) | Reconcile confirmed Focus production omissions discovered after Gate F: | RETAIN |
| [M6.19](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L479) | Revalidate the complete M6 Focus Panel end to end inside the replacement… | PASS joint HDMI 2026-12-23 |
| [M7.01](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L516) | Implement compact mode by transforming the existing focusSurface window; do not create a… | RETAIN |
| [M7.02](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L517) | Make it movable, always-on-top, and absent from normal taskbar presentation where… | RETAIN |
| [M7.03](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L520) | Implement collapsed state matching the supplied compact screenshot: title, live timer,… | RETAIN |
| [M7.04](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L521) | Implement expanded action strip for Break, Notes, Pause/Resume, Skip, Done,… | RETAIN |
| [M7.05](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L522) | Implement expanded subtask rows with completion, title editing, reorder, delete and… | RETAIN |
| [M7.06](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L525) | Keep icon hit targets stable and show tooltips without changing window width. Windows… | RETAIN |
| [M7.07](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L526) | Implement Focus Panel <-> Floating Timer content transition with short one-shot… | RETAIN |
| [M7.08](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L559) | Implement shortcut to alternate Focus Panel/Floating Timer. Windows batch verification. | RETAIN |
| [M7.09](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L566) | Implement shortcut to locate/animate Floating Timer using a restrained finite attention… | RETAIN |
| [M7.10](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L573) | Retain dragged Timer position for the current Narro process and recover safely after… | RETAIN |
| [M7.11](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L578) | Validate always-on-top against normal maximized and borderless full-screen Windows apps.… | RETAIN |
| [M7.12](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L582) | Verify expanded content remains on-screen when the widget is close to bottom/taskbar.… | RETAIN |
| [M7.13](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L589) | Verify no decorative animation runs continuously while idle. Windows verification. | RETAIN |
| [M7.14](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L592) | Re-run Milestone 1 floating-only CPU/memory measurements after final UI is present.… | RETAIN |
| [M7.15](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L608) | VALIDATION_OPEN M7-OBS-20261003-01: obtain the missing normal/reduced continuous-motion… | RETAIN |
| [M7.16](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L609) | VALIDATION_OPEN M7-OBS-20261003-02: reconcile current action-label… | RETAIN |
| [M7.17](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L610) | Complete remaining M7 source/native/parity reconciliation on the selected integrated… | RETAIN |
| [M7.18](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L616) | Expose current task-menu Change List and Duplicate behavior using existing… | RETAIN |
| [M7.19](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L622) | Reconcile all 19/19 SOURCE_COMPLETE MP4 findings against current Narro… | RETAIN |
| [M7.20](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L623) | Reconcile all 46/46 canonical screenshots and calibration dispositions against current… | RETAIN |
| [M7.21](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L624) | Route all 8/8 calibrated visual-system families to current implementation, explicit… | RETAIN |
| [M7.22](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L625) | Remove stale implementation statuses superseded by PR #225 / CI #911, M8… | RETAIN |
| [M7.23](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L643) | Build one master finding→implementation register covering parity/code audit, video… | RETAIN |
| [M7.24](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L644) | Route every material finding to one explicit disposition: validated, fix-now, future… | RETAIN |
| [M7.25](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L645) | Resolve every current FIX_NOW discrepancy affecting an already-built/current surface… | RETAIN |
| [M7.26](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L647) | Preserve future-milestone routing instead of prematurely implementing M9/M10 work. | RETAIN |
| [M7.27](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L648) | Preserve ambiguities/intentional Narro improvements instead of inventing source behavior. | RETAIN |
| [M8.01](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L658) | Implement confirmed Windows in-app shortcuts. Historical PR #166 / CI #569 +… | RETAIN |
| [M8.02](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L660) | Implement confirmed Windows global shortcuts plus per-global enable toggles. Historical… | RETAIN |
| [M8.03](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L661) | Add conflict/error feedback for unavailable global shortcuts. Persisted enabled intent… | RETAIN |
| [M8.04](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L662) | Implement Preferences sections evidenced in screenshots/docs: monitor/side, hide times,… | RETAIN |
| [M8.05](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L687) | Ensure Start Break shortcut pauses the current task, starts break, and follows documented… | DELTA |
| [M8.06](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L688) | Preserve conditional/nested setting behavior without disruptive scroll jumps. Validated… | RETAIN |
| [M8.07](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L689) | Use Windows locale for date/time presentation by default. PREF-R06 validated through PR… | RETAIN |
| [M8.08](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L690) | Persist preferences in SQLite or a versioned local settings layer. The typed versioned… | RETAIN |
| [M9.01](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L705) | Implement local productivity overview from task/session history. Production… | RETAIN |
| [M9.02](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L707) | Implement four summary metrics and productive-hour/day/month cards according to official… | RETAIN |
| [M9.03](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L708) | Implement productivity chart with Tasks/Breaks/Total series and accessible hover/focus… | RETAIN |
| [M9.04](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L712) | Implement Time By List and completion/punctuality insights according to official… | RETAIN |
| [M9.05](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L713) | Implement done-task rows with completion date, early/late when EST exists, and Time… | RETAIN |
| [M9.06](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L715) | Implement two-month date-range picker plus evidenced presets. Production range state,… | RETAIN |
| [M9.07](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L717) | Implement Sessions report with detailed work/break rows. Production Sessions is on… | DELTA |
| [M9.08](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L720) | Implement manual Add Session and inline session editing/task-session detail modal.… | RETAIN |
| [M9.09](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L724) | Ensure permanently deleted tasks are removed from user-facing reports while normal… | RETAIN |
| [M9.10](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L725) | Implement evidence-selected exports: PA356 actual PDF legibility accepted; Sessions CSV… | RETAIN |
| [M9.11](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L728) | Verify archived lists/tasks remain represented correctly in historical reports.… | RETAIN |
| [M9.12](https://github.com/MariosGiannakaras/Narro/blob/17f5cd412586754fb3a6811f45f1020cdcbd0d71/TODO.md#L729) | Limit chart animation to initial load/filter changes; no continuous chart motion.… | RETAIN |
