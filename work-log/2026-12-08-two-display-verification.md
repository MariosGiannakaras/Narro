# December 8 two-display Windows verification

Tested draft PR #522 source cffa97c23745ec1b4f0cb2929c4c8f802cab7862 in the isolated local Narro profile. Executable SHA-256 13ef07d2231caa27b496ec521648e625175215f79c42462e49e1c27a71c8c87b. Windows animations enabled. The existing display configuration remained LG ULTRAGEAR 2560×1080 at 100% and 2D FHD LG TV 1920×1080 at 125%, with no change to scaling or app zoom. No screenshots or raw logs are published.

## M8 monitor names and previews

**Native PASS for both tested criteria.** Windows-reported monitor names matched both cards in full and Quick Preferences. Each card contained a different desktop preview in its own frame, corresponding to the actual desktop on that display. The Windows configuration restored two active physical outputs after the topology test. Selecting LG TV in full Preferences saved DISPLAY2 and positioned the Focus host there. Selecting LG ULTRAGEAR in Quick Preferences saved DISPLAY1 and moved the same host to the primary work area. The primary panel moved from right x=2204 to left x=16 when selected, and the original Automatic/Right preference was restored in the isolated profile. No unavailable-capture fallback was induced. Product integration remains open for both M8 rows.

## M7 recovery after active display changes

**Native PASS for a Windows-managed 2→1→2 active display change.** Windows continued to enumerate both displays during the owner's HDMI disconnect attempts, so those attempts do not establish a physical unplug/reconnect verdict. After HDMI was restored, the Windows display-mode switch disabled the second active output and then restored Extend. The same Focus host moved from DISPLAY2 to visible, in-bounds DISPLAY1, then back to the original DISPLAY2 bounds. The task remained paused at 00:05, and the saved DISPLAY2 key survived. Native geometry sampling observed a short hide during each relocation; normal-speed perceptibility was not assessed. The one-display and original two-display work areas were verified at 96 and 120 DPI as applicable. A physical cable event that Windows actually enumerates and the separately scoped cold/hidden shortcut case were not exercised in this batch.

No application source changes, CI or merge were made.
