# 2026-12-28 · M11 W3b title drafts, Notes reconciliation, inline scheduling

Owner: ChatGPT implementation agent. Phase 1/5 only. Base branch 699cab1b208ee6cc2087077d26a106f1ad99af7c; main tracking base f6516154b39d5a88163418dcdccc0aebb484fc8b. Branch `feat/m11-w1-completion-duration`; source head `9bdf01f1d16e43d90b76cb5e8f78a7b98d946ac4`. PR #536 remains W1a only; no new PR or merge.

## Source commits

- 2d5ec48e4cf4255d20b0facf6cd8e2abceabab2c: native title draft registry, revision CAS, durable title mutation guard and generic renderer writer.
- 2ca91945693d14e77f9ac498d1da6f13f6a63e60: shared title editor hook, recovery, keep/discard, focus reconciliation.
- 3d0ebcc5e70d50037b9f7d0b3a965c4a50389b8e: Board title editor integration.
- d54eb9fb08d65c5a762eee71024c9d68492ae0c2: Focus title integration and mounted Board title recovery regression definition.
- c049a0c4d62dfbcdc1f5bfb72d42c493fc7bd34c: reconcile open rich Notes on window focus, retire acknowledged local copies and read native draft/version consistently.
- 0c1aeacb3298a2596e39cdbdf382e3855b911814: inline schedule presentation in Board card and Focus row, stable portal host, no modal backdrop or Tab trap, focus return.
- 9bdf01f1d16e43d90b76cb5e8f78a7b98d946ac4: synchronous schedule admission, saved-versus-refresh-failure distinction, nested Escape, lane relocation and target epoch guards, mounted schedule regression definitions, remove superseded title helper.

## Scope and evidence

D09.2 source implemented: existing inline EST, Notes and subtasks plus card-local scheduling. D09.4 partial: shared title and rich Notes drafts use process memory, not new persistent draft storage; other fields including subtask text are not yet unified. Do not equate implementation with compile or runtime acceptance. Affected V06–08. All new Rust, TypeScript, mounted renderer, build, CI and physical checks NOT RUN under phase 1; earlier PASS evidence applies only to its own SHA. No AppData/install/run changes. No claim of source parity. Existing approved Spectrum Core, icon and upload contracts untouched.

Progress: 7/23 implementations, 31/99 substeps, D09 2/5, D10 0/4. Next: non-blocking Search (D10.3) preserving task identity and safe quick creation; continue remaining W3b and independent P0a. Source-only work may proceed; Codex owns deferred validation phases. 
