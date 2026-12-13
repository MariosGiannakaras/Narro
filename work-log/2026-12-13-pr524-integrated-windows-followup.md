# December 13 integrated PR524 Windows follow-up

The B17 correction from PR525 was fast-forwarded into the held PR524 integration branch. GitHub records PR525 as merged into that branch. PR524 remains draft and held before main integration. Current source a3295d0e461018a2ed9fd25f973152b8d20b9b98. [Windows CI 49074562556](https://github.com/MariosGiannakaras/Narro/actions/runs/49074562556) runs on this revision.

## Host results on the local debug build

Verified executable SHA-256 cdc555ba08b9de615132f19e7ec3a1ce706286cde856b2a9079cc5806b79e577. The existing M7Local test profile was used. Scope is the primary display at 100%, viewport zoom 100%, and system motion enabled.

- **M6 Quick Task submit PASS.** Added a named QA task from Focus after selecting its test list. SQLite returned the same selected list and Today lane. The same task appeared immediately in the list preview on Main after Focus Home. The original task remained paused at 00:05 throughout. The synthetic task remains in the isolated QA profile.
- **M7 local Gate 7 sequence observed.** A bounded 45-second 60 fps GDI crop on a clean Notepad backdrop covered Board → Panel, Panel → Compact → Expanded → Compact → Panel, and return to Main. The four Panel/Timer transition windows contained 446 frames, max PTS interval 33.3ms, and no broad white header frame. Contact sheets showed the intended surfaces and paused 00:05. The Board entry interval had a 266.7ms capture gap. A separate bounded 18-second Desktop Duplication capture of re-entry showed incoming Board raster then the correct Panel, with no broad white header after first surface arrival in 103 inspected frames and 33.3ms maximum gap in the examined transition interval. The Panel document, body and root measured 340 client/scroll pixels. Normal-speed playback perceptibility and strict frame continuity are unconfirmed. This local build is distinct from the final CI package.
- Prior GIF restart and Timer fallback results remain linked to the exact same local debug executable. Physical HDMI topology change, source-specific comparator gates and package verification stay open.

Both recordings were capped and stayed local. No raw media was uploaded.
