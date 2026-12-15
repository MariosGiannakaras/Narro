# December 15 Panel motion row correction

Exact draft [PR524](https://github.com/MariosGiannakaras/Narro/pull/524) head `183116e0317e786282190cb14504d63777c61153` now crops the taller Panel plate at native scale as the envelope changes. [CI run 49479718429](https://github.com/MariosGiannakaras/Narro/actions/runs/49479718429). See [the correction and retest checkpoint](work-log/2026-12-15-pr524-m7-native-row-fix.md).

The previous [live 100% review](2026-12-15-pr524-m7-ordinary-visual-verdict.md) showed task rows flattening during Panel contraction and stretching on return. The compositor applied full-height resampling to the taller clean plate on every intermediate frame. The revised compositor copies the visible native rows into the animated envelope. This preserves glyph dimensions and progressively reveals or clips rows at the boundary. Shared title/time staging and endpoint handling use their existing paths.

Added a pixel regression test for three consecutive native-height rows in both directions at 340 and 425 physical pixels. Motion v4, single Focus architecture and protected Timer resize checks passed locally. Both the local and exact CI package physical verdicts are below. The prior physical artifact remains historical for this code change.

Retest Panel → Compact and Compact → Panel at 100% with system animations, confirm the same paused task and reachable actions, then exercise the real drag and a normal Quit with true new PID. HDMI remains deferred by the user. Source-specific historical holds remain. PR524 remains draft.


## Local Windows ordinary-motion retest

Built exact source `183116e0317e786282190cb14504d63777c61153` locally in debug mode with the existing isolated M7Local app identifier and physical-observability feature. EXE SHA256 `c03359d0f233f24a57b64c63c1dfdcc483d6b69e62d7457892b9682e9406edf2`. Native trace confirmed exact source and PID 21092. Primary 2560×1080 at 96 DPI, reported WebView DPR/zoom 1, system motion enabled, display 144 Hz. All 13 focused compositor tests passed in a local harness. The new row test failed against the prior source on the expected misplaced pixel.

- **PASS on the local source build for the reproduced issue.** Two Panel contractions and one expansion retained native-height text. The Panel clips or reveals rows at the moving boundary, and returns to a clear settled view. The isolated CI944 test task stayed paused at 00:05 through all exercised Panel/Compact/Expanded changes. The distinct historical demo used a different QA task and prior exact package.
- **INCONCLUSIVE for strict per-refresh continuity.** The 87-second display crop has 10,439 increasing frame timestamps, 7 ms median interval and 21 ms maximum. This pass resolves the observed row distortion on the local build.
- **INCONCLUSIVE for pointer drag.** The attempted Expanded Timer drag left the HWND at [2204,16,2544,716]. The Windows Move command entered the native move loop. The UI driver timed out before it completed or changed position. That process was stopped for cleanup.
- **PASS for the normal shutdown handler and relaunch in diagnostic scope.** The built-in probe called the same native shutdown handler as the tray. PID 23932 exited with code 0 and CLOSED trace, zero lost events. A fresh PID 14200 opened the same test task at the same paused 00:05. The tray click and position retention of a successfully dragged Timer remain unverified. HDMI remains deferred.

[Verified draft evidence](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-8b1a64c851da8d2f22e0) includes the original video, 1× excerpt, PTS, geometry, three process traces and the scoped verdict. Asset 883723357, 31 files, ZIP SHA256 `3bb979ba4e95a7d0c86f5fd2d532e7389e4aa0cab63b7c6c7731d157e47ed867`. No milestone checkbox changed; PR524 remains held.


## Exact CI package on Windows

[CI49479718429](https://github.com/MariosGiannakaras/Narro/actions/runs/49479718429) passed 3/3 on `183116e0317e786282190cb14504d63777c61153`. The branch physical artifact 16851373806 matched the remote and local ZIP digest `727c9ec341004071c2feb217da9c1848f33fd9176fe95f4c70c3bdaf65568039` and all five manifested payloads. EXE SHA256 `57e05386b89e8d8cf0f4fbedf7529b5b8188eca811914f992332c326f48ab896`. The Windows runner's distinct packaged runtime fixture archive (16850394430) passed independent ZIP size, SHA and CRC checks. The repository validator passed on its screenshots, transition frames, DOM widths and native HWND/DPI records.

PID 21236, Main HWND 592784, Focus HWND 461698. Primary 2560×1080 at 96 DPI, WebView DPR/zoom 1, animations enabled. The ordinary 1× retest used the same M7 C5 CI873 synthetic task that reproduced the earlier distortion.

- **PASS for the ordinary visual issue.** Rows retain their height through Panel ↔ Compact. Main→Focus, four Panel/Timer changes, Home and re-entry completed with the original Focus HWND and paused Pomodoro at 24:37. The moving boundary clips the lower list rows at native scale and reveals them on return. No recurrence of the prior horizontal compression was observed.
- **INCONCLUSIVE for the separate strict refresh-level M7/OBS01 test.** 8,398 increasing frame timestamps, median interval 7 ms, maximum gap 21 ms on the 144 Hz display. The source-specific historical verdicts are unchanged.
- **INCONCLUSIVE for pointer drag.** The attempted Compact drag left the native pixel rectangle unchanged at [2204,16,2544,716]. This agrees with the current tool limitations seen in the local test and does not establish a product drag verdict.
- **PASS for the diagnostic normal-shutdown and restart path.** The package's built-in probe invoked the normal shutdown handler. PID 23380 exited 0 with CLOSED trace and zero lost events. New PID 24828 reopened the same fixture at paused 24:37. Actual tray-menu activation and dragged-position ON/OFF persistence remain unverified. HDMI stays deferred.

[Verified exact-package draft evidence](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-c3942eff886ee96ef932) includes the original recording, 1× excerpt, PTS and native evidence. Asset 883777147, 30 files, ZIP SHA256 `06aec706309321c00337af751114a0fd714005a62ba6afd6c165a47579300fdd`. The bundled release is validated within this scope. The draft stays held and the 41/49 ledger remains unchanged pending the distinct acceptance conditions.
