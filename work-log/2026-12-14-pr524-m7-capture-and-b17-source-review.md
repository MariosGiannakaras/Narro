# December 14 PR524 Windows capture and B17 source review

PR524 remained draft at 87bb65207b5a3a03059bfbdbfc9d0a8b260539c9. The host ran the already admitted physical artifact 16675281811, executable SHA-256 21e89c0cc7d830a05a724071b4182d22394d49ee9f676950a1f160c33ae61418. Native PID 3052 matched this source and feature in the observer trace. The primary Windows display was at 96 DPI, with WebView2 DPR and viewport scale 1, and system motion inherited and enabled.

## M6 and M7 Windows batch

Test Board → Focus → Compact → Expanded → Compact → Panel → Home → Board re-entry preserved the same Focus and restored Main HWNDs and the same paused Pomodoro at 24:37. The trace recorded two successful Board raster handoffs and four 500 ms motion starts. JS readback on the settled Panel reported client/scroll widths of 340/340 for document, body and root. Functional route and tested horizontal overflow checks passed.

A 90-second Desktop Duplication crop requested 144 fps against our Notepad backdrop. The local MKV SHA-256 is 83816b590ad307e6b242eca139f6ca7f983b91627540f73a01af13aeac8789ba. The table brackets the native markers using their wall-clock offset from recorder startup. The markers do not identify per-refresh presents. The white-header check used >91% near-white pixels in a 300×48 px header strip after the first dark header sample.

| Event | Frames reviewed | Max positive PTS gap | Mostly white header after arrival |
| --- | ---: | ---: | ---: |
| Board entry | 100 | 27 ms | 0 |
| Panel → Compact | 93 | 28 ms | 0 |
| Compact → Expanded | 104 | 31 ms | 0 |
| Expanded → Compact | 100 | 26 ms | 0 |
| Compact → Panel | 102 | 28 ms | 0 |
| Board re-entry | 102 | 29 ms | 0 |

Sampled visual review showed the Board raster followed by the expected Panel on both entries and the intended compact/expanded endpoints. Panel body compression recurred in the protected intermediate staging; earlier analysis identifies tall cleanplate scaling as its source. Strict Gate7 and OBS01 remain **INCONCLUSIVE**. The cropped recorder had 1,546 non-increasing timestamp pairs over 9,941 frames, including 90 in the six reviewed windows. The capture cannot resolve every display refresh, ordinary-speed perceptibility or the full-screen outgoing Main handoff. The original MKV, technical traces and analysis were uploaded together in the verified draft release linked below. The independent PR389/419/437 source verdicts are unchanged. Physical HDMI was outside the run.

## B17 original Blitzit comparison

Reviewed the protected original VE-014 Preferences tutorial and current v2.6.69 Preferences images. Pomodoro OFF hides Work Sprint and Break Time with the manual break control still visible, and the original tutorial shows the ON children at approximately 1:04–1:09. The current images corroborate the enabled timed-alert interval/sound/flash, notification sound, scheduled-reminder timing, and Fun GIF child controls. Success sound has a separate row and control in the originals. This establishes scoped source agreement for the visible hierarchy and the Pomodoro disclosure. The inspected original moments did not establish all four other OFF paths, retention on round-trip/restart, or keyboard focus parity. Narro's existing exact-package five-parent native PASS stands.

## PR524 branch CI artifacts

[Windows CI 49165261704](https://github.com/MariosGiannakaras/Narro/actions/runs/49165261704) passed all three jobs on the same source commit. Independently verified remote ZIP size and digest, archive CRC and all 14 manifested members against source/run/attempt.

| Package | Artifact | EXE SHA-256 |
| --- | ---: | --- |
| Physical | 16698643339 | 9f4cf64806f34f56af48500601547c758eda77fecc6a9f9af07a8eec3598eb01 |
| M7 validation | 16698722343 | 9f4cf64806f34f56af48500601547c758eda77fecc6a9f9af07a8eec3598eb01 |
| M1 diagnostic | 16698697667 | 063ca6146450a04bb19d8ce8447b86535f8569ee0ed5c96694d003d25fb2f582 |

These executables have different hashes from the previously admitted dispatch artifacts, so branch-CI artifact verification is technical admission only. The physical verdict in this receipt belongs to artifact 16675281811. PR524 remained held before main merge and M10 remains inactive.

## Verified delivery

GitHub draft release 481226195, asset 878317535, 28 manifested files, 4483454 bytes. ZIP SHA-256 796f83b420a545ac5209996f2a975ae83da9984cba1c5bd374617791709a5230. [Draft evidence release](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-5b02190bbb05dc5b99d2).

The frozen packet preserves the incomplete timing verdict, original recording and indices, technical traces, derived reference review, and candidate provenance.
