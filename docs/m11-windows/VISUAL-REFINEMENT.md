# M11 · Beta-oriented visual refinement (2026-12-30)

**User direction (2026-12-30, after phase 4):** the current Narro style looks dated, especially Board. Use Blitzit appearance more strongly; make a plan, begin implementation, and analyze animations, micro-animations and micro-interactions. This supersedes D08/D12's conservative visual direction only. Functional behavior, local-only architecture, user list colors/icons, accessibility, semantic status colors, Motion v4 and the accepted native shadow exception remain binding. Do not copy proprietary assets, branding, fonts or code. Use the already admitted 3.0.54 beta visual evidence, not a fictional live capture. 

## Reference and diagnosis

- [Beta walkthrough](BETA-151439.md) 00:01, 01:05–01:25, 03:09–03:28: gray lane / white card separation, restrained outlines, rounded card, compact count/estimate, inline editor, small local actions, segmented planning view. Recorded wide Board ~354px lanes, ~16px gaps, ~329px cards, ~77px Today / ~41px Done. These are approximate observations, not pixel-exact requirements.
- [Findings](FINDINGS.md) F046–058, F061–062, F085–093 and [evidence](EVIDENCE.md) distinguish observed frames, CSS declarations and unknown timing. Current Narro exact-source screenshots show prominent vertical accents, boxed controls, multiple horizontal rules, stacked header metadata and insufficient title width at narrow lanes. Dark surfaces are too similar in luminance. Current fixture is a 960px shell, not a matched maximized beta comparison.
- Maintain dark/light/system parity. Favor calmer neutral surfaces, subtle elevation, deliberate primary/secondary type hierarchy and meaningful accents; avoid gradients on every control, overly bright borders, fake glass, constant motion. Preserve Narro brand assets. Choose type family only after comparing real Greek/Latin glyph metrics; do not assume installed Inter or redistribute fonts.

## Execution and acceptance

| Checkpoint | Scope | Source status | Required evidence |
|---|---|---|---|
| R1 | Board toolbar, surface roles, lane/card hierarchy, stable narrow action rail, initial press/inline feedback | IMPLEMENTED · REVALIDATION PENDING | Narrow and wide dark/light screenshots; actual geometry and state contract; no click/draft/drag regressions |
| R2 | Board full polish: lane density, long titles, Done compactness, list badges, inline editors, filters, add/empty/loading/error, wide/narrow composition | IN PROGRESS | Real production handlers and comparative captures, complete state coverage |
| R3 | Shared shell, sidebar/navigation, Home and common neutral design/typography | IN PROGRESS | Same theme and density on main workspace, no broken navigation or icons |
| R4 | Calendar, Matrix, Habits, Reports, Settings, shared popovers/editors and Focus/Timer appearance review | IN PROGRESS | Design consistency with existing semantics; preserve accepted Focus geometry/Motion v4 |
| R5 | Finish prioritized micro-interactions below; remove conflicting/redundant movement | IN PROGRESS | Actual handler/geometry tests, normal/reduced-motion, repeated/rapid inputs |
| R6 | Consolidated affected-surface QA, independent pre-physical, exact renewed Windows candidate, screenshots | PENDING | CI PASS; compare actual rendered states against references; new artifact identity/hashes |

R1 implemented; R2–R5 in parallel partial source implementation, R6 pending; 1/6 source checkpoints complete, 0/6 accepted. Original functional implementation 23/23, 99/99 remains recorded; no new functional substep credited. Phase 1/5 reopened for affected visual scope; revalidate affected D07–D12, D14–D24 only as changed. D13 exit remains PENDING; W4 0/22. Previous artifact 18259091028 is verified **historical** source b1aee01, not the candidate for the revised UI. No physical testing on that artifact. Reuse unchanged evidence; after R1–R5 close, run phase 2/3 and build once, then W4.

## Motion and interaction review (initial source/evidence analysis)

Current primitives in src/motion.css already have press 80ms, hover/focus 120ms, popover 150ms, inline 180ms, reorder 180ms, completion 220ms and chart filter 300ms. Reduced-motion tokens collapse to 1ms/zero displacement; existing Board drop settle, drag preview, pointer ownership and Focus Motion v4 are deliberate distinct mechanisms. Do not add a competing animation to the outer drag/FLIP owner. Beta observed hover 20 ~286.9–287.1s, Tower↔Pill 41 ~56.1–56.45s, Notes growth 40 ~241.45–241.65s, drop settle 20 ~216.46–219.60s; these are composite observations, not isolated CSS timings.

| Interaction | Treatment | Priority / guard |
|---|---|---|
| Board hover, focus and press | 120ms neutral color/opacity; 80ms press on icon only, no hitbox movement. Reserve action rail at rest. | R1 source implemented; keyboard and hover equivalence, no title reflow |
| Add task, inline editor, tag/schedule/subtask disclosure | Finite 150–180ms local opacity/reveal; first input focus immediate, no artificial wait. Size change only where content genuinely expands; no animated height on scroll/drag owner. | R1 add fade implemented; others inspect R2/R5; interrupted/repeated/cancel and draft safety |
| Checkbox/completion and progress | Immediate authoritative state, short check/color confirmation and progress interpolation; no false success before IPC commits. No repeated animation on refresh. | R2/R5; 180–220ms once per committed action; green and label |
| Board drag/reorder | Existing source preview and owner, insertion target, cancel restoration, finite 180ms settle. Refine shadow/marker only after real capture. | Keep; verify same ID, no stale callbacks or pointer interception |
| Planning view / sidebar / folder / tabs | Active pill/highlight and short content reveal only if no extra render/remount or focus loss; avoid animating layout of whole window. | R3/R4/R5; narrow view, keyboard, rapid navigation |
| Matrix / Calendar | Existing owned movement, Quick Prioritize and canceled drag protections; review target/selection feedback, not decorative bounce. | Keep ownership; only add motion to internal visuals, no new delayed data commits |
| Habits / Reports | Update one result with subtle check/progress and preserve filters; charts interpolate only meaningful changes, not timer ticks or first-load replay. | R4/R5; accessibility, no fabricated progress |
| Popovers / menus / dialogs | Anchored, finite 150ms opacity/short displacement where present, Escape closes immediately, no focus stealing. | R4/R5; stable anchor, outside click, nested layers |
| Focus Panel / Timer / Notes | Preserve approved native Motion v4, exact geometry and renderer/native handshake. Review only visible style and action feedback; do not reopen native motion without evidence. | R4/R5; W4 real-time capture, no timing change without actual issue |
| Errors, loading, disabled, Undo | Visible text/icon state immediately, reserved space or bounded nonblocking indicator. No indefinite shimmer/pulse, no delay to access/undo. | Across checkpoints; failure and retry cases |

Acceptance: actual rendered before/after screenshots in comparable light/dark, wide/narrow states; ordinary 100% Windows and app zoom, system animations enabled in W4. Contrast and focus visible, labels and hit areas readable; no state/interaction loss. Reduced-motion source/runtime fixtures are QA, not additional physical campaigns. Never change thresholds just to pass; retain old evidence as historical, inspect meaningful visual regressions, use actual screenshots rather than mockups. Do not force identical pixels, change native backend, introduce external dependency or broaden M12.

### R1 implementation note

Changed existing ListBoard header DOM order (list and filters before planning switch) and scoped CSS roles; redundant instructions remain accessible. Quiet lanes and consistent edges, colored list badge instead of 3px stripe, filled completed mark, restrained progress gradient and compact header. Medium/narrow action rail stays reserved, icon-only press and reduced-motion-safe inline-create fade. No data, timer, IPC, focus/draft, drag geometry owner or persistence changes. Added actual rendered Board style assertions and source regression contract. Consolidated automated checks and screenshot comparison are pending.


### R2 checkpoint A — narrow containment and Board polish

[35e808b](https://github.com/MariosGiannakaras/Narro/commit/35e808b9fc96dee20f33db362a43a2422ea329dd) [52803777076](https://github.com/MariosGiannakaras/Narro/actions/runs/52803777076): fast-source PASS, native compile/Clippy/tests, observer and performance PASS; visual commands 26/27 PASS. The actual board-metrics light fixture failed on the 147px aggregate card with “text/input overflows metric”. R1 introduced a padded fit-content badge on a shared TaskCard mounted outside the ListBoard box-sizing scope; constrain the badge border box and metadata columns and apply consistent sizing to the standalone card subtree. Added an actual computed badge/metadata containment assertion and more precise failure diagnostics; original 11 metric cases and no-reflow assertions unchanged. R2 continues with scoped compact Done rows, sentence-case add/cancel, matching filter/routines buttons, quieter create fields/solid primary action, muted scheduled state and forced-color outlines. No native or handler change. New actual visual validation NOT RUN; do not mark R1/R2 accepted or close R2 until wide/narrow production state comparison and remaining density/editor review. R2 partial, 1/6 source checkpoints complete, 0/6 accepted.


### Parallel checkpoint B — R2/R3/R4/R5

User directs parallel execution. Independent source slices on guarded develop; no claim of separate agents. R3: shared main-workspace card/lane/hover/edge/shadow roles in theme.css (Board aliases preserve R1); raised sidebar, softer active navigation, quiet Home cards, solid Open and neutral Create List perimeter. Native caption/drag geometry, navigation order, handlers, list assets and existing geometry assertions preserved. R4: Calendar and Matrix neutral surfaces with colored semantic markers, preserve prediction/actual and staged/drop distinctions. R5: token-based local Calendar control feedback, Matrix shadow/border rather than competing transform transition, Home folder and press feedback; preserve 165/190ms Matrix card handoffs and native Focus Motion v4. No global Focus palette or shared native geometry change. R2: [52808516921](https://github.com/MariosGiannakaras/Narro/actions/runs/52808516921) fast-source 120/122: action-icon test pinned pre-change selector string, create test pinned old uppercase copy; update exact cosmetic contracts while preserving actual 16px bordered box/14px icon, submit guards, copy/order and real geometry assertions. Actual source/visual validation pending; wide Board capture and comparison still to implement. No checkpoint credited complete beyond R1 until remaining surfaces and comparative evidence reviewed.


### R2 parallel checkpoint C — wide Board capture

R2 additional source checkpoint: actual production-component wide Board fixture at 1920×1080 with a 1800×960 shell. Existing narrow captures, strict fold/geometry assertions and default 1280×720 unchanged. Added all-four-column order, width, equal-height, card containment, no horizontal overflow and light/dark geometry parity assertions. New fixture must pass CI before acceptance; no actual screenshot claimed.

### Parallel checkpoint D — exact wide viewport, Habits and Settings

CI 52810724133 on 316194f7: fast-source 121/122; visual 25/27. Failed: stale expanded Done source assertion, stale uppercase Add task capture assertion, wide CSS viewport mismatch. Also found wide fixture mounted aggregate while validator expected individual. Corrected exact contracts, route wide capture through existing CDP device-metrics/ready-state harness at 1920×1080; preserve strict geometry and narrow coverage. R4/R5: Habit card/controls and authoritative completed feedback, Settings workspace nav neutral roles and token-based local feedback; no new native/state mutation or Focus geometry. Source definitions only, new CI pending.

The previous wide PNG dimensions passed before the DOM viewport assertion failed; an outer Edge window size is not sufficient evidence for the CSS viewport. CDP now requires both actual viewport and contract identity before capture, with the existing screenshot dimension/column/containment checks unchanged. The individual Work target matches the validator and permits real pending-lane creation labels at both widths. Habit success is derived from committed period progress; busy alone is not success. Settings changes are scoped to workspace navigation. No new functional substep credited. R1 source complete; R2–R5 partial, R6 pending; 0/6 accepted, W4 0/22.
