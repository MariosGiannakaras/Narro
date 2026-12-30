# M11 · Phase 3 scoped pre-physical review · 2026-12-30

Phase 3/5 · 23/23 implementations · 99/99 source substeps. This is the required affected-surface review under the M11 plan, not the optional candidate-wide audit. Keep the prior baseline evidence scoped; do not mark a physical V PASS from automated captures.

## Accepted phase 2 basis

[Run 52650701105](https://github.com/MariosGiannakaras/Narro/actions/runs/52650701105) at [0bdb29bb](https://github.com/MariosGiannakaras/Narro/commit/0bdb29bbf667b75e0458694df9594f70b7fa4169): all frontend commands 122/122, TypeScript, build, rustfmt, strict Clippy, Rust tests 700/700 (0 ignored), observer 4/4, performance harness, diagnostic-admission self-test 5/5, and visual commands 27/27 PASS. No ignored Rust tests. Both jobs succeeded. Phase 4 packaging and phase 5 W4 remain NOT RUN.

## Checkpoint 1 · D11 4/4, D23 7/7, D24 7/7 · V09, V12, V21–22

### CONFIRMED_DEFECT — mixed snapshot on report history reads

- **Expected:** one Sessions report or CSV uses the same canonical filtered history, task identity, all-history ordinal and corrections; task detail uses a coherent owner/list and session ledger. C19/C21/C23/C26/C27.
- **Cause:** at the accepted baseline, `load_sessions_report_scoped` obtained a committed snapshot from `report_history_snapshot_scoped`, then read ordinals on a different autocommit snapshot. A concurrent committed Move/Undo/Delete could leave an old session without an ordinal (or with changed metadata). `load_task_sessions_detail` separately read task, list and sessions. The existing single-connection tests could not expose a competing commit between reads.
- **Correction:** [8adc0ded](https://github.com/MariosGiannakaras/Narro/commit/8adc0ded0d4333fde3b91a8aa71adb6c64e1a2f4). `report_history_in_snapshot` accepts a caller-owned transaction. `load_sessions_report_in_snapshot` builds canonical history, all-history ordinals and projection under that transaction. Detail uses its own consistent read transaction. Both native Sessions and CSV use the same public load path. No migration, filter semantics or IPC changes.
- **Regression:** `sessions_and_detail_remain_coherent_during_concurrent_history_move` uses real WAL SQLite, two independent connections and the actual guarded Move command's persistence path. After the writer commits, the existing reader still sees 60s and ordinal 1 under Source; a fresh read sees the same ID and 60s selected-period credit under Destination, Source detail empty. A 30s earlier destination session outside the selected period stays unchanged; the fresh ordinal becomes 2, and destination detail contains 90s. No duplicated or invented seconds.
- **Evidence:** source diff inspected; actual `scripts/test-ui-reports-api.mjs` assertion body executed against 9 exact-head source inputs (in-memory filesystem substitution only), PASS. Rust compiler/formatter and native regression NOT RUN locally (no Cargo/rustfmt). Existing develop-source CI will revalidate; no new native or visual PASS claimed. Keep V09/V12/V21–22 physical observations pending.

### NO_FIX — directly related canonical readers and Move/Undo write admission

Source inspection at [8adc0ded](https://github.com/MariosGiannakaras/Narro/commit/8adc0ded0d4333fde3b91a8aa71adb6c64e1a2f4): `report_overview_scoped` uses one SQLite transaction for selected history, annual calendar, planned demand/coverage, previous range, habits and classification. `get_session_history` already reads session and interval history in one transaction. `preview_history_move` owns its read transaction; `move_with_undo` uses an immediate write transaction and recomputes/compares the preview, checks active task sessions, destination archive state and nonnegative floor confirmation, then moves and captures receipt before commit. `MultiHistoryUndo::undo` checks current session snapshots, affected tasks and contexts before atomic restoration. These related paths do not need a duplicate snapshot fix. This disposition is limited to the inspected ownership chain, not a claim that every possible history or report behavior is reviewed.

### Remaining review

Revalidate this checkpoint against the existing CI. Continue the mandatory affected-surface review of time attribution and completion/adjustment boundaries, Focus/Timer lifecycle and stale IPC, shared draft and Board owners, schedule/recurrence/notification persistence, classification/Calendar/Matrix/Habit interactions and visual/keyboard/restore paths against approved D/V. Record individual findings and the actual source/test evidence; do not re-audit unrelated M10 code. Prepare the combined W4 checklist only after programming gaps have been addressed. Windows packaging and physical A/B/C + V10 require a reviewed candidate. Main untouched.

**CI admission correction.** The 5018ed72 documentation-only checkpoint did not trigger a push run because the existing workflow excludes Markdown-only changes. Extended the real WAL regression with an earlier destination session outside the report range (60s period total remains unchanged, ordinal 1 becomes 2, detail 90s). This source checkpoint requests the existing CI. No Rust execution claimed before its results.
