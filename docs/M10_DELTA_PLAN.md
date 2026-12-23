# M10 | Release checks without duplicate runs

**2026-12-24 — M10 COMPLETE · 18/18.** [Final acceptance and evidence](M10_FINAL_ACCEPTANCE.md). Windows candidate f39e3aa9 accepted, including PR535 Sessions keyboard fixes. M5–M9 scoped checks 49/49. No public release. M11 and M12 remain inactive pending explicit opt-in. Earlier progress counts and holds below are historical.

Plan revision 2026-12-20 against main ed0a49c7, application 2f60b226. This is a routing index. It does not activate M10 or certify a release candidate. The [ledger](../TODO.md#milestone-10--windows-lifecycle-packaging-visualregression-pass) retains all 18 criteria in the order below. The [integration receipt](../work-log/2026-12-19-m7-integration-and-evidence-reconciliation.md) supersedes older M7 holds. M6 actual HDMI awaits the user's timing, independently of other work. Keep final acceptance open until disposition.

## Build the smallest queue

1. Before execution, reconcile the accepted M1–M9 ledger and linked receipts against the selected candidate, including shared dependencies. Search by behavior, even across milestone names. The examples below are starting points, not a complete candidate inventory. Record one row per distinct observation using the template below.
2. Default to SKIP for accepted scope. Mark REUSED_VALID when the relevant implementation, configuration and interaction remain equivalent. A different SHA, a new milestone or a later inconclusive automation attempt alone never invalidates a pass. Follow the original receipt to its build and environment. Investigate gaps in the records before requesting a run.
3. Queue only MISSING (specific uncovered assertion), INVALIDATED (name the change or regression and affected behavior), or RC_ONLY (requires the shipped package). DEFERRED and N/A stay outside the queue. Require a reason, expected result and one owning batch. Merge identical observations across criteria. Link one result to all consumers. Count reused and new observations separately.
4. Proceed with independent checks after a failure. Record one issue per symptom, retain occurrences and recheck only the affected dependency after a fix. Preserve past failures and limits. Never infer physical PASS from CI.

| Observation, criteria | Prior receipt, build, environment | Candidate and relevant diff | Decision and reason | Batch, expected result | Evidence and verdict |
|---|---|---|---|---|---|
| Physical HDMI loss and return, 5 | [Managed display change](../work-log/2026-12-08-two-display-verification.md) only | Separate hardware event | DEFERRED | M6 only, Windows enumerates loss and return without app restart | OPEN |

## Five groups, one owner per criterion

| # | Scope | Reuse first and remaining decision |
|---|---|---|
| 11 | A. Evidence matrix | Start with [M1–M9 index](../work-log/2026-12-15-m1-m9-open-checks-and-evidence-index.md) and apply later receipts above. Keep accepted M1–M4 and 48/49 scoped M5–M9 results within their proven bounds. |
| 12 | A. Engineering and security | Map incidents to existing fixes and tests once. Review residual concurrency, persistence, CSP and command exposure before packaging. Document mitigations or accepted limits. |
| 13 | B. Regression | Reuse M2 identity/storage, M3 timing and [M4 reminders](../work-log/2026-09-07-chatgpt-m4-reminder-physical-acceptance-pass.md). Check changed cross-feature paths only. |
| 17 | B. Historical risks | Map source incidents to row 13. Reuse [Work/Break ledger, archive, preview and report observations](../work-log/2026-12-08-windows-pre-m10-checkpoint.md) within scope. A five-minute cycle proves only that configuration. |
| 7 | B. Locale | Check existing format fixtures before adding missing 12/24-hour cases. Never switch system locale for coverage. |
| 6 | C. Display | Use 100% scaling and zoom with normal animations. Verify once before capture, preserve Windows preferences. |
| 14 | C. Surfaces and transitions | One inventory and one recording per compatible group of gaps. Reuse accepted Motion v4, ordinary transitions and [Find Timer](../work-log/2026-12-19-pr530-physical-batch.md). No retired A/B or per-refresh gate. Judge at normal speed first. |
| 15 | C. Fidelity | Cross-reference the same observations by theme and state against accepted references. Review missing comparisons from existing material before capturing anything. |
| 16 | C. Geometry and idle | Use the same visual evidence for geometry. Check [M1 baseline](../work-log/2026-10-03-chatgpt-m1-pr216-main854-closure.md) before any missing idle measurement, with recorder off. |
| 1 | D. Clean launch | Observe first database creation during the clean installer path in row 8 using an isolated profile. |
| 2 | D. Upgrade | Separate seeded older schema fixture. Verify migration and retained data in the upgrade path. Never overwrite the clean baseline or personal data. |
| 3 | D. Main and tray | [Close, destruction, same-PID recreation and surviving Focus](../work-log/2026-12-14-pr524-m6-notes-main-recreation.md) already observed. Isolate remaining tray integration and candidate differences. |
| 4 | D. Quit | [Tray Quit and placement ON/OFF](../work-log/2026-12-08-windows-pre-m10-checkpoint.md) covered. Combine any missing installed exit observation with row 3. No extra drag loop. |
| 5 | D. Displays | [M8 names, previews and selection](../work-log/2026-12-15-chatgpt-pr528-resulting-main-closure.md) accepted. Keep managed recovery distinct from the single deferred M6 hardware case. |
| 8 | D. Packaging | Use the final signed or identified distribution artifacts. Verify each shipped installer only for its own unproven behavior. Artifact hashes alone do not prove installation. |
| 9 | D. Sign-in | [Earlier real restart PASS](../work-log/2026-09-03-chatgpt-autostart-restart-validation.md) retained. Only the final installed registration and sign-in claim is release-specific. Coordinate disruptive restart with user. |
| 10 | E. Branding | Keep accepted PR369 header scope. Resolve remaining icon and tray assets before producing the candidate for D. Inspect installed identity during D. |
| 18 | E. Release record | Publish one reconciliation in README, STATUS and TODO. Separate unresolved, reused, newly verified and deferred scope. |

Run A and B first. Resolve branding and any required code corrections before final packaging. Share a candidate between C and D where applicable. Finish with row 18. No repeated run solely for another report.
