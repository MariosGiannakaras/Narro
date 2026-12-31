# Narro · Project status

2026-12-31 · Windows desktop · Local-first Tauri / Rust, React / TypeScript and SQLite

| Scope | Verified status |
|---|---|
| M1–M9 | Accepted in the recorded scope, including 49/49 scoped M5–M9 criteria. Animated Motion v4 retained. Prior A/B comparator holds retired. |
| M10 | [18/18 acceptance](docs/M10_FINAL_ACCEPTANCE.md) on application `f39e3aa9`. Mandatory roadmap 10/10. HDMI, tray and sign-in observations retain their recorded candidate identities. No public release claimed. |
| M11 design | [24/24 decisions](docs/m11-windows/README.md) approved. [105 findings and 28 interactions](docs/m11-windows/RECONCILIATION.md) reconciled for the agreed Windows scope. [Evidence limits](docs/m11-windows/EVIDENCE.md) retained. |
| M11 implementation | [CI 52924212836](https://github.com/MariosGiannakaras/Narro/actions/runs/52924212836) on exact source `105742d20781eeca8c35e0b7343f4f4af57c4fff`: fast-source and native-source jobs PASS (2/2), including TypeScript, Rust compile/format/Clippy/tests, observer/performance and visual fixtures. Downloaded visual artifact 18313653464; SHA-256 `1a8452e851163f5f12e334d7bf5b6ca46d4f4e54eed45209dcbc67d5cd8725eb` matches published digest. Reviewed ten actual PNGs (long-title, inline normal/reduced and wide/narrow Board, both themes) and corresponding DOM contracts. Long Greek, English and unbroken titles each retain full title, two lines at 213×39px, bounded/clamped with rail separation; compact Done, restored folds and no missing cards. Wide four 377×487px lanes, seven contained cards without overflow, Done card 62px; narrow folded side rails both 44px. Inline title/create focus, draft, IME Escape, pending locks/guards, cancellation/restoration, no focus steal and completion only after independent committed projection all PASS; normal create fade 180ms, reduced none/0ms in both themes. Filter repeated toggle/selection/Escape/scroll-end contracts still PASS (150/120ms normal; 1/1ms opacity-only reduced). Icon-only Search/Settings remain 20px icons, 40px controls with accessible names and tooltips. R2 scoped automated checkpoint accepted on 105742d. No native persistence, physical W4 or exact visual timing inferred from deterministic fixtures/static PNGs. 4/6 source checkpoints complete, 4/6 scoped automated checkpoints accepted; R5 partial, R6 pending. Phase 1/5; functional 23/23, 99/99, D08 5/5, D10 4/4, D12 4/4 original scope; D13 PENDING, W4 0/22. R1 accepted on f11a8eb, R3/R4 on 423fc0d. [Visual refinement](docs/m11-windows/VISUAL-REFINEMENT.md). Previous Windows candidate historical only. [W4 checklist](docs/m11-windows/W4-CHECKLIST.md). |
| Unified M11 scope | [23 implementations and D13 exit](docs/m11-windows/IMPLEMENTATION.md#delivery). W1–W3 and P0–P8 share V01–V22 and one final W4 campaign. M12 stays separate. |
| M12 and final review | M12 dormant, independent explicit opt-in for in-app user QA. [Final review](TODO.md#final-comprehensive-review-stage--after-the-mandatory-m10-and-any-separately-activated-optional-m11m12) remains pending under the applicable roadmap. |

[HANDOFF](HANDOFF.md) owns the next operation. [TODO](TODO.md) retains the requirements. Check live PRs and checks on GitHub. CI recurrence issues are investigation signals, not an accepted defect count.

---

[Earlier status and dated technical observations](https://github.com/MariosGiannakaras/Narro/blob/f52304b99d92d470494e2b2657c43fa3c2112a2b/STATUS.md) · [Closure map](docs/M1_M12_CLOSURE_MAP.md) · [Validation policy](docs/CI_VALIDATION_STRATEGY.md)
