# December 13 integrated PR524 Windows follow-up

The B17 correction from PR525 was fast-forwarded into the held PR524 integration branch. GitHub records PR525 as merged into that branch. PR524 remains draft and held before main integration. Current source a3295d0e461018a2ed9fd25f973152b8d20b9b98. [Windows CI 49074562556](https://github.com/MariosGiannakaras/Narro/actions/runs/49074562556) passed all 3 gates on this revision.

## Host results on the local debug build

Verified executable SHA-256 cdc555ba08b9de615132f19e7ec3a1ce706286cde856b2a9079cc5806b79e577. The existing M7Local test profile was used. Scope is the primary display at 100%, viewport zoom 100%, and system motion enabled.

- **M6 Quick Task submit PASS.** Added a named QA task from Focus after selecting its test list. SQLite returned the same selected list and Today lane. The same task appeared immediately in the list preview on Main after Focus Home. The original task remained paused at 00:05 throughout. The synthetic task remains in the isolated QA profile.
- **M7 local Gate 7 sequence observed.** A bounded 45-second 60 fps GDI crop on a clean Notepad backdrop covered Board → Panel, Panel → Compact → Expanded → Compact → Panel, and return to Main. The four Panel/Timer transition windows contained 446 frames, max PTS interval 33.3ms, and no broad white header frame. Contact sheets showed the intended surfaces and paused 00:05. The Board entry interval had a 266.7ms capture gap. A separate bounded 18-second Desktop Duplication capture of re-entry showed incoming Board raster then the correct Panel, with no broad white header after first surface arrival in 103 inspected frames and 33.3ms maximum gap in the examined transition interval. The Panel document, body and root measured 340 client/scroll pixels. Normal-speed playback perceptibility and strict frame continuity are unconfirmed. This local build is distinct from the final CI package.
- Prior GIF restart and Timer fallback results remain linked to the exact same local debug executable. Physical HDMI topology change, source-specific comparator gates and package verification stay open.

Both recordings were capped and stayed local. No raw media was uploaded.

## Final CI package and Windows retest

| Package | Artifact | ZIP SHA-256 | Executable SHA-256 |
|---|---|---|---|
| Physical | 16660082815 | d3302d4e73dc7f1c5aca5b3e6cd6c5a7e69c09dff1ba2f3b6b41e33ca897d576 | 7be6c5f12573e444049fd27b36800e36db2475f306fbb4ea48acf86c7298dedd |
| M7 validation | 16660192278 | ba83b40b6dd78fc7f690103e5036e5bda4268401fd2c2ee0d1c2db5cf2ceabce | 7be6c5f12573e444049fd27b36800e36db2475f306fbb4ea48acf86c7298dedd |
| M1 diagnostic (no physical-observability) | 16660342161 | 9866d68af5ca3fa29acb1c20fc468bfaebab67b3e01ae1e4fc3abc85c97cb974 | e8c60f0615f12db2a13162417aaa83a92d6da64098a1ad65fc4c7bddec569c94 |

Verified archive SHA/CRC and all 14 manifested members (5+2+7). Physical host Q0 PASS. The actual running binary and observer process source matched this package, and the Focus WebView reported DPR and viewport scale 1, system motion enabled, and 340 px document and viewport width.

- **M8 B17 packaged PASS for Fun GIF retention.** OFF hid the child but SQLite retained Fun GIF enabled; ON showed it enabled again. Celebration sound remained independent. The earlier exact source local run also tested restart while OFF.
- **M8 integrated two-screen readback PASS.** Full Preferences showed the correct LG ULTRAGEAR and 2D FHD LG TV names and matching, visibly different thumbnails in the final package. Both monitors were active at their original 100%/125% configuration. The earlier source-compatible native card-to-screen placement result remains applicable. The unavailable-capture fallback was not induced.
- **M6/M7 packaged functional PASS for the exercised presentation routes.** Board → Focus, four Panel/Timer changes, Home, and Board re-entry preserved the same Focus HWND, the same restored Main HWND and the same paused Pomodoro at 24:37. The physical trace carried four 500ms motion starts and two Board raster handoffs. The bounded 65-second Desktop Duplication clip had 820 analyzed header frames over six relevant intervals, no predominantly white header after surface arrival and a max 33.3ms interval in each analyzed window. The targeted 120 fps capture request checked 1004 header frames over the four mode transitions, with no predominantly white header and a worst interval of 33.3ms. The system was at 144 Hz. These clips establish the observed presentation behavior. Full strict frame continuity, source comparator gates and real-time perceptibility remain unverified. The capture crops were local and time-bounded.

The integrated candidate remains held because the open acceptance scopes include strict M7 and enumerated HDMI topology. This turn used no physical cable intervention and performed no main code merge or resulting-main release validation.
