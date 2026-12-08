# December 8 local criteria batch

Executed in the native Windows Narro UI on the isolated M7Local profile. Used the local checkpoint executable associated with source cffa97c (SHA-256 13ef07d2231caa27b496ec521648e625175215f79c42462e49e1c27a71c8c87b). Both live WebViews reported DPR 1, viewport scale 1, and reduced motion false; Windows minimize animations were enabled. The active 2560×1080 display was at 100%. This report records scoped native results. No media or raw telemetry are published.

| Milestone | Criterion | Native result |
|---|---|---|
| M5 | Recurring parent menu | PARTIAL. The real parent overflow showed Update Recurring and Remove Recurring. Update opened the editor. A persisted update and actual removal were not exercised. |
| M6 | Focus list selector | PASS. Keyboard selected a populated list using End and Enter. Its scoped queue replaced All Lists. Home and Enter returned to All Lists and the same paused task at 05:09. |
| M6 | Break history | PASS. A new Break appeared first in Done as 1min. The isolated database stored the new 23-second Break next to the correct task. |
| M6 | Numeric completion feedback | PASS for this fixture. With EST 240s, 28s Work and a separate 23s Break, the success UI displayed EST 4min, Taken 1min and 4 minutes early. This observes the displayed rounding for these inputs. |
| M6 | Break temporary header EST | PASS. The Today header showed Est 14min before Break and 24min during a planned 10-minute Break. The live task EST stayed 0:04:00. After Work completion the aggregate was 10min for the remaining tasks. |
| M6 | Overdue relative age | PASS. The overdue fixture dated October 5 displayed amber 64d ago on December 8. |
| M7 | Drag, topmost and taskbar | INCONCLUSIVE for the remaining taskbar clause. Windows window styles identified the Focus host as topmost. This does not resolve Explorer membership because the native framework adds/removes the taskbar tab through ITaskbarList. |
| M7 | Expanded action strip | PASS. Start Break entered Break; Resume ended Break into paused Work; Resume then ran and Pause froze Work. Skip started the next task and was followed by Pause. Done committed the fixture and showed success. Notes opened the editor. Return restored the Panel. |
| M8 | Preferences info icons | OBSERVED. Panel side showed the info glyph and inline explanation. Verified pointer hover produced no tooltip. The three rendered glyphs have no keyboard tab stop and are decorative. Canonical interaction parity remains open. |
| M8 | Monitor thumbnail selector | PASS for one display. The actual LG ULTRAGEAR thumbnail was visible. Selecting it moved the selected border to the display card; Automatic was restored. Multi-display behavior remains separate. |
| M8 | Success sound effect | PASS for enabled sound. On actual committed completion with Victory Bell configured at 100%, the Windows default endpoint peaked at 0.27012 after a silent baseline. This was not a sound-preview click. |

The standalone Expanded action strip row is complete. Source-reference criteria, hardware cases, and integration are outside this batch. The remaining independent local gaps are persisted recurring-parent menu actions and Explorer taskbar membership. The local profile used synthetic tasks.
