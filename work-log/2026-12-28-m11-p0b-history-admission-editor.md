# M11 P0b — history admission and shared editor (2026-12-28)

Phase 1/5 source-only checkpoint. ChatGPT owner; Codex consolidated verification after source scope. Source branch `feat/m11-w1-completion-duration`, latest application/test-definition SHA `0c5f875350d2f9b5c3df5f5fe085646c317f23e0`; PR #536 covers W1a only. No source merge into main. Main is tracking-only. P0a completed in the preceding checkpoint (eb84b713); this log does not supersede its evidence.

## Source commits

- a3286b5c: paused EST/Time Taken captures open session ID at editor open, pins same-task identity through native transition gate; stale editor rejected even with same values.
- 71c870a9: strict positive duration and half-open actual-instant overlap admission under immediate transaction across tasks and breaks; open binding protected; uncertain legacy envelope conservatively blocks; explicit confirmation to replace non-contiguous/uncertain history.
- 0b550532: common read DTOs with original/current source, intervals and signed adjustments; committed board/time-taken invalidation; second precision and explicit repeated local-hour offsets.
- 743cb438: shared interval editor and Reports row version capture.
- 2f72267f: Board Taken, Focus live and Done history popover, add/edit/delete, adjustment access, exact closed-session version, refresh and visible errors. Fixed position bounded to viewport, read only on open/invalidation.
- 2dafd61d: View in Reports routes to exact task detail in Main; guarded against active modal/mutation. If Main is absent, show/focus IPC fails visibly instead of assuming navigation succeeded.
- 325bae5a: Reports Add also uses shared editor, synchronous shared write admission; committed refetch separate from mutation result; existing frozen visual fixtures retain legacy layout. Offload regression updated for new read and strict edit commands.
- 0c5f8753: Rust regression definitions for half-open global overlap, cross-task/active/closed break protection, duration mismatch/zero, stale version atomicity, uncertain legacy confirmation, and same-task replacement paused-session rejection.

## Scope and limits

Source coverage D24.2–3; D24.6 partial (invalidation but no general Undo). Counters 8/23, 45/99, D24 5/7, D23 1/7. New tests, compilation, build, CI, Windows geometry and physical acceptance NOT RUN. No migrations added here, no AppData changes. The history popover and Add/Edit form use Narro-local presentation; original Blitzit behavior not newly confirmed. Reports navigation is event-based; startup/listener and cross-window focus behavior need mounted/native validation. The older compatibility fixture path is retained for existing captures; production interaction tests must be updated for Taken -> history -> Adjust total and second-precision Reports Add/Edit. DST candidate and known paused-gap coverage need additional regression definitions. General Undo is not implemented: snapshot previous/committed exact session, provenance/intervals and adjustment balance/version; revalidate after lock, reject newer conflicting work/history, restore transactionally and refresh all views. Do not conflate D24.4 short receipt with D24.6. Next: finish this single remaining P0b substep and regression definitions, then P1/P2a/P5a. No physical work while PA paused.
