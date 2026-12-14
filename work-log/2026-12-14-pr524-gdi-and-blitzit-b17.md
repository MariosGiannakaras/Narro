# December 14 PR524 native GDI capture and live Blitzit B17 comparison

## B17 source-rendered disclosure and value retention PASS

Tested the actual installed Blitzit v2.6.69.1969904 through its Preferences UI. Each toggle displayed the expired-trial subscription prompt. The built-in close control returned to Preferences and allowed observation of the changed state. All original switch states were restored and verified after closing and reopening Preferences. No subscription action was taken.

| Parent | Observed original behavior |
| --- | --- |
| Pomodoros | OFF hides Work Sprint and Break Time. ON exposes both saved values. Default break remains visible and independent. Restored OFF. |
| Timed alerts during a task | OFF hides interval, sound and animated-flash controls. ON restores the original 10-minute interval and nested controls. |
| Notification Alerts | OFF hides the sound selector. ON restores Futuristic Ding. |
| Schedule reminders (system) | OFF hides Reminder timing. ON restores 10 minutes before. |
| Show success screen | OFF hides Fun GIF and the independent success sound remains visible. ON restores the enabled Fun GIF. Victory Bell remains selected. |

Combined with the prior exact-package Narro Windows result, the five B17 parent disclosures and same-session value retention are accepted as scoped source parity. Narro post-save keyboard focus already passed on the admitted package. The original source's trial prompt interrupts the post-save focus sequence, so source-specific keyboard parity is ungraded. The source session tested reopening Preferences and did not test a full application restart with a parent disabled. The Narro Fun GIF restart receipt remains separate.

## Current PR524 branch-CI executable exercised locally

Ran source 87bb65207b5a3a03059bfbdbfc9d0a8b260539c9, exact PR524 physical artifact 16698643339, executable SHA-256 9f4cf64806f34f56af48500601547c758eda77fecc6a9f9af07a8eec3598eb01. Primary 96 DPI, WebView DPR/zoom 1, system motion enabled. Same HWNDs and paused task/time at 24:37 through Board → Focus → Compact → Expanded → Compact → Panel → Home → Board re-entry. Four 500 ms motion starts and two Board presentation markers were observed.

GDI acquired an 85-second primary-display crop from a clean Notepad backdrop. The requested capture was 144 fps and achieved 5,057 decoded frames, approximately 59.5 fps. Timestamps were strictly increasing. The six reviewed intervals contain 331 frames, with maximum positive gaps of 18, 30, 20, 20, 30 and 31 ms respectively. The sampled Board crop arrived before Focus in both entries, and all six windows had zero predominantly white header frames after the first dark header. Strict Gate7 and OBS01 remain INCONCLUSIVE because the capture does not resolve every refresh of the current display. No timing verdict was inferred from the requested frame rate.

The GDI clip, full original PTS index, observer trace, review and provenance were verified in [draft evidence release 481236957](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-c5f23cfe0db48bea493f), asset 878362060, 14 files, ZIP SHA-256 7b7454837addad0e28ab130adfaa8b45fbf1bcaa04c9867d0863064ae1963b80.

## Independent M7 sources and M8 monitor-preview fallback

Reverified all six original PR389/419/437 normal/reduced draft evidence assets against the delivery index and current PR heads. Normal #389 return remains INCONCLUSIVE at 99.883s with the header before the task card. Normal #419 retains mixed Compact/Panel pixels at PTS 77.183–77.400s, and normal #437 retains stale Compact pixels at 64.883–65.050s. The latter two remain strict FAIL on their independent sources. The integrated PR524 capture cannot change those verdicts.

Rechecked the exact PR524 branch-CI visual fixture artifact 16697703600 in both themes. Mock monitor descriptors without preview images rendered their dimensions inside their existing frames, preserved the selected monitor and left Automatic and both real-screen buttons enabled. Monitor selection identity tests also passed. This covers the renderer fallback; a real Windows thumbnail-capture failure was not induced.

No physical HDMI change was performed. Windows-key Snap remains untested. PR524 remains held before main merge and M10 remains inactive.
