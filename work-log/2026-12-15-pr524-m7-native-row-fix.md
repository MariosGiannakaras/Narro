# December 15 Panel motion row correction

Exact draft [PR524](https://github.com/MariosGiannakaras/Narro/pull/524) head `183116e0317e786282190cb14504d63777c61153` now crops the taller Panel plate at native scale as the envelope changes. [CI run 49479718429](https://github.com/MariosGiannakaras/Narro/actions/runs/49479718429). See [the correction and retest checkpoint](work-log/2026-12-15-pr524-m7-native-row-fix.md).

The previous [live 100% review](2026-12-15-pr524-m7-ordinary-visual-verdict.md) showed task rows flattening during Panel contraction and stretching on return. The compositor applied full-height resampling to the taller clean plate on every intermediate frame. The revised compositor copies the visible native rows into the animated envelope. This preserves glyph dimensions and progressively reveals or clips rows at the boundary. Shared title/time staging and endpoint handling use their existing paths.

Added a pixel regression test for three consecutive native-height rows in both directions at 340 and 425 physical pixels. Motion v4, single Focus architecture and protected Timer resize checks passed locally. The packaged Windows artifact remains pending at this checkpoint. The local physical verdict is below. The prior physical artifact remains historical for this code change.

Retest Panel → Compact and Compact → Panel at 100% with system animations, confirm the same paused task and reachable actions, then exercise the real drag and a normal Quit with true new PID. HDMI remains deferred by the user. Source-specific historical holds remain. PR524 remains draft.


## Local Windows ordinary-motion retest

Built exact source `183116e0317e786282190cb14504d63777c61153` locally in debug mode with the existing isolated M7Local app identifier and physical-observability feature. EXE SHA256 `c03359d0f233f24a57b64c63c1dfdcc483d6b69e62d7457892b9682e9406edf2`. Native trace confirmed exact source and PID 21092. Primary 2560×1080 at 96 DPI, reported WebView DPR/zoom 1, system motion enabled, display 144 Hz. All 13 focused compositor tests passed in a local harness. The new row test failed against the prior source on the expected misplaced pixel.

- **PASS on the local source build for the reproduced issue.** Two Panel contractions and one expansion retained native-height text. The Panel clips or reveals rows at the moving boundary, and returns to a clear settled view. The isolated CI944 test task stayed paused at 00:05 through all exercised Panel/Compact/Expanded changes. The distinct historical demo used a different QA task and prior exact package.
- **INCONCLUSIVE for strict per-refresh continuity.** The 87-second display crop has 10,439 increasing frame timestamps, 7 ms median interval and 21 ms maximum. This pass resolves the observed row distortion on the local build.
- **INCONCLUSIVE for pointer drag.** The attempted Expanded Timer drag left the HWND at [2204,16,2544,716]. The Windows Move command entered the native move loop. The UI driver timed out before it completed or changed position. That process was stopped for cleanup.
- **PASS for the normal shutdown handler and relaunch in diagnostic scope.** The built-in probe called the same native shutdown handler as the tray. PID 23932 exited with code 0 and CLOSED trace, zero lost events. A fresh PID 14200 opened the same test task at the same paused 00:05. The tray click and position retention of a successfully dragged Timer remain unverified. HDMI remains deferred.

[Verified draft evidence](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-8b1a64c851da8d2f22e0) includes the original video, 1× excerpt, PTS, geometry, three process traces and the scoped verdict. Asset 883723357, 31 files, ZIP SHA256 `3bb979ba4e95a7d0c86f5fd2d532e7389e4aa0cab63b7c6c7731d157e47ed867`. No milestone checkbox changed; PR524 remains held.
