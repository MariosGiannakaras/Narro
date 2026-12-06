# December 6 Windows physical batch: Focus re-entry and corner drag

Two isolated Windows desktop recordings exercised the diagnostic candidate 0b43b561d6ea632989892276b765f988a3c137f1, physical artifact 15951672487, EXE SHA256 f63d6ec225dbec96c5a41dc196aef7787ee8234ce40d7bafe6ff495a5c78eeaa. Both recorders closed cleanly. The application's controlled exit left trace tails incomplete. The scope below is limited to this executable.

## Findings for correction

**FAIL — compact Timer cannot leave the top-right snap point on a slow continuous handle drag.** The native trace records WM_ENTERSIZEMOVE and WM_EXITSIZEMOVE on the same Focus HWND, full-window dragging enabled at 96 DPI, and 22 WM_MOVING proposals. The pointer travels from (2210,51) to (1830,231). Each intermediate proposal is (2185,25), 19 pixels left and 9 down from the original anchor. Each of the 22 after-snap rectangles starts at (2204,16). Independent GetWindowRect samples and the final HWND rectangle confirm zero displacement. A previous attempt on the title did not establish the move loop. Target the per-message snap feedback in windows/topology.rs. Retest small-step breakaway from an acquired corner, correct corner reacquisition, free drag and post-release clamp on the same native window.

**FAIL — one normal-motion re-entry frame shows only the neutral backdrop.** The normal batch contained three entries. At PTS 37.650 s the Board is visible, at 37.683 s only the desktop is visible, and at 37.717 s the moving Board is visible again. Of 628 captured frames examined across the three entry windows, only this frame matched the background-only screen test; the three adjacent original frames were individually inspected. During the second hide the diagnostic samples identify the full-screen test backdrop as foreground immediately after hide and after the compositor barrier. On the other two entries Main remains foreground at those samples. The popup reported visible and DWM returned success on each entry. Foreground change correlates with the gap; the samples do not establish frame-exact compositor causation. Perceptibility in a blinded normal-speed viewing remains unassessed. Two reduced-motion entry intervals had zero background-only candidates in 349 decoded frames. Review the outgoing-window activation and popup stacking across Main hide on this route.

## Scoped native observations

| Scenario | Observed result |
|---|---|
| Paused Focus and manual Break | Same work task and 24:37 on return. A populated unsaved subtask draft was absent from the editable control tree during the real manual Break and returned with identical text after Resume. The app reported work paused. Draft cleared afterwards. Automatic timed boundaries require a separate check. |
| Floating controls | Panel, compact Timer, expanded action strip, collapse and Panel return exercised across the recordings. The same paused time appeared in settled readbacks. Source-reference hierarchy and all transition frames remain separate acceptance clauses. |
| List lifecycle | Created a disposable QA list, archived it, restored it to Home, and archived it again. The fixture remains archived. The create dialog exposed six preset colors and the built-in picker exposed 218 icon buttons plus the initial-letter choice. No image upload or cross-restart persistence verdict. |
| Preferences | Opened Windows Shortcuts and read three global bindings and seven in-app bindings. The separate success-volume popup exposed its slider. Sound playback, full visual reference comparison and monitor hardware naming remain open. |
| Reports and Sessions | Opened list filter, four-item chart-options menu and date-range panel; moved the calendar one month back. Sessions showed Break rows, removed them when hidden and showed them again after restoring the filter. Add Session exposed the Recent Tasks picker with task and list identities, then closed without saving. |
| Other coverage | Normal tray Quit, durable restart, audio, automatic Work/Break cycle, real display topology changes, quiet latency and independent PR437/A/B acceptance were not run in these packets. No whole milestone closure. |

## Verified packet delivery

| Motion | Indexed frames | Draft asset | SHA256 |
|---|---:|---|---|
| Normal | 12,055 | [839934292](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-e21029fa3bf90378857a) | `524ab99f6b0ed3fabd8d659dea6d944f46bf7a5025d4b5857ce1ec84a4e7d5ea` |
| Reduced | 6,985 | [839945443](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-08e03dd21ced4b8efae7) | `52ea930104838eb08917f148f6abd0971d1f40a487e915ab117ed37da93ab639` |

Original MKVs, PTS, application traces and operator readbacks are inside the draft assets. UTC-to-frame alignment is bounded by the recorder startup and first-frame times. The isolated desktop had no Explorer tray. The December 5 original remains local.

## Additional Reports and Sessions checks on Windows

Candidate PR #499, source f06f592eeebdade728a5d513aafef3a96f632932, executable SHA-256 35e688b2394d9aa8dd2135c09a516b6bca20bfb708ba85f9802ab8a48c5c7e80. Capture began 17:31:58 UTC on December 6. The shared excerpt covers the first 118.999 seconds on the isolated test desktop. The later Windows file chooser and original recording are local.

| Scenario | Physical result |
|---|---|
| Overview series | PASS for Breaks only. Tasks off, Breaks on, Total off. Restored Show all series. |
| Today filter | PASS for applying Today independently in Overview and Sessions. Overview showed one work day and zero completed tasks. Sessions showed zero tasks and one Break session. Hiding Break sessions reduced the session count to zero and restoring them returned it to one. Database reconciliation remains open. |
| Keyboard focus in Sessions | FAIL reproduced twice. Focus a row action, press Enter, choose Edit, then press Escape from the detail dialog. Focus landed on the Narro document instead of the row action that opened it. |
| Nested keyboard focus | PASS for Escape from the task picker inside the detail dialog. Focus returned to Add Session. Escaping the outer detail dialog reproduced the row-focus failure. |
| List icon upload | INCONCLUSIVE. The file chooser accepted interaction, but the application readbacks did not establish acceptance of the valid image or rejection of the truncated image. |

No whole milestone was closed by this run.

Verified [draft evidence asset 841899507](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-f37c2665e91301565f07), archive SHA-256 23142e15f3812ab74e542411729780616cec261948151732f1cc3c83383cd6db.
