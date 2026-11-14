# 2026-11-14 — Physical campaign instruction reactivation consistency (documentation only)

## Scope and cause
The user explicitly reactivated previously paused Narro Windows physical testing on 2026-11-14. Main had already recorded this decision in a newer top-of-file authorization, but the first current guidance paragraphs of nine operating documents still said the 2026-11-11 STOP was active, preventing a zero-context Windows Codex operator from safely following the exact-source Q0 launch route.

## Correction
Updated the active authority paragraphs in `AI_START_HERE.md`, `AGENTS.md`, `AGENT_WORKFLOW.md`, `HANDOFF.md`, `STATUS.md`, `TODO.md`, `docs/PHYSICAL_ACCEPTANCE_NEW_RECORDING_BASELINE_2026-11-06.md`, `docs/M5_M9_BULK_PHYSICAL_CAPTURE_HANDOFF_2026-11-10.md`, `docs/PHYSICAL_SESSION_OBSERVABILITY.md` so the 2026-11-11 STOP is consistently historical and 2026-11-14 reactivation is effective. The Windows Codex physical owner may begin Q0 candidate EXE/controller/recorder admission; the source-specific Q0 acceptance, native video/trace coverage, PR437/PR499 physical holds and independently required A389/B419 strict 8/8 remain OPEN. Corrected statements asserting that capture is currently forbidden. Historical PR and packet status records, original Blitzit assets and immutable work logs are unchanged.

## Exact verified source state at the edit
- Documentation main parent: `9b94006a444d5543840be05a2f5c3b7694e80925`.
- Held DRAFT PR437: `004465a1197ca1fce9c1ba185898f83b91d67237`.
- Held DRAFT PR499: `30dc838c09af2815548e9e8213840bd09d48f59c`.
- Held DRAFT A389: `24901803a45f67557386f1d168bb6a627a018029`.
- Held DRAFT B419: `76d9f7a21efda02e2a23b160b856d950b16ec03d`.

## Validation and limits
- Deterministic exact-substring assertions: 28/28 specified phrase replacements found uniquely; nine source documents changed. Scope restricted to Markdown protocol, tracking and this immutable receipt.
- Application/runtime code, automation, candidate sources, binaries and package manifests: unchanged.
- Fresh CI: NOT RUN (documentation-only, no bundled validation Markdown modified). Windows host Q0 and M1–M9 physical acceptance: NOT RUN here, Codex host required. No source PR merged.

## Next action
Windows Codex operator: verify exact current source/EXE/controller/recorder identity on the host (Q0) for each selected source, fail closed on mismatch; then perform the single source-isolated M1–M9 PA campaign and private verified packet upload before each subsequent capture, preserving independent A/B strict gates.
