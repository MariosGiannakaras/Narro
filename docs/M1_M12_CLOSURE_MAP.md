# M1-M12 closure route

See [STATUS](../STATUS.md) for current scope, [HANDOFF](../HANDOFF.md) for the active operation and [TODO](../TODO.md) for the preserved requirements. [Historical December checks](https://github.com/MariosGiannakaras/Narro/blob/f52304b99d92d470494e2b2657c43fa3c2112a2b/docs/M1_M12_CLOSURE_MAP.md) remain available for provenance.

| Milestones | Present state | Required closure |
| --- | --- | --- |
| M1-M4 | Accepted within their recorded scopes | Preserve identity/persistence/timer/scheduling invariants. Reopen only a claim invalidated by replacement or demonstrated regression; do not restart the scaffold or old M1 harness campaign. |
| M5-M9 | Accepted in M10 reconciliation (49/49 scoped) | Retain [M10 final acceptance](M10_FINAL_ACCEPTANCE.md) and its scoped evidence; reopen only invalidated claims or demonstrated regressions. |
| M10 | COMPLETE · 18/18 | Preserve [accepted candidate and evidence](M10_FINAL_ACCEPTANCE.md). Public distribution is a separate decision. |
| M11 | DESIGN 24/24 · IMPLEMENTATION OPEN | [W1–W4](m11-windows/IMPLEMENTATION.md) and [evidence limits](m11-windows/EVIDENCE.md). P0–P8 are separate product work. |
| M12 | DORMANT / separate explicit opt-in | If activated on a validated relevant candidate, follow [Narro user QA](NARRO_OPTIONAL_USER_QA.md). Its in-app scope does not replace OS, installer or hardware acceptance. |

The existing Final Comprehensive Review remains governed by TODO after the applicable preceding path. M10 is complete; M11 has an approved design and pending implementation; M12 remains independently dormant. The following earlier source routes are retained as historical evidence only, not current work.

## Implementation that remains necessary

Retain Rust/domain/SQLite, migrations and compatibility tests, the persistent Focus host and actual coordinator/native owners, production frontend entrypoints, rendered fixtures/regressions, CI, observer/recovery and quiet-performance tools. Names such as Foundation, diagnostic or legacy data do not establish obsolescence. Original Blitzit assets and canonical findings/calibration remain protected requirements inputs.

Motion v4 was integrated and accepted in the M10 scope. Reuse the implementation. The [motion contract](NARRO_MOTION_V4_AND_UNIFIED_WINDOW_ROADMAP.md) preserves design and independent acceptance. User explicitly deferred the whole-application single-HWND migration until after completion of the existing project milestones/review; it is not a prerequisite for this closure route. Post-product feature ideas are not prerequisites.

## Instructions and evidence hygiene

AI_START_HERE, AGENTS, ENGINEERING_QUALITY, AGENT_WORKFLOW, HANDOFF, STATUS, TODO and this index govern present sequencing. Source-finding/risk records explain requirements; dated work logs are evidence only. Retired kickoff prompts, duplicate tracker snapshots, closed cleanup metadata and old executable packets are recoverable in Git and are not executable instructions in the current checkout.

Compare authentic Blitzit originals with fresh Narro evidence. [Retention](EVIDENCE_RETENTION_POLICY.md) retires verified superseded/unneeded Narro captures and temporary outputs after named consumers are satisfied; keep active packets, current exact-build software and unpublished work. Never delete original Blitzit, claim missing hardware as PASS, or invent current restrictions from old chats.
