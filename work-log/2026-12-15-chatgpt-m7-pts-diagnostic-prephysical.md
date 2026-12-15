# December 15 — M7 original timestamp coverage diagnostic and evidence reuse

## Independent code/test slice
- PR527 `8b25764aa8cd98de430291797b42fb8f774d00b2`, base `8c05a13288446a7df4e48060c7aca1950c84540a`; only scripts/analyze-focus-transition-frames.py and scripts/test-analyze-focus-transition-frames.py changed. Existing original blob hashes d271385c615dd8d4716f2b6b13dcd7405c08be03 and a14139b7bfa43ad7ec176eb63c2814a367f1590b matched reconstructed local source bytes. Replacement blob hashes c852a3eca466120138fbe99c1e5dd3397a1aaa6f and 151b32f5f4a9a9d04b35961f55172c3b8e9c1c61 independently matched exact GitHub-created blobs.
- Existing PNG classification behavior preserved; separate original ffprobe CSV timestamp mode. Explicit observed refresh, timestamp quantum and trace-aligned interval(s); reject malformed/decreasing timestamps, report repeated PTS, missing interval brackets/samples, coarse timestamp resolution and adjacent gap exceeding refresh period plus timestamp quantum. The tolerance acknowledges quantization only; TIMING_COMPATIBLE_ONLY never means every refresh or compositor PASS. No writer, recorder, frozen packet mutation or application/installer/runtime changes.
- Local original tests 2/2; expanded tests 8/8 PASS. Real local synthetic H264 MKV at 144 fps, ffprobe exact controller extraction format, 36 frames, actual 1 ms timestamp quantization, window .02–.20s, 26 samples, max 7 ms, TIMING_COMPATIBLE_ONLY. Negative regression fixtures verify 14 ms boundary gap and repeated PTS, unavailable brackets/samples, coarse quantum and invalid inputs. Synthetic proof is tool verification only; no actual native footage regraded. Full local repo preflight NOT RUN because network/DNS disallows a checkout/dependencies.
- Exact CI49492146958 attempt1: validation-gate success, fast-gate failure job152361205611 at rustup toolchain install stable: static.rust-lang.org checksum fetch connection reset by peer (os error 104), before repository tests. Windows-candidate skipped. Classified external setup/network, not an established app/test failure. Bounded rerun of failed jobs requested successfully without code changes; last observed attempt 2 in_progress/pending. Attempt1 remains FAIL. Required CI/merge/resulting-main not yet established. Do not claim green from local tests.
- No new physical tool dependency in packaged candidate. Do not rebuild PR524 merely to use the independent offline reviewer.

## Reuse of prior native drag/tray/topology evidence
Compared actual Git blob identity between Dec8 cffa97c23745ec1b4f0cb2929c4c8f802cab7862 and held PR524 183116e0317e786282190cb14504d63777c61153:
| Path | Identical blob SHA |
| --- | --- |
| src-tauri/src/floating_placement.rs | e1d6a0696baaa243f697adfe9186aef70b904aad |
| src-tauri/src/windows/topology.rs | 14fc925064b91e32e6406dfe4c382de317b9295f |
| src-tauri/src/normal_shutdown.rs | 6f152a0ff2d726400a420bebc2b22a9d82d2c9ab |
| src-tauri/src/timer_region.rs | 33d7f053e2a95e60eba2bf99104c66954ca19b4a |
| src-tauri/src/focus_webview.rs | 9e8edec56c701e7bd6f17936578d634d48513a82 |
| src-tauri/src/monitor_display.rs | 67522dd93f705ef430b11ce556bc9ed5cd2e2acd |
| src-tauri/src/persistence/floating_placement.rs | 9febf8c8fd2d1944fcb2c4fd25fe94fe9a07875c |

lib.rs whole blob changed (83c4711b to 37d21cd3), but install_tray, focus_surface_hide and on_window_event move/close handler sections compared byte-identical. Exact 87bb652 to 183116e0 comparison shows only focus_motion_v4_raster.rs changed. Reuse earlier [Dec8 real drag and tray ON/OFF restart](2026-12-08-windows-pre-m10-checkpoint.md) and [two-display managed topology](2026-12-08-two-display-verification.md) within their recorded scopes. Latest no-displacement automated attempt is INCONCLUSIVE, not contradictory product FAIL. Actual final exact-package integrated moved-position, tray-menu interaction, real enumerated HDMI and independent strict gates remain open; do not convert earlier PASS into newer executable acceptance. Dec15 ordinary motion fix PASS remains scoped; strict per-refresh proof missing. No new application bug demonstrated.

41/49 scoped M5–M9 criteria, eight open; 4/10 milestones accepted. Next verify independent PR527 CI and guarded integration; keep PR524 held, M10 inactive. User-dependent native actions remain with Codex/user; no background monitoring or physical execution here.
