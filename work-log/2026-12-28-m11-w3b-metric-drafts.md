# 2026-12-28 · M11 W3b shared duration drafts

Owner: ChatGPT implementation agent. Phase 1/5 only. Source branch `feat/m11-w1-completion-duration`, base 2bfb231fb3d4d03e743fd7a9a5984558f1312231, source head `cf4b36f162859e324e44c5165e762283ba666fef`. Main tracking base `f96e75c9af421acfd0cf9673813041a699918118`. PR #536 scoped to W1a only; no new PR or merge.

## Source commits

- c507637f035fe06ee4bd6e80675c7c28596c3890: independent native metric draft registry per task/EST or Time Taken; authoritative persisted base read, revision checks and semantic duration validation around the existing non-live persistence and paused Timer command boundaries. Incomplete text can stage in memory, never commit as a numeric duration. Preserve u64 persisted Time Taken base separately from u32 editable value.
- 1e6078f1d7751fd881184b3013f6dbe93e8af7fc: connect common draft controller to Board and paused Focus; use current authoritative base and exact draft revision, conflict/reload/keep actions, synchronous mutation admission, explicit discard, stale owner guard. Existing timer transitions and persisted/readback distinction retained. Update affected static and extracted handler regression definitions.
- cf4b36f162859e324e44c5165e762283ba666fef: define mounted Board→Focus→Board incomplete EST handoff and independent Time Taken/discard assertions, recover initially disabled input focus without stealing another focus owner; retire acknowledged renderer recovery copy once native memory owns it.

## State and limits

D09.4 remains partial, no additional substep credit. Titles, rich Notes, subtask text and durations now use shared process-memory drafts. Scheduling and recurrence draft continuity remains pending; the metric handoff uses open/focus reconciliation rather than realtime keystroke mirroring. Paused and non-live persistence continue to use existing durable CAS; new native revision guard does not change history or timer semantics. No new tests executed, compile/build/CI/Windows acceptance NOT RUN under phase 1; runtime behavior and exact Blitzit parity remain unverified. No AppData/install/run changes, protected list editor assets unchanged.

Progress: 7/23 implementations · 34/99 substeps · D09 2/5 · D10 3/4. Next: scheduling draft ownership, D10.4, D12.1–3; independent P0a.
