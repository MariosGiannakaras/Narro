# M11 · Windows evidence and interpretation

Reviewed 2026-12-27. [Decisions](README.md) · [105 comparisons](FINDINGS.md) · [Frozen archive hashes](../BLITZIT_LIVE_REFERENCE_AUDIT.md#frozen-windows-capture-inventory) · [Pass 3](../BLITZIT_VISUAL_CALIBRATION_TRACKER.md)

## Coverage and reproducibility

- [78 archive members](assets.csv) in ten private draft ZIPs. ZIP CRC, member SHA-256, JSON and JSONL parsing and decoded video counts checked. The comparison uses window captures, OBS-derived clips, session notes and window geometry. No new capture, application launch, account data export or release. The archive index covers the admitted members only. Separate raw workspace artifacts remain local.
- [15 clip IDs](clips.csv) with exact archive, member, SHA-256, dimensions and FPS. All 119,412 decoded frames at 60 fps were included in consecutive-frame analysis. Total 1,990.2 seconds across files, including parallel streams. This is not unique wall time. Use the ID as a two-character string. 00/01 show stable Timer interactions, 10 stable settings and lifecycle, 20/21 beta drag and scheduling, 30 beta Workspace, 40/41 beta dark workflows, 42 stable shell and dialogs, 50/60 stable initial use and maximization, 70/80/81/90 supplemental stable transitions. First-party recordings contain multiple states. Chapter labels are approximate navigation aids.
- [2,395 change groups](changes.csv). Zero-based frame numbers and MKV timestamps. For each pixel take the maximum absolute difference of decoded B, G and R against the previous frame. Keep an index sample at 8 or more pixels over 8 levels. Count pixels over 30 separately. Frame zero is a baseline. Split when consecutive sample indices differ by more than five frames or the next index exceeds the start by 180. There are 15,797 retained images including baselines. Only the metadata is tracked here. Span is last PTS minus first, excluding the previous quiet frame. A one-frame span of zero gives no animation duration.
- For each group, compare the preceding retained image to the strongest frame and final frame in half-resolution JPEG derivatives, threshold 30, dilate 4×4, take up to three largest external rectangles by area and project coordinates to the original grid. The two halfres columns count changed pixels before dilation. Rectangles can include cursor, compression, GIF and adjacent components. These are approximate regions, unsuitable for exact pixel or palette extraction.
- In priority order, 15 baselines, 447 groups below eight strongly changed pixels, 1,114 with one strong sample, 15 returning to at most 18% of the start-to-peak area with peak over 30 half-resolution pixels, 22 ending with over a quarter of the surface changed, 487 remaining small changes with peak below 180 original pixels and 295 remaining multi-frame changes. This profiles every group. Semantic conclusions are from targeted visual inspection and cross-checks. The groups are not 2,395 distinct animations or individually confirmed human labels.
- [Native rectangles](windows.csv) are event samples from session clocks. The window index is an ordinal in a sample, not a persistent ID. Two parallel streams 80 and 81 share a timeline. 80/81 had animations disabled and are used for static observations only. The 00/01 bundle spans multiple settings. Do not generalize a captured duration across them. Do not time a native morph from window-only rescaling, clipping or black borders. Native sampling is coarser than video. No simultaneous measurement of the accepted Narro executable was performed.
- Narro comparison uses application f39e3aa9, the 98337b1a fixtures except for changed Sessions and older 17f5cd41 runtime samples only for host geometry context. [Narro CSS and JS references](narro-motion.csv) include 149 CSS entries and 52 timing candidates, including helper and regression code. They are declarations, not proof of execution. Motion v4 uses 500ms for ordinary presentation transitions with smoothstep and separate anchor, chrome, metadata and row reveals. The 270ms CSS clip transition and 130ms hover opacity belong to other mechanisms.

## Motion reconciliation

| Action | Visible sequence and boundary | What follows |
|---|---|---|
| Stable hover | 01 frames 827–840, 13.783–14.000s. The title and actions overlap at 13.850. From 15.683 to 17.067 labels change width then fade out. | Keep targets fixed. Do not use the duration of a pointer sweep as a single fade. |
| Beta hover | 20 around 286.917–287.117s, outgoing content travels down while buttons enter above. At 287.25 it reverses. | The packaged action slide starts at +6px. Its direction alone cannot explain this entire composite. |
| Beta Tower to Pill | 41 at 56.133s the counter is in place, at 56.250 a title fragment appears, at 56.383–56.450 the title is readable. Return changes surfaces near 80.933. | timerSlideInLeft declares horizontal entry and fade. CSS does not establish the active timing curve. |
| Beta notes | 40 video 241.45–241.65s reveals frame, toolbar and text, closing around 250.25–250.50s. Corresponding native samples at 241.77–241.99 and 250.63–250.84 use the session clock. | Height approaches 216 from 87, then 87 from 216. Stable x, near-centred growth. Distinct from expansion of subtasks. |
| Countdown | 10 at 150.067–150.317s the card grows, exposes metrics and displaces the queue. At 158.20 Extend is explicit. 41 at 106.933–107.933s shows expiry then automatic overtime. | Compare the time model before styling the counter. |
| Completion | 10 at 197.58–203.23s contains a GIF, title strike and a changing denominator. 41 at 117.57–118.08s shows the progress change while the result appears. | Beta style contains scale .95→1.02→1, a six-child fade stagger and strike. GIF playback duration is independent. |
| Board | 60 at 19.88–21.28s a stable card changes lane and totals settle later. 20 at 216.46–219.60s the lifted card crosses a scrolling viewport, comes back to Today and loses its shadow. | Data update, pointer motion, viewport motion and drop settle are distinct. |
| Dialog and navigation | 42 at 19.617–19.683s a centered list editor appears over a darker backdrop. 51.08–52.10s includes pointer movement and a date picker. 40 at 331.78→332.68s shows skeleton then bars. | Neither total interval measures a CSS transition in isolation. Keep layout stable and restore focus. |

[Keyframe inventory](keyframes.csv) lists 69 packaged definitions including repeated scoped variants, framework defaults and excluded companion effects. Timing entries are references found in matching animation shorthands across each package, not computed durations. Conditional selectors, inline JS transitions, untriggered variants and exact compositor timing are unresolved. Stable text scrolling declares 30s with 1s delay and holds at direction changes, accordion height uses 200ms, toast opacity and horizontal scale use 500ms. Beta timer fast/base/slow variables are 120/200/350ms. Pulse changes opacity from 1 to .55 and back in 2s, glow uses a 4px spread, the animated completion gradient spans 4s and strike grows from the left. The static inventory alone does not demonstrate that these ran in a given clip.

## Source and color evidence

The installed archive SHA-256 values matched the earlier structural analysis. Read-only inspection used packaged styles, without executing application bundles. [CSS hashes](sources.csv) cover 17 stylesheets in 2.6.69 and two in 3.0.54. No third-party bundles, fonts or images are included.

- 2.6.69 app.asar — 38573dc2c70dcbfe76691b20fa81571fa4b81ea7455192a0044199697ef0658a
- 3.0.54 app.asar — f4a0f6b787522a4e3e7bc1453c38a9e2aad60dfe7cdbd6a52d911776950c5c08

[Palette](palette.csv) records 235 scoped declarations, including repeated aliases, non-color timer properties and Narro tokens. It is a selected semantic inventory. RGB for stable utilities with a separate opacity variable is the opaque base. Actual alpha, color profile, compositing, font fallback and selected class on every individual instance cannot be recovered from encoded video. The beta notch variant and companion are outside the Windows Pill comparison.

| Role | 2.6 declarations | Beta declarations | Narro proposal |
|---|---|---|---|
| Surfaces | light-1000 #e8e8e8, light-900 #f5f4f4, light-800 white | neutral-100 #f4f4f5 / #111, neutral-200 white / #171717. Timer white / #111 | Keep canvas #ececec / #111 and raised white / #171717. Reserve a distinct surface for active work. |
| Action | primary-300 at 90° #55d9c6→#b5d982, 400 #4abdad→#9bba6f, 500 #44af9f→#96b56a | Done gradient 135° #55d9c6→#86d982, success glow 90° #4abdad→#9bba6f | Existing #48d6c5→#b7d96d for progress. Use dark labels or a solid accessible button. Keep user colors and Spectrum Core independent. |
| Feedback | Amber overtime in 01. The rendered foreground token is unverified. | Delta over #cc2e41 / #ff3d54, alpha 1a / 1f on the background. Done border #0e9985 / #55d9c6. | Distinguish overtime from data errors. Consider + in place of the current minus. Keep #92510e / #efb466. |
| Elevation | Light card edge, transient drag shadow. Exact per-state composition unknown. | Timer shadow 0 2px 10px with black alpha 0d / 14. Separate Pill drop shadow 0 8px 20px with black alpha 59. | Preserve the accepted native shadow exception. CSS elevation and native shadows have different bounds. |

Relative luminance contrast for opaque pairs, calculated in linearized sRGB as (lighter + .05)/(darker + .05). Beta #111 on white 18.88, #666 on white 5.74, #858585 on #111 5.12, #0e9985 on white 3.55. Narro primary on raised 17.49 light and 16.41 dark, secondary 5.76 and 6.61, warning 6.17 and 9.72. White on #48d6c5 is only 1.79, dark #181a19 on the two accent endpoints gives 9.75 and 10.96. White on solid #16756d gives 5.53. These are design checks on pairs, not a claim that white is actually used on every gradient.

## State, provenance and limits

| Surface | Corroboration | Not observed or unresolved |
|---|---|---|
| Shell and lists | 42, 50, 60 and SS-C01, C03–06, C16 cover rest, empty, hover, menu, edit, picker, search and maximize. | Delete confirm/cancel, failed writes, undo durability, outside click and restart for each modal. |
| Board and editor | 10, 20, 40, 60 and SS-H01/H02 cover entry, EST, Enter, saved Notes, progress, drag and schedule changes. | Exact pointer threshold in Blitzit, interrupted drops, invalid inputs, repeated saves, concurrent edits and recovery. |
| Focus | SS-C18–21 reconcile the earlier static two-row Timer with the single-row 01. The title and note survive a visible switch in 40. 2.6 worker evidence supports separate expiry and Extend. Beta window samples support geometry changes with a common host on the observed path. | Rule determining height across tasks, cancellation mid-morph, long-title end-to-end loop, press-and-hold, every keyboard path and other monitor layouts. The beta package also supports alternate window routes. Do not assume one architecture globally. |
| Schedule | 20 saves a daily rule and completes its first occurrence. 21 shows later planned dates. | Later activation deliberately excluded by user. No new reference test. Validate once-only local creation in Narro. |
| Settings | 10, 30, 42 and SS-C07–09, C17 show options, scrolling and selected state. Only the six Workspace tabs in beta are in scope. | No setting-by-setting mutation, alert sound verification, system theme change, notification delivery or persistence claim. |
| Reports | 10, 40, 42 and SS-C02, C12–15, C22 cover filters, empty and loaded states, Add Session, detail and dismissal. | Raw stored seconds, exports, invoice generation, failed retries and post-restart persistence. |
| Protocol | Visible sequencing and local structural evidence only. Board changes precede later aggregate updates. | Request bodies, server IDs, optimism, retry policy, deduplication and private backend are unknown. No packet-level verdict. Use stable local task IDs, atomic updates and deterministic recovery in Narro. |

F103–105 used isolated Edge CSS probes with the actual stylesheets and synthetic markup. A 19px parent produced 19px for the four text rules. Temporary test declarations produced 16px, 28px and 180ms respectively. These are illustrative values. Five other CSS-only candidates were resolved by inline values in FocusLiveTitle and ReportsOverviewView. No application changes were made.

## Public roadmap cross-check · advisory only

Reviewed on the Windows session date 2026-12-27. Dates below are target labels on the [official roadmap](https://www.blitzit.app/roadmap), not proof of release. The [changelog](https://www.blitzit.app/changelog) is a secondary first-party checkpoint. Conflicting labels and unobserved operations remain uncertain.

| Roadmap group | Evidence status | Disposition |
|---|---|---|
| Nov 2025 Matrix, week/month calendar | SHIPPED in sampled beta for Matrix and week view, high confidence from 40 and 21. Month interactions and calendar drag UNVERIFIABLE here. | D13 |
| Dec 2025 UI and Tags, Jun 2026 themes | SHIPPED at the surface level in beta 20/30/40. Tag creation, filtering and every theme variant UNVERIFIABLE. | D10, D12, D13 |
| May 2026 Focus customization | SHIPPED for observed automatic overtime and celebration options. Transparency and adjustable sizes UNVERIFIABLE. | D04, D06 |
| Dec 2025 music, Feb 2026 export, Nov 2025 subtask estimates | UNVERIFIABLE as complete workflows. A music icon or export button does not establish playback, invoices or subtask accounting. | Defer |
| Oct 2026 break library and widgets, Feb 2027 collaboration, Dec 2027 languages, Aug 2026 web | UNVERIFIABLE shipment from the frozen desktop scope. A language selector alone does not verify each localization. | Outside current scope |
| Mobile and external systems | Mobile app distribution is advertised in the changelog. The roadmap's live navigation lists Asana, Todoist and webhooks despite dated planning cards. API, Slack, Gmail and Zapier workflow status remains UNVERIFIABLE here. | Exclude account, subscription, AI, MCP, music services and external sync |

This assessment covers the cited roadmap and admitted Windows artifacts. It does not certify every external announcement, inaccessible service, rare interaction or environment. Future features require independent selection. No product change has been approved.
