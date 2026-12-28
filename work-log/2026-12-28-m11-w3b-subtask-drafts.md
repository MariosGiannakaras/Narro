# 2026-12-28 · M11 W3b shared subtask draft fields

Owner: ChatGPT implementation agent. Phase 1/5 only. Source branch `feat/m11-w1-completion-duration`, base 883862b294d3a1f71a32f6c44c7f0520d16a321d, source head `12986fd6971fe34f7c217f23f89680d01f54fd23`. Main tracking base `d3b9d6d942d1b2a96fb458466988ff1e3b2a878f`. PR #536 scoped to W1a only; no new PR or merge.

## Source commits

- e82cf50c50b02483dd74679ffef533c6c176a2c5: generic native text-draft registry reused for exact parent and subtask field, with new-subtask and existing-child keys independent of task-title drafts. Read validates authoritative parent/child; staging, durable creation, rename and deletion enforce revision ownership. Existing SQLite expected-parent/title/order constraints remain in place. Explicit deletion refuses a shared active child draft rather than silently destroying it.
- 9115dbebd33788f0e7fb166b700d1e1ff89bd83f: integrate common controller into Board, Focus Panel and Floating Timer. Keep explicit save/discard; draft changes are memory-only. Failed staging blocks blind save; conflict resolution and reload are explicit. Source tests and mounted native mock contract updated.
- 12986fd6971fe34f7c217f23f89680d01f54fd23: wait for the renderer's queued stage on the same field before reopening; avoid old completion clearing newer local text, restore rename input focus only if no other control owns focus, and add mounted Board→Focus→Floating→Board unsaved create-draft handoff regression definition. Preserve independent Focus styling.

## State and limits

D09.4 remains partial, no additional substep credit: task title, rich Notes and subtask text are wired; remaining metric and scheduling editors have not been integrated into the cross-surface draft protocol. The shared text mechanism reconciles on opening and focus; no claim of realtime keystroke mirroring across webviews. Creation/rename conflict policies use the existing native persistence boundaries and Narro-local recovery behavior. New definitions have NOT RUN (Rust/TypeScript, mounted regression, build, CI, Windows). Physical behavior and Blitzit parity remain unverified. No AppData/install/run changes; protected list editor assets unchanged.

Progress: 7/23 implementations · 34/99 substeps · D09 2/5 · D10 3/4. Next: remaining D09.4, D10.4, D12.1–3; independent P0a.
