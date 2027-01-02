# Narro · Project status

2026-12-31 · Windows desktop · Local-first Tauri / Rust, React / TypeScript and SQLite

| Scope | Verified status |
|---|---|
| M1–M9 | Accepted in the recorded scope, including 49/49 scoped M5–M9 criteria. Animated Motion v4 retained. Prior A/B comparator holds retired. |
| M10 | [18/18 acceptance](docs/M10_FINAL_ACCEPTANCE.md) on application `f39e3aa9`. Mandatory roadmap 10/10. HDMI, tray and sign-in observations retain their recorded candidate identities. No public release claimed. |
| M11 design | [24/24 decisions](docs/m11-windows/README.md) approved. [105 findings and 28 interactions](docs/m11-windows/RECONCILIATION.md) reconciled for the agreed Windows scope. [Evidence limits](docs/m11-windows/EVIDENCE.md) retained. |
| M11 implementation | Revision 6: exact startup + Calendar source `dc39e0e66da7548f51746b2f2062ce39fc51dd74`, source CI [53137144692](https://github.com/MariosGiannakaras/Narro/actions/runs/53137144692) PASS 2/2 (frontend 122/122, Rust 704/704, visual 27/27). Windows build [53140415929](https://github.com/MariosGiannakaras/Narro/actions/runs/53140415929) attempt 1 PASS 2/2; packaged Focus screenshots, DOM overflow, HWND/DPI regions, transition frames, full-stack logging lifecycle and ordinary-release exclusion PASS. Request-commit source CI [53140415983](https://github.com/MariosGiannakaras/Narro/actions/runs/53140415983) PASS. Physical artifact [18402718268](https://github.com/MariosGiannakaras/Narro/actions/runs/53140415929/artifacts/18402718268), ZIP 19,062,478 bytes, expires 2027-01-31 13:01:25 UTC; independently downloaded and verified API digest SHA-256 `048f6522dd9e269e45d8b2bfa56b4c9b56d98a43f7b1c68641c0e021c75a940b`, ZIP CRC, exact receipt and manifest SHA-256 `6ea8e7f87e31d26c78bd5694b1fb52d519a50177f4ed8f79b2dde25a37accf5e`, 7 ZIP entries (5/5 payload members verified against sizes and hashes, 2 provenance files). EXE 19,934,208 bytes, SHA-256 `b1f6cc82e98e16c49a5d1b4df24b24eb422126402dd5531ac932127267cbde2a`; v0.1.0, schema 25, physical-observability. Receipt physicalHost NOT RUN. Phase 5/5 active (4/5 complete in revised scope); 23/23 implementations, 99/99 substeps; R1–R6 6/6 scoped source/automated/build checkpoints complete; D21 5/5, D12 4/4; W4 0/22 accepted, D13 PENDING. [Handoff](HANDOFF.md), [review](work-log/2026-12-30-m11-phase3-review.md), [W4 checklist](docs/m11-windows/W4-CHECKLIST.md). |
| W4 serial acquisition | [Serial capture](work-log/2027-01-02-w4-serial-capture.md) · User requested acquisition and transfer only. Partial actions or setup across V01–22, no new verdicts. Recording ended before Quit. Check normal exit and verified draft upload for 554647e0 before separate review. |
| W4 host · 2027-01-02 | [Revision 6 host session](work-log/2027-01-02-w4-revision6.md) admitted, recording stopped before Quit. Exit logged, recovery complete, draft asset 988490551 UPLOADED_VERIFIED, combined review complete. Video lacks exit. Phase 5/5 · 23/23 implementations · 99/99 substeps · D21 5/5 · D12 4/4 · D13 pending · W4 0/22 accepted. |
| Unified M11 scope | [23 implementations and D13 exit](docs/m11-windows/IMPLEMENTATION.md#delivery). W1–W3 and P0–P8 share V01–V22 and one final W4 campaign. M12 stays separate. |
| M12 and final review | M12 dormant, independent explicit opt-in for in-app user QA. [Final review](TODO.md#final-comprehensive-review-stage--after-the-mandatory-m10-and-any-separately-activated-optional-m11m12) remains pending under the applicable roadmap. |

[HANDOFF](HANDOFF.md) owns the next operation. [TODO](TODO.md) retains the requirements. Check live PRs and checks on GitHub. CI recurrence issues are investigation signals, not an accepted defect count.

---

[Earlier status and dated technical observations](https://github.com/MariosGiannakaras/Narro/blob/f52304b99d92d470494e2b2657c43fa3c2112a2b/STATUS.md) · [Closure map](docs/M1_M12_CLOSURE_MAP.md) · [Validation policy](docs/CI_VALIDATION_STRATEGY.md)
