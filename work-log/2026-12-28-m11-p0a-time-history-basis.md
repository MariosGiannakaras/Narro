# 2026-12-28 · M11 P0a original estimate and canonical time-history basis

Owner: ChatGPT implementation agent. Phase 1/5 source and regression definitions only. Source branch `feat/m11-w1-completion-duration`, base a9e130825180cb711dd03f21b2d0671b9f0811e3, source head `c9f1e11546a35ccc0fa3fea1e397a3931f8296f0`. Main tracking base `737f4429b0042a0f310bdefe1e48ce6da87310e5`. PR #536 scoped to W1a only; no new PR or merge.

## Source commits

- 19d754de9b3f34b1181f57f7e6b9d7818be38c6a: append 0013, preserve first positive pre-work EST; preexisting tasks explicitly legacy_unknown, unknown/unestimated not converted to revised EST.
- 6f94ad19404cb47a022adea07e88387628e78851: carry original estimate into the existing completed-task report row/payload, without replacing current EST used by existing punctuality displays.
- 095b06951c7ded666d939a2e751c9340c8480e09: append 0014 signed balance event chain; undated legacy balances, dated manual correction and history-floor provenance, same transaction. Before/after i64 balances yield exact i128 delta.
- 601df04f0f8f43f2f07ee0c008486b493d84a342: append 0015 interval/provenance tables, observed vs unallocated credit. Original source retained on edit; legacy edited origin unknown.
- 221f9355459eca129b6df860a89b0f5f8f097eb3: record interval observations at authoritative timer checkpoint, switch, close/Done, explicit manual entry and edit transactions. Existing integer seconds remain accounting authority; raw elapsed ms retained separately. No guessed allocation across a clock gap or unknown pauses.
- 73a7c13fe3d62cd649a7c4293e97db3be3f8692d: canonical report time_basis in same read snapshot, one session identity and crossing observed intervals, dated adjustments distinct; unknown credit follows start-day policy. Keep compatibility start-based aggregates until P7 switches every affected view/export together.
- 0f510a30305465099ae354ba7b9162ae73098383: report DTO decimal strings and frontend types; mounted/native definitions for pause, midnight, clock gap, recovery, 0/1/59/60 s, crossing interval and dated correction.
- 8c7935cde2faf76d2357ce0d03e6f4e0d88e5c2b: common task time-history read transaction, closed zero credit omitted from report/detail/ordinals; migrated open checkpoint regression.
- c9f1e11546a35ccc0fa3fea1e397a3931f8296f0: startup pre-upgrade VACUUM INTO unique recovery copy, integrity/version/FK verification and sync before migration; valid W1 checkpoint recovery and WAL-consistent backup regression definitions. Keep failed partial backup separate and do not overwrite existing data. Update LATEST_SCHEMA_VERSION alongside future migrations.

## State and limits

D23.1, D24.1 and D24.5 source coverage; D24.4 partial, no credit until exact closed-session ID Undo for 5 s and notification lifecycle implemented. Short positive integer credit is already retained; zero-credit closed internal receipts remain for existing Timer event identity but are omitted from task/report history. P0b must implement versioned edits/overlap/Undo and paused editor identity. P7 must replace legacy start-day aggregates and exports consistently with time_basis, intersect observed spans with half-open ranges, retain unknown start-day credit and distinguish dated signed corrections from raw work. No analytics claim yet. The 50ms clock-sampling agreement threshold is a Narro-local conservative choice; actual wall endpoints retained and non-agreeing spans unallocated. Source-only backup and migration changes NOT RUN; no actual database copy, migration, AppData changes, install or Windows run performed. New tests, compile, CI, Windows acceptance NOT RUN. Migrations 0001–0012 unchanged.

Progress: 8/23 implementations · 42/99 substeps · D23 1/7 · D24 2/7. Next: exact-session short Undo for D24.4, then dependency-ready P0b/P1/P2a/P5a.
