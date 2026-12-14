# December 14 Windows Graphics Capture follow-up

## Candidate and host

Exact held [PR524](https://github.com/MariosGiannakaras/Narro/pull/524) head `87bb65207b5a3a03059bfbdbfc9d0a8b260539c9`. [Branch CI run 49165261704](https://github.com/MariosGiannakaras/Narro/actions/runs/49165261704) passed 3/3. Windows physical artifact 16698643339, ZIP SHA256 `68cb600a1a7fb67e296a136c25cae805c5d9a1b942c642dcc0877a59ea735734`, EXE SHA256 `9f4cf64806f34f56af48500601547c758eda77fecc6a9f9af07a8eec3598eb01`. Owned PID 24108, synthetic task, Windows animations enabled, scale and app zoom 100%, primary display 144 Hz. Both captures covered the 370-by-740 right-edge region containing Focus. They do not cover the whole outgoing Main window.

## Physical findings

- **PASS, exercised endpoints and paused identity.** Home to Panel, Panel to Compact, Compact to Expanded, Expanded to Compact, Compact to Panel, Home and Panel reentry completed. The same fixture task remained paused at 24:37. The same Main and Focus hosts survived; temporary raster popup handles are separately identified in trace.
- **PASS, scoped visible observation.** The five examined windows in the white-backdrop first clip showed no predominantly white header after arrival. The second captured both Home-to-Panel handoffs and all four motion paths. Sampled second-clip images show the expected destinations and no clear reproduction of the old opaque title/Timer strip in Compact to Panel. The backdrop in that clip is dark; a white threshold there cannot rule out backdrop exposure.
- **INCONCLUSIVE, strict M7 refresh-level continuity and OBS01.** The first clip has 9,840 strictly increasing timestamps and a maximum 21 ms gap. The second has 13,796 strictly increasing timestamps in 115 s, 7 ms median and 14 ms p99/max. Each of its six trace-aligned windows contains 14 ms gaps. The short static calibration at the higher request limit approached 144 Hz; actual recordings covered about 120 fps. At 144 Hz a single refresh can therefore fall between recorded frames. The first clip ends before the second Home-to-Panel trace; the second covers it. The recorded windows, both timestamp lists and both contact sheets are preserved.
- **NOT RUN.** A physical HDMI topology event and verified normal Quit were outside the capture. The owned process was stopped after recording. Trace health was OPEN at the end. The frozen packet is marked INCOMPLETE.

## Historical source comparison

PR419 (`76d9f7a`) and PR437 (`004465a`) directly copy the complete outgoing title and Timer rectangles at full opacity in the Panel motion compositor, including their old base pixels. This provides a concrete mechanism consistent with the earlier N04 strips (PR419 PTS 77.183–77.400, PR437 PTS 64.883–65.050). [Correction a24c3a5](https://github.com/MariosGiannakaras/Narro/commit/a24c3a5de51ad12a47acf37c69c626d6189cbd41) is an ancestor of the tested head. The raster file has identical blob `91a8c93b1bfca75c32871acf82de705efe1fd7ae` at both commits. It keeps the clean target stage as the base and moves the signed glyph signal, excluding the old rectangular background. PR389 predates this module. Its independent title/header ordering observation and timing gap retain their historical disposition. Each source's original verdict remains scoped to its exact executable.

## Delivery and disposition

[Access-controlled draft evidence](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-1f9c81c24cab1bcdcfe6) is UPLOADED_VERIFIED. Asset 879477214, 174,921,651 bytes, 25 evidence files, ZIP SHA256 `ff32e5fc18c5a663f14afea3f7622079690dba4c6d9c7dad18df9d4a3d912edc`. The two original video SHA256s are `1e7b92c84bfbc127eb680d8a7eefaf20d5fb36e9766a67b1ab5d91ce898f3fc5` and `4bef1bfc9623015fb72b472026c2abf00c6efbbcdc52b95babf16b303996ec1d`. The two contact sheets were reviewed and the traces were scanned for credential patterns before delivery.

No additional code change was indicated by this pass. PR524 remains a held draft. Independent comparator gates, named strict M7/OBS01 evidence, physical HDMI and the eventual resulting-main gate remain open. No milestone checkbox changed. Evaluate any further compositor work by visible or functional impact in ordinary use at 100%; retain the frame-level uncertainty in the evidence where applicable.
