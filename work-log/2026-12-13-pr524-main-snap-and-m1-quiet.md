# December 13 Main Snap, M1 quiet and M7 trace follow-up

## Main caption on the admitted physical package

Windows 10, primary LG ULTRAGEAR at 96 DPI, source a3295d0e461018a2ed9fd25f973152b8d20b9b98, physical artifact 16660082815, verified EXE 7be6c5f12573e444049fd27b36800e36db2475f306fbb4ea48acf86c7298dedd.

- **Pointer resize PASS.** Native client width changed 840 → 760 px from a drag on the exact right border. Native client height changed 852 → 792 px from a separate drag on the bottom border.
- **Mouse Snap PASS.** Dragging the custom caption to the top of the primary desktop maximized the same Main HWND to the visible 2560×1080 display. Restore returned the same HWND to the previous 1134×792 client size. Dragging to the upper-right desktop corner produced the native 1280×540 visible quadrant; dragging the caption down restored the 1134×792 client. Window bounds and maximize status were checked through Win32.
- Win+Arrow was not run. Win+Z and Windows 11 maximize-hover layouts were outside this Windows 10 run. Earlier native Alt+Space/Size and caption action results remain scoped to their observed paths.

## M1 floating-only diagnostic measurement

Diagnostic artifact 16660342161, executable SHA-256 e8c60f0615f12db2a13162417aaa83a92d6da64098a1ad65fc4c7bddec569c94. All three native preflights confirmed one visible 340×110 compact region at 96 DPI and zero Main HWNDs. The Compact Timer was idle. Each run used 30 seconds warm-up and a requested 60-second sampling window, with the recorder stopped. The harness accepted all runs with zero process-tree churn.

| Run | Mean CPU % of one logical core | Mean CPU % of total capacity | Mean working set MiB | Mean private MiB |
| --- | ---: | ---: | ---: | ---: |
| 1 | 0.882 | 0.073 | 373.3 | 237.2 |
| 2 | 0.712 | 0.059 | 372.7 | 236.6 |
| 3 | 0.387 | 0.032 | 373.8 | 237.3 |
| Median | 0.712 | 0.059 | 373.3 | 237.2 |

The first setup was stopped in warm-up after detecting 120 DPI and excluded from the measurement. The diagnostic profile temporarily selected the primary monitor, then its original selection was restored and read back. After the valid batch, a second launch recreated Main with its diagnostic route on the original PID. The Compact Focus HWND survived. No Windows display or motion settings were modified.

## Current M7 frame interpretation and integration

The same local Desktop Duplication recording shows Panel body compression at PTS 4.500–4.608s during collapse and during the early part of the reverse route. Source review confirms the measured Panel staging path rescales the tall cleanplate into the interpolated envelope while placing the principal title/timer separately. The existing raster contract covers resampling the complete body. The observed condition is scoped to intermediate frames. Its ordinary-speed perceptibility, complete display-refresh coverage and the independent source gates remain unverified. No compositor change was made.

PR526 corrected a static frontend contract that expected native disabling during saves. The test now verifies temporary save gating with focus retention and respects the existing disabled parent guard. [First run](https://github.com/MariosGiannakaras/Narro/actions/runs/49109795212) stopped before packaging. The full local frontend preflight passed at 87bb65207b5a3a03059bfbdbfc9d0a8b260539c9 and [exact-head rerun](https://github.com/MariosGiannakaras/Narro/actions/runs/49110362297) passed the fast gate. The updated source changes only a contract test relative to the already locally verified PR526 product code. PR524 remained held at the time of this receipt. HDMI is outside this batch.
