# Optional Milestone 11 — Live Blitzit Reference Audit

**2026-12-27 · Windows design 24/24 approved.** [Decisions](m11-windows/README.md) · [F001–F105 dispositions and M10 comparison](m11-windows/RECONCILIATION.md) · [Earlier questions](m11-windows/CROSSWALK.md) · [unified M11 plan](m11-windows/IMPLEMENTATION.md). The agreed recordings are frozen. Explicit D decisions govern intentional departures from older fidelity targets, including D04 automatic overtime and D12 Narro colors. [Unknowns](m11-windows/EVIDENCE.md) remain unknown. Runtime validation is pending.

This protocol defines the optional post-M10 live Blitzit audit. **Its overriding product goal is to make Narro reproduce the real Blitzit as faithfully as evidence permits—visually, interactively and functionally across every in-scope interface, state and transition.** This includes exact user-visible content, layouts, original palette, animation and micro-animation, micro-interactions, modal/menu/message behavior, state changes and persistence, rather than mere screenshot similarity. Where Blitzit's internal source code is unavailable, reconstruct the complete observable behavior through sound Narro-local engineering with meaningful validation.

**Evidence acquisition is a means to that product goal, not a separate objective that displaces it.** Use the user-guided continuous recording, synchronized observable client/protocol/state capture, authentic client assets/theme evidence and proportionate static/dynamic investigation to resolve what the application actually does. Do not require knowledge of hidden server code to reproduce demonstrated behavior. Do not substitute invented Blitzit specifics for missing evidence; record bounded unknowns and defensible Narro-local choices.

## Fidelity scope filter and discovery of previously undocumented features

**Apply a product-scope filter before spending observation/analysis time.** This is a personal, local-only Windows reconstruction, **not** a replication of Blitzit's online business, identity or service platform.

- **EXCLUDED_SERVICE — skip deep capture, reverse engineering, functional parity and Narro implementation:** accounts, login/profile management, billing, subscription/upgrade/trial purchase flows, AI chat/Blitzy, MCP/AI agents, cloud sync as a service, third-party integrations/connectors (including external calendars/Notion), commercial onboarding, marketing, support/community/help and other cloud/account-only features. Do **not** click through these workflows, instrument their service-specific API calls or inspect private implementation simply for completeness. Incidental appearance of a menu label, badge or navigation item in an in-scope screenshot is sufficient; it is **not** a missing Narro feature. Do not collect secrets or enter paid/third-party flows.
- **IN_SCOPE — fully capture and analyze:** the local-use planning, lists, tasks, scheduling, recurrence, notes, subtasks, Focus/Timer, preferences needed locally, notifications, archives, history, reporting, visual system, interactions, persistence and related functionality. If an ostensibly excluded cloud feature reveals a **separable local-use action or shared UI pattern** that materially affects these surfaces, inspect only that separable, relevant behavior; never reproduce the excluded service infrastructure.
- **NEW_DISCOVERY — never silently discard an unfamiliar feature because old screenshots, Pass-3 or U01–U41 do not mention it.** During a brief, non-invasive scan of actual navigation and reachable in-scope menus, record an unfamiliar label/icon/location, observed purpose only if directly visible, entry path, version/build, theme, video timecode and a short safe overview of accessible states. Preserve it as **NEW_UNCATALOGUED** during collection, without a speculative product verdict. For an obviously locally relevant feature, capture its safely reachable interaction branches at full Pass-3+ depth within the campaign. For an ambiguous item, capture only sufficient harmless context to enable later classification; no account/service exploration or scope creep.

**Only after freeze, during analysis/reconciliation, classify every NEW_UNCATALOGUED item** as (a) existing covered in-scope behavior, (b) new *local-use candidate* worth a dedicated **future-addition backlog** entry, (c) excluded service, or (d) ambiguous/needs targeted evidence. Record a durable, deduplicated item with unique ID, source version, UI entry point, concise visual/functional description, evidence filename/timecodes, local relevance, dependencies, confidence and reason for disposition. **A future-addition candidate is not automatically an M11 implementation requirement or a blocker for current parity**: it requires the normal explicit scope/prioritization decision. Do not create a new bug/PR per discovery or equate such entries with U01–U41. If the newly found feature is already required for an existing in-scope user workflow, route it to current parity reconciliation instead of deferring a genuine gap.

### Published future-feature statements (research only; not a new parity requirement)

When M11 is explicitly activated, investigate whether Blitzit has **publicly announced functionality it has not yet shipped**. Include dated first-party roadmap/Frill posts, official Help Center “upcoming” entries, product blog/changelog/release notes, developer/founder announcements, official videos and other attributable public statements. Start from the existing historical roadmap inventory in `docs/SOURCE_AUDIT.md`; verify each claim against current dated evidence rather than assuming its old “Next”/“In Development” status is still true. Avoid speculative social rumors, scraping private/community accounts, or exploring excluded service integrations just to complete the inventory.

**Phase discipline:** Phase 1 defines public sources and a dated acquisition manifest; Phase 2 collects source snapshots/URLs and publication/version metadata as neutral evidence only; Phase 3 freezes their provenance together with the other corpus; Phases 4–5 verify, compare with live observed Blitzit/current public shipped documentation, deduplicate and classify each item as `ANNOUNCED_NOT_SHIPPED`, `SHIPPED`, `CHANGED_OR_WITHDRAWN`, or `UNVERIFIABLE`. Preserve exact original wording only as a brief attributed excerpt, with source links, date of announcement, latest verified status/date, dependencies, applicability to local-only Narro and confidence. Record plausible local-use announcements only as categorized **Blitzit-source evidence** for later reference; do not perform independent Narro ideation, feature recommendation, ranking or implementation during M11. Such separate Narro-owned work is strictly deferred until M12 has been explicitly activated and completed **and** the entire final product/Final Comprehensive Review and release-candidate acceptance have been completed, as gated in `TODO.md`. Exclude online/account-only functionality from later Narro recommendations unless a separable local-use interaction merits consideration. **No announcement authorizes immediate Narro implementation, expands M11's fidelity acceptance, or alters the hard opt-in gate.**

The M11 coverage ledger must distinguish **IN_SCOPE FULL**, **NEW_DISCOVERY REGISTERED**, **EXCLUDED_SERVICE SKIPPED** and **NOT OBSERVED/UNAVAILABLE**. The goal is exhaustive *relevant* interface fidelity plus preservation of useful surprises, not exhaustive inspection of every monetized feature. This filter is applied consistently to the operator's video guide and all technical/static/REA analysis.

The audit is deliberately phase-gated:

`PLAN -> CAPTURE EVERYTHING -> FREEZE CORPUS -> ANALYZE -> RECONCILE/PLAN -> IMPLEMENT -> REVALIDATE`

**Do not collapse these phases. In particular, do not discover a difference during capture and immediately analyze or fix Narro.**

**Binding future palette deliverable:** M11 must recover Blitzit's **actual original color values**, rather than choose visually similar alternatives, and use the provenance-verified palette as the primary source for Narro's general semantic color system and affected dark/light UI. This includes surfaces, text, borders, statuses, list presets, states and gradient/alpha specifications. Preserve verified source values, unavailable values, screenshot-derived approximations and justified Narro-specific exceptions as distinct categories. This is a **future opt-in M11 requirement**, not permission to start its audit or recolor Narro now.

## Mandatory deep reverse-engineering protocol (REA + alternative tools)

**Objective:** obtain the maximum reliable, reproducible understanding of the user's authorized Blitzit installation: appearance, behavior, client-side code paths, application state, local persistence, and observable client/server interactions. A superficial UI/video or network-only audit does not satisfy M11 when relevant deeper evidence is obtainable. Do not claim to have recovered unobservable backend source or algorithms.

**REA is the preferred first candidate, not a compulsory single point of failure.** At activation, assess [Reverse Engineer Anything (REA)](https://github.com/morluto/rea): actual released/installed version, Node/MCP/CLI readiness, compatible host, providers, supported target formats and limits. Verify that the tool genuinely works before relying on its output. REA can analyze Electron/JavaScript/ASAR structures, static .NET metadata/CIL, native binaries with a compatible Hopper/Ghidra/IDA provider, and saved browser/network evidence. Its Windows Ghidra support is experimental and limited; never assume general native Windows coverage. Use other appropriate tools when more informative: Windows process/module/file/registry/ETW monitors, debuggers/profilers, PE/.NET/ASAR inspectors, DevTools and available HAR/state/database views.

**Investigative method:**
1. Identify the exact client version, packaging/framework (Electron, .NET, native PE or otherwise), installed components, available source maps and artifact hashes. Use only copies/artifacts obtainable from the authorized installation.
2. Plan a feature-to-evidence matrix before capturing: each scripted action identifies relevant UI state, binary/module candidates, data/persistence changes, timing, network/state messages and restart/error paths.
3. In capture (Phase 2), collect all three synchronized streams: visible interaction; observable network/state protocol; hash-identified installed artifacts and factual runtime/process/file/registry/database/ETW/debug traces where available. Preserve the evidence without semantic code analysis or Narro changes.
4. Freeze all raw evidence, artifact hashes, tool versions, provider limitations, timestamps, scenario mappings and sanitized manifests (Phase 3). Analyze the frozen material only afterward.
5. During Phase 4, use REA and/or suitable alternatives for targeted static reconstruction (modules, imports, IPC, functions, references, serialization, persistence, call/data flow). Correlate it with dynamic execution traces, before/after/restart state and client network events. Test competing hypotheses where feasible.
6. Before marking a material function **UNKNOWN/UNOBSERVABLE**, document the actual static, dynamic, network and persisted-state approaches attempted and why they failed or were inapplicable; consider a compatible offline analysis host or alternate provider rather than stopping after one failed REA operation. Do not exhaustively disassemble unrelated code.
7. Each finding must have a traceability row: scenario ID, exact Blitzit artifact/build hash, visual and protocol/state observations, file/symbol/offset or REA evidence, runtime evidence, confidence (direct / strong inference / unknown), gaps and the corresponding Narro behavior.
8. Only after whole-corpus analysis and findings reconciliation may Narro be corrected. Implement the minimum evidence-backed change with tests and CI, preserving local-only architecture, reliability, accessibility and the approved Spectrum Core Create/Edit List picker, image upload and 218 offline icons unless the user explicitly changes that design.

**Scope boundary:** maximal investigative effort does not automatically authorize bypassing authentication, subscriptions, DRM, certificate pinning or access controls, extracting or replaying credentials, probing unrelated services, or using commercial tooling without a valid license. Use ordinary authorized instrumentation and lawful static/dynamic alternatives, documenting concrete unavailable channels rather than inventing results. Keep raw proprietary binaries and sensitive traces local, and put only sanitized summaries/manifests/hashes in the repository. Separate approval remains required for invasive OS changes, billing/account/security changes or other unrelated destructive actions. This policy does not activate M11 or resume paused native tests.

## Hard activation gate

**Do not start, prepare, count, schedule, or infer Milestone 11 unless the user gives an explicit instruction to activate M11 after the live Blitzit trial/reference environment is available.**

The following do **not** authorize M11:
- `continue`, `keep going`, `finish the project`, `continue to the end`, or equivalent general continuation language;
- completion of Milestone 10;
- completion of Final Comprehensive Review preparation;
- availability of the Blitzit installer, account, trial, subscription, recordings, screenshots or credentials;
- an agent deciding that more source evidence would be useful.

A valid activation must explicitly refer to Milestone 11 / the live Blitzit audit, for example: `Activate M11`, `Start Milestone 11`, or an unambiguously equivalent instruction.

If M11 is never explicitly activated, it is **skipped by design**, does not count as incomplete work, does not block release, and the normal path is:

`M1–M10 -> M12 if separately activated -> Final Comprehensive Review -> release closure`.

If M11 is explicitly activated, the path becomes:

`M1–M10 -> M11 capture campaign -> frozen corpus -> analysis/reconciliation -> Narro remediation/validation -> M12 if separately activated -> Final Comprehensive Review -> release closure`.

## Activation bookkeeping

When the user explicitly activates M11:
1. record the activation in `HANDOFF.md`, `STATUS.md` and a new immutable work log;
2. keep 10 mandatory milestones separate; only if an expanded count is requested, use 10 plus the number of independently activated optionals (11 for one, 12 for both);
3. record the exact validated post-M10 Narro source SHA that forms the initial M11 comparison baseline;
4. confirm the live Blitzit reference environment is available;
5. create the M11 capture plan before starting the first substantive live-source session.

While M11 remains dormant, none of its checklist items affect mandatory progress or block release. M12 remains independently opt-in. Its activation never activates M11; any expanded reporting count includes only actually activated optional stages.

# Phase 0 — Reference-environment provenance

Before the capture campaign, record enough provenance to distinguish current live Blitzit behavior from older tutorial/reference evidence:

- Blitzit version/build if observable;
- observation date/time;
- Windows version and relevant display/DPI/monitor environment;
- trial/subscription tier and visible/relevant feature limitations;
- theme, locale, timer/preferences and other settings that materially affect the inspected state;
- whether the live evidence is created by direct Codex interaction, a user-made recording, or another explicitly identified capture path;
- source installer/client package format, SHA-256 identities, module architecture and exact available artifact copies;
- REA and alternate-analysis tool versions, provider-readiness results, host/tool constraints and an available offline analysis machine if needed.

Do not silently treat newer live behavior as proof that older canonical evidence was wrong. Version-specific differences remain explicit evidence.

# Phase 1 — Plan the complete capture campaign

Build the capture agenda **before** substantive exploration begins.

Start from:
- current `TODO.md` and `HANDOFF.md`;
- `docs/AUDIT_IMPLEMENTATION_CROSSWALK.md`;
- canonical Pass-3 video/screenshot/static-calibration records;
- known `AMBIGUOUS`, `VALIDATION_OPEN`, source-parity and evidence-limit routes;
- the final M10 Narro state.

The plan should cover all material in-scope product surfaces and transitions, not only known gaps. **Include a short discovery scan of navigation/menus for previously unknown local-use features, and list excluded service areas as SKIPPED, not as pending full capture.** At minimum consider:
- fresh launch and normal navigation;
- list/lane/task create, edit, duplicate, move, reorder, complete, archive and delete;
- hover/focus/pressed/selected/disabled/pending states;
- menus, popovers, dialogs, tooltips and contextual controls;
- scheduling/recurrence/date/time interactions;
- Focus entry, queue, timer lifecycle, breaks, success/finish paths, Notes and subtasks;
- Floating Timer rest/hover/expanded/collapsed/move/resize/edge states;
- Preferences and conditional settings;
- Reports/Overview/Sessions/export flows;
- loading/empty/error/unavailable/recovery/transient states that can be reached through ordinary use;
- representative Windows/DPI/monitor behavior where useful for source observation;
- an explicit **palette coverage matrix** for dark/light/system themes and representative default, hover, focus, selected, pressed, disabled, error and success states, spanning neutral surfaces, text, dividers/borders, accent/CTA, list presets, status colors, gradients/stops and alpha overlays. Plan evidence retrieval from accessible original client resources (bundled CSS/styles, theme constants/variables, SVG/assets, runtime computed styles or equivalent), with state/selector/surface identifiers and exact client version. Screen pixels are a separate measurement channel, not proof of byte-exact original color tokens.

Prefer one comprehensive scripted journey plus explicitly listed branch scenarios over ad-hoc exploration.


## Default M11 capture arrangement — Codex technical telemetry + user continuous video

When the user elects to operate the reference UI, **Codex owns the preparation, technical capture, correlation and forensic analysis; the user owns one guided, continuous screen recording of the real Blitzit application**. This is the preferred evidence-acquisition arrangement when automated direct UI control is unavailable or less reliable. Do not substitute a narrated tutorial for the original screen recording or assume that a user video alone proves hidden application logic.

Before the user records, Codex must:
1. Derive a complete, ordered and explicit **user-action guide** from the current product-surface/state matrix, canonical Pass-3, palette requirements and known gaps. Provide actual actions, expected visible checkpoints, deliberate hover/hold/idle intervals, deliberate branch scenarios and a coverage checklist; do not leave interface discovery to the user. Include a recovery/continuation route for any blocked feature without pretending it was observed.
2. Verify which technical capture channels are truly available for the user's authorized installation and environment. Start a **read-only**, privacy-filtered technical logger first, with a unique session ID, local clock/timezone, UTC timestamp and monotonic-time source where available. Verify actual events reach persistent files; an unverified running command, unavailable privileged instrumentation or a disconnected Codex session is **not** a working logger. Preserve start/stop/health/gap metadata.
3. Give the user a clear **recording-ready signal only after verified logging**. Record a distinctive permitted UI synchronization action at the beginning (for example, open/close a particular dialog), and repeat recognizable synchronization anchors midway and at the end where feasible. Record their observed technical timestamps without inventing missing event matches.
4. Have the user capture the **entire unedited journey** with cursor, application window and relevant transient UI visible. Prefer a true 60-fps source recording where available for fine motion (record the actual FPS; 30 fps may miss fast micro-animations). Keep theme, scaling and display conditions known, and avoid exposing credentials/private content. Hold on transitions and hover states long enough to observe them; include idle intervals revealing delayed messages/reconciliation. The video may be technically segmented only with documented contiguous chronology, session mapping and integrity hashes.
5. Stop and verify the technical recording **after** the user's video ends, not when the first action appears. Preserve original media, capture metadata, raw trace hashes and sanitized indexes. If live collection stops or fails, label the exact uncovered interval; do not silently fill gaps.

The actual video and logger do **not** need to share a raw clock or millisecond-perfect event time. In Phase 4, Codex estimates video-to-log offset and any measurable drift from multiple uniquely identifiable anchors, pairs UI actions with their plausible client events/state changes, and records matching confidence. Distinguish action onset, client request time, server response, UI commit and rendered-animation completion. A network request is not automatically the direct cause of the closest video frame; preserve ambiguous, missing, delayed or repeated matches as such.

**The user should not need to annotate every click manually.** Codex creates the per-action timeline, timestamps, coverage disposition and evidence links after the corpus freeze. The user only follows the prepared guide and supplies recordings or unobtainable observations. Scenarios requiring controlled restart, theme changes, multi-monitor behavior or other incompatible setup can use clearly linked auxiliary sessions; a single video is preferred, not a reason to omit such cases.

**This section defines a future execution method only.** It does not start loggers, access the live reference, create a capture campaign or activate dormant M11.

## Three complementary evidence streams

Every planned interaction should, where technically practical, be recorded on a shared timeline through **all applicable** evidence streams. Document any unavailable stream explicitly.

### A. User-visible stream

Capture:
- continuous screen recording;
- screenshots/keyframes for stable states where useful;
- cursor/keyboard interaction context where observable;
- window bounds/display/DPI context where material;
- timestamps/session identifiers that can be correlated to the protocol/state stream.

### B. Observable protocol/state stream

Capture only what the normal client exposes or causes while using the user's own authorized Blitzit trial/account. The goal is to reconstruct the **observable contract**, not to claim access to Blitzit's private server implementation.

Where available without defeating product security controls, record:
- request endpoint/path pattern, method, timing and status;
- request/response payload **shape and semantics**, with secrets/private values redacted;
- WebSocket/SSE/realtime event types and ordering if observable;
- identifiers, revisions/version fields, ordering fields and timestamps exposed to the client;
- optimistic update vs acknowledgement/reconciliation behavior;
- retry/conflict/error responses reached through ordinary UI use;
- local storage/IndexedDB/cache/app-data changes that correspond to the interaction;
- process/file/database activity observable on the local machine when it materially clarifies state ownership;
- before/after state snapshots sufficient to infer transitions such as create/edit/move/reorder/timer/session/schedule/report behavior.

This is a Mimic-like **behavioral/protocol observation method**, not evidence of private server source code, internal database schema or unexposed algorithms.

### C. Local client artifacts and runtime execution

Record hash-identified read-only inventories of available installer/executables/DLLs, ASAR resources, source maps, .NET assemblies and other client files, plus factual process/module starts, normal filesystem/registry/cache/database changes, ETW/debugger/profiler observations and state snapshots where appropriate. Correlate timestamps with the same scripted UI actions and preserve before/after/restart results. Collection is factual only: REA static analysis, decompilation, code-path inference and parity conclusions belong exclusively to Phase 4 after the capture corpus is frozen.

**Color-source acquisition:** preserve read-only, hash-identified copies or factual exports of accessible color-bearing style/theme/client/asset resources (including raw CSS variable declarations or runtime computed-style values where available), paired with screenshots and theme/state/selector/monitor/DPI/color-profile metadata. Record timestamps, artifact identity and gaps. Do not interpret the palette, classify token equivalence or modify Narro during acquisition. If exact source values are not exposed, preserve screenshot samples as raw measurements for later qualified analysis.

## Security/privacy boundary for protocol capture

Do not:
- commit raw authentication tokens, cookies, session secrets, payment data, credentials, personal account data or private unrelated content;
- replay or exfiltrate bearer tokens/secrets outside the user's normal authorized client context;
- fuzz/enumerate undocumented endpoints beyond the actions produced by ordinary product use;
- bypass certificate pinning, authentication, access controls or other security protections merely to obtain more evidence.

If a protocol/state channel cannot be observed without bypassing such a protection, record **that channel** as **UNAVAILABLE / NOT OBSERVED** and pursue other appropriate lawful static, runtime and state-observation methods. Do not infer that the entire feature is unknowable from one blocked channel.

Sensitive raw network/state captures should remain local. Repository evidence should use sanitized derivatives, hashes, manifests and redacted structural summaries.

# Phase 2 — Continuous capture campaign: COLLECTION ONLY

This phase has an **analysis embargo**.

Run the planned product journey and branch scenarios while recording the visual and protocol/state streams together.

Rules:
- keep capture continuous for each scripted session; segment files only when technically necessary for reliability/size, while preserving one session ID, chronological ordering and reassembly/integrity metadata;
- do not stop simply because an interesting discrepancy appears;
- do not discard quiet/idle intervals when they may contain delayed state/network activity;
- use synchronized timestamps/bookmarks so visible actions can later be correlated with requests/events/state changes;
- preserve failed/odd states as raw evidence rather than immediately rerunning until they disappear;
- if a scenario must be repeated, record the repeat as a distinct attempt rather than overwriting the first one.

### Strict capture-phase prohibition

During Phase 2:
- **do not modify Narro source/config/tests because of anything observed**;
- **do not create parity verdicts or implementation dispositions**;
- **do not update the audit crosswalk with conclusions**;
- **do not perform deep frame/network analysis while the campaign is still running**;
- **do not branch into unscripted remediation work**.

Allowed during capture:
- factual timestamp bookmarks;
- neutral action labels such as `clicked Delete`, `timer paused`, `request sequence A–C occurred`;
- capture-health checks;
- operational notes needed to preserve reproducibility;
- stopping/redacting a capture if credentials, payment details, private data or another safety/privacy issue appears.

The goal is an intact evidence corpus, not an early verdict.

# Phase 3 — Corpus freeze and integrity inventory

After the planned capture campaign is complete, **stop acquisition before substantive analysis starts**.

Create a frozen M11 evidence inventory:
- session IDs and chronology;
- raw video/screenshot filenames;
- protocol/state capture filenames;
- installer/client artifact inventories, hashes and local evidence provenance;
- process/module/ETW/debug/file/registry/state snapshot filenames where available;
- REA/provider/tool versions, capabilities, unsupported channels and fallback results;
- start/end timestamps;
- SHA-256 or equivalent integrity hashes;
- environment/provenance metadata;
- capture gaps, tool failures and explicitly unobserved channels;
- sanitization/redaction status;
- mapping from planned scenarios to evidence files/time ranges;
- mapping from palette/theme/state capture scenarios to original color-bearing resources, computed-style snapshots, visual samples, relevant display/color-management context and unavailable exact-source channels;
- timestamped public Blitzit future-feature announcement/roadmap source manifest, snapshots or stable URLs, attributed publisher, collection date and missing/unavailable evidence.

Verify that recordings/logs are readable and that the intended coverage was actually captured.

If a required scenario is genuinely missing or corrupt, schedule a **capture-completion session** and then refreeze the corpus. Do not begin remediation because of a partial corpus.

The frozen capture corpus is immutable evidence. Corrections or annotations use new files/records; raw evidence is not overwritten.

# Phase 4 — Full-corpus analysis

Only after Phase 3 is complete may substantive analysis begin.

Analyze the corpus systematically rather than in discovery order. Apply the mandatory REA/alternative-tool static, dynamic, protocol and state evidence ladder above to material uncertain flows, produce the reverse-engineering traceability matrix, and distinguish recovered client behavior from inferred or inaccessible backend details.

## Mandatory exhaustive per-interface forensic matrix (Pass-3+)

M11 must **exceed the completed source-only Pass-3 inspection depth**: cover every discovered in-scope Blitzit interface and reachable state/transition, not just representative screenshots or the 41 previously uncertain items. Use Pass-3's frame-by-frame/dense motion scrutiny, arithmetic/identity tracing and version-aware source discrimination as the **minimum evidence standard**, not its historical asset counters as M11 completion credit.

Create and close one coverage ledger keyed by **surface -> component -> state -> transition -> scenario**. Include the complete actual UI inventory across main board/list/task views, editor flows, focus/panel/timer, settings, reports/sessions, window and OS integrations, search, keyboard interactions, alerts and conditional/rare states. Check all applicable, actually reachable combinations:

- **Structure and visual styling:** geometry, alignment, dimensions, layout/reflow, spacing, typography/font weight/line-height, icon sizes/strokes/placement, backgrounds, borders/radii, shadows/elevation, translucency, gradients, precise theme tokens, text/non-text contrast, visual hierarchy, light/dark/system themes and DPI/layout variants.
- **Complete interaction-state sets:** initial/rest, hover (including hover-exposed controls), mouse-down/pressed, keyboard focus and focus-visible, selected/active, expanded/collapsed, enabled/disabled, loading/pending, success, empty, validation/error, warning, destructive/confirmation, dismissal, cancel, outside-click, Escape, retry, interruption and restart/recovery where meaningful. Capture exact strings, labels, notifications, tooltips, toasts, banners and every modal/popover/menu's placement and dismissal behavior.
- **Animation and micro-animation:** reveal/hide, fade, scale, slide, translation, bounce, hover and focus transitions, shadows, gradients, icon morphs, drag lift/reorder/drop/settle, counter/progress changes, scroll and board-to-focus/window transitions. Record real media FPS, start/end frames/timecodes, observed duration, sequencing/overlap, opacity/transform/geometry checkpoints, interruption/cancellation and perceptible easing **only to the precision supported by actual frames**. Do not infer implementation easing curves or millisecond precision from low-FPS footage.
- **Micro-interactions and behavior:** click/press-and-hold, hover delays, keyboard shortcuts, tab/focus order, Enter/Escape, pointer targeting, drag/drop threshold/insertion/reflow, scroll/focus retention, conditional controls, input edits/validation, saved-versus-optimistic UI feedback, async waits, repeated actions, navigation away/back and window focus changes.
- **Semantic correctness:** exact task identity, order, date/time, recurrence, timer/sessions and counters/aggregates before/after actions; persistence/restart; error/retry/duplicate/timeout paths only when safe and legitimately testable, with observable protocol/local-state correlation where available.

Each inspected scenario must produce a traceable evidence row: interface/component/state, intended action, actual before/action/after, video start/end timecodes plus relevant frame references, technical log event(s) and time offset/confidence (or **NOT OBSERVED**), Blitzit version/theme/display context, source-derived styling/motion/behavior measurements, corresponding Narro state, confidence, mismatch classification and test/remediation disposition. **Document each uncovered/missing state explicitly; a recorded walkthrough is not evidence of exhaustive coverage merely because it is continuous.** The capture matrix must be coverage-audited before the frozen corpus is analyzed, and the per-interface ledger reconciled before any Narro code corrections.

## Visual/interaction analysis

For every relevant surface/state:
- compare layout, hierarchy, spacing, typography, icons, colors, borders, radii, shadows/elevation and density;
- inspect hover/focus/pressed/disabled/selected/pending/error/success behavior;
- measure meaningful motion/transition sequencing/timing where useful;
- inspect transient states and interaction ordering;
- compare against the canonical older Blitzit evidence and record version-dependent differences.

## Authentic palette extraction and color-system analysis

From the **frozen** authorized original client/style/theme/assets and rendered-state evidence, produce a version-identified **Blitzit palette inventory**. For each material color record its semantic role, UI surface/component/state, theme, exact source HEX/RGB(A)/HSL value where recovered, gradients with stops/positions/direction, alpha and compositing backgrounds, extraction method, artifact hash or selector/property reference, corroborating frame/time and evidence-confidence tier. Prefer verifiable packaged theme/CSS/asset values or actual computed runtime styles; where values are generated dynamically, trace the original client logic if accessible. Avoid claiming byte-exact source values solely from screenshot pixels, which may differ because of compression, antialiasing, opacity, DPI, ICC/color management or capture pipelines.

Keep **VERIFIED ORIGINAL VALUE**, **RENDERED PIXEL MEASUREMENT**, **INFERRED APPROXIMATION** and **UNAVAILABLE** clearly separate. Compare the source palette with Narro's current semantic tokens and usage (including color hierarchy, light/dark mapping, disabled/selected/focus states and signature gradients). Measure representative actual foreground/background contrast against applicable WCAG 2.2 AA criteria (normal text 4.5:1; large text and meaningful non-text UI 3:1 where applicable), reporting violations or justified deviations rather than silently 'correcting' or misrepresenting original Blitzit colors.

## Protocol/state analysis

Correlate each scripted action with observable state effects:
- create/edit/delete/move/reorder identity semantics;
- timer start/pause/resume/break/complete accounting;
- session/tracked-time writes and reconciliation;
- scheduling/recurrence representation and transitions;
- report/session aggregation behavior;
- optimistic vs authoritative acknowledgement patterns;
- retries/conflicts/error handling;
- local-vs-remote state ownership where the evidence supports a conclusion.

Do not infer hidden server internals that are not observable. Distinguish:
- **directly observed contract**;
- **strong inference from repeated evidence**;
- **unknown/unobservable implementation detail**.

## Analysis completeness gate

Do not begin Narro remediation merely because the first significant finding is understood.

Phase 4 completes only when the entire frozen capture corpus has been reviewed, all material uncertain flows have either undergone the applicable static/dynamic/protocol/state investigation or have documented limits, the reverse-engineering traceability matrix is complete and a single M11 findings register exists. For public future-feature claims, complete the separate dated announcement-status inventory as research evidence; this inventory is advisory, not a parity remediation queue.

# Phase 5 — Reconciliation and remediation plan

After full-corpus analysis:
1. reconcile every material live finding against canonical Pass-3/static-calibration evidence;
2. classify version conflicts and source ambiguity explicitly;
3. compare the finding against the final M10 Narro implementation;
4. update the audit crosswalk/findings register;
5. disposition each finding before implementation:
   - no Narro difference / no action;
   - source-version difference only;
   - intentional Narro reliability/accessibility/Windows/local-only deviation;
   - evidence insufficient / accepted ambiguity;
   - Narro correction required;
6. group required corrections into coherent, dependency-aware remediation batches;
7. define the validation required for each batch;
8. freeze a **source-to-Narro palette crosswalk** mapping every verified Blitzit semantic color/gradient/theme/state to Narro's existing or required centralized design tokens and affected UI consumers. The intended outcome is a Narro theme **grounded in the actual Blitzit palette**, not arbitrary similar shades. Flag unverified entries and differences required by accessibility/Windows/local-only constraints; preserve the explicitly approved Spectrum Core Create/Edit List picker, upload and 218-icon library appearance/behavior without interpreting this palette request as approval to restyle that locked component.

**No Narro implementation begins until this reconciliation/remediation plan is complete.**

A live-source observation does not automatically override:
- documented Narro reliability/data-integrity corrections;
- accessibility or Windows-platform requirements;
- intentional local-only/privacy boundaries;
- stronger version-matched canonical evidence;
- explicit evidence-limit dispositions.

# Phase 6 — Narro remediation

Only after Phase 5 is frozen may M11 change Narro.

## Reconstruct observable behavior, not hidden source code

**Black-box functional reconstruction is a first-class M11 outcome, even when the original application's implementation is inaccessible.** The Codex agent must synthesize the actual user-facing behavior established by the synchronized video, accessible client events, observable state and controlled repeat/restart trials into a complete, robust Narro-local implementation. Not knowing Blitzit's private functions, server database or framework does **not** justify leaving a demonstrated feature missing, inert, generic, superficially animated or behaviorally incorrect.

For each interaction reconstruct the observable contract: triggering input; exact visible before/pending/confirmation/success/cancel/error states; message wording; positioning; animation and timing; affected UI entities and reflow; permitted dismissal paths; navigation/focus effects; state mutation and persistence; relevant interdependencies; and safe failure/retry/re-entrancy semantics. Separate **directly demonstrated effects**, **strongly inferred behavior**, **unobserved branches** and **Narro-local engineering choices**. Video proves only what appears in its frames; use accessible logs, state snapshots, ordinary UI probes and restart tests to investigate persistent or hidden effects, never claim them from pixels alone.

**Deletion reference scenario:** capture opening the relevant delete control; whether/how a confirmation modal appears, its precise copy, position, style and entrance/exit animation; confirm versus cancel, Escape and outside-click; whether a toast/banner appears; element disappearance, sibling reflow, counters and selection/focus changes; and post-navigation/restart state where observable. Apply the same depth to every other destructive, reversible and non-destructive action. When some branch was not observed despite proportionate attempts, implement a deterministic and safe Narro-local path consistent with established evidence, label it as such, and test it; do not fabricate a Blitzit-specific modal, message, timing, backend guarantee or source-code match.

**Acceptance is functional + visual + state parity against evidence, not internal implementation parity.** Deliver working interaction paths with regression tests; never accept merely screenshot-similar UI with disabled controls or unproven persistence. Preserve Narro's existing data-integrity safeguards and explicitly approved design exceptions.


Implementation rules:
- use narrow evidence-backed corrections;
- batch compatible findings where validation can remain clear;
- do not rewrite architecture merely to mimic unobservable backend internals;
- preserve Narro's local-only architecture unless an explicit user product decision changes it;
- reproduce **observable semantics**, not Blitzit's cloud implementation for its own sake;
- add regression coverage for material behavior discovered during M11;
- keep source changes and evidence/tracking changes clearly attributable to the relevant M11 finding IDs;
- apply the frozen original-to-Narro palette mapping primarily through shared `src/theme.css` semantic tokens and coherent affected component state/gradient usage, not scattered hardcoded replacements. Retain user-configurable list colors and the locked approved Spectrum Core design; add dark/light and representative contrast/regression coverage. Where actual original values cannot be verified, keep evidence-limited fallbacks explicitly labeled rather than claiming exact source parity.

# Phase 7 — Revalidation and M11 closure

Re-run:
- affected automated tests/CI;
- affected Windows physical checks;
- direct live/canonical source comparisons where still meaningful;
- data-integrity/timer/session/reorder/scheduling/report regressions affected by remediation.

M11 is complete only when:
- the planned capture campaign is complete and frozen;
- the entire frozen corpus has been analyzed;
- the per-interface/component/state/transition coverage ledger accounts for all planned and discovered in-scope scenarios, with source evidence or an explicit unavailable/not-observed disposition rather than assumed coverage;
- any newly encountered feature is represented in the deduplicated discovery register with an explicit in-scope / future-local-candidate / excluded-service / ambiguous disposition; excluded service branches were not exhaustively audited;
- all material findings are reconciled;
- every selected Narro correction is implemented and validated;
- the corrected Narro surfaces and interactions have **source-to-Narro side-by-side visual/motion/behavior acceptance evidence** at relevant before/action/transient/after states, with measured differences where the source permits and explicitly documented exceptions. Validate real outcomes and persistence where applicable, not merely visual resemblance;
- affected prior parity/physical gates are re-run where necessary;
- a final M11 report records:
  - live Blitzit provenance/version;
  - capture inventory and integrity;
  - visual findings;
  - **Blitzit authentic palette inventory with per-value provenance/confidence, theme/state, exact-vs-estimated status, measured contrast, source-to-Narro token crosswalk, validated Narro palette changes and exceptions**;
  - observable protocol/state findings;
  - installed artifact/static/REA/runtime evidence, tool versions, confidence and provider limits;
  - unknown/unobservable backend limits;
  - version-specific differences;
  - accepted Narro deviations;
  - remediation summary;
  - dated first-party future-feature announcement/status inventory with links, confidence and post-parity dispositions (separate from observed shipped behavior and required Narro fixes);
  - exact resulting Narro SHA.

Only then may the required Final Comprehensive Review use the post-M11 Narro candidate as its baseline.

## Stable Windows release follow-up

The comparison targets the current public [Blitzit 2.6.69 release](https://github.com/blitzit-hq/desktop-releases/releases/tag/v2.6.69) and the captured 3.0.54 Beta. A signed 2.6.69 Windows installer has been verified and installed alongside the beta. Record the actual tested executable version, entitlement and environment when the separate 2.x capture begins. Run a short representative task flow using ordinary Windows appearance settings. Reuse applicable 2.x evidence and focus fresh work on changed paths, unresolved interactions and representative visual transitions. Preserve version-specific results so the product decision can account for the differences between the two releases.

## Windows capture checkpoint for December 24–25, 2026

Three recordings and their timestamps, notes, executable metadata and integrity receipts are stored in the unpublished draft `physical-evidence-20261225-m11-blitzit`. The archive contains 9,241,710 bytes. Its verified SHA-256 is `64ba6354fc40d71e99a8df196bd43cecb6b63c1079853e5e234c6b8853552658`. Keep this draft unpublished.

| Version | Observed coverage and remaining work |
|---|---|
| 3.0.54 Beta | Board, settings, Reports, Calendar and Matrix, plus live Tower and Floating Timer entry and expansion. One task kept its note and paused time across Dashboard return and a title change. Captured resume, elapsed time on Dashboard, timer expiry and automatic overtime, completion, a short break, the Reports entries, and explicit Next task with the success screen enabled and a populated queue. Board and Floating Timer drag remain inconclusive. The footage is available for detailed motion review. |
| 2.6.69 | Home, archive, Quick Add, list creation and edit dialogs, Reports selectors, Preferences and panel-related settings. The installed version reported an expired trial and opened an upgrade prompt when entering a list board. Live Panel and Timer behavior and their transitions remain pending for an entitled session. |

REA 7.2.0 and Electron ASAR tooling were verified on a synthetic Electron package. The recordings used OBS, Windows Computer Use and process/window observations. Later targeted local REA and Electron ASAR inspection covered the 2.6.69 timer worker and the 3.0.54 Beta main/preload window routing. The 2.x worker pauses at zero and accepts an explicit Extend request. The 3.x Windows recording shows continued overtime in the tested case. Window IPC and native geometry explain how the recorded surfaces can change without changing the active task. Static results do not replace an entitled 2.x live run. Raw analysis output and proprietary code stay local.

## Panel and Timer evidence index

The [unpublished M11 draft](https://github.com/MariosGiannakaras/Narro/releases/tag/untagged-40c94dfc51801f961843) holds verified new recordings of both releases. The active-trial 2.6.69 follow-ups cover entry to Board, the maximized Home and four-column Board at 2560×1080, and a successful Today-to-This Week drag. See `v2-20261225-040711-248492-capture.zip` and `v2-20261225-041202-834063-maximized.zip`. The latter receipt flags an out-of-area window extent. Blitz Now resized the window to Panel geometry without visible controls in the repeated local recordings.

| Reference | Coverage |
|---|---|
| [2.6.69 full Panel](../reference/original-blitzit/screenshots/current-v2.6.69-focus-panel-full.png), [Panel with Notes](../reference/original-blitzit/screenshots/current-v2.6.69-focus-panel-notes-expanded.png) | Preserved exact-version visual reference. |
| [2.6.69 collapsed Timer](../reference/original-blitzit/screenshots/current-v2.6.69-floating-timer-collapsed.png), [expanded Timer with subtasks](../reference/original-blitzit/screenshots/current-v2.6.69-floating-timer-expanded-subtasks.png) | Preserved exact-version visual reference. |
| [Blitz Mode footage](../reference/original-blitzit/videos/inbox/Blitzit%20Tutorial%20Blitz%20Mode.mp4), [Timer Modes footage](../reference/original-blitzit/videos/inbox/Blitzit%20Tutorial%20Timer%20Modes.mp4) | Historical 2.x motion and operation reference. |
| 3.0.54 Beta main and follow-up recordings in the draft | Direct Windows capture of Panel and Floating Timer interaction. |

The later active-trial capture `v2-panel-visible-041920.zip` contains live 2.6.69 Board, Panel and compact Floating Timer. It records the collapse and continuing countdown. Both clips passed decoding and the draft asset SHA-256 was verified. The window-only capture used the current Windows animation setting, which was disabled, and establishes the appearance and visible state changes for that configuration. Post-collapse hover, drag, return to Panel and the complete 2.x timer lifecycle remain unconfirmed in this capture. Live beta Board and Timer drag also remain inconclusive.

The December 26 follow-up `v2-user-final-192319.zip` in the same draft records the live 2.6.69 Main-to-full-Panel transition around 1:52, with Windows animations on and the captured window at 100% scaling. The window-only capture decoded at 60 fps, and the draft asset SHA-256 matches the local archive.

The same draft now contains `m11-blitzit-2.6.69-floating-timer-20261226.zip`. The first recording shows the full Panel collapsing around 1:47 and expanding around 2:18. In the second, the user drags the compact Timer from (8, 8) to (652, 30) between 18.79 s and 20.68 s, then the full Panel returns around 41.71 s. The same task and running timer are visible before and after the drag. The window-only video follows the Timer, and the native timeline records its desktop position. Both originals decoded at 60 fps and were captured at 100% scaling. Windows animations were disabled for the first recording and enabled for the second. The archive contains both MKVs, their timelines and the technical receipts. Verified draft asset SHA-256 `24c16b07fb363af8272aa2b2f4b783bdbe912161d57d1042436726aaab48c6de`.

## December 27 Workspace and timer follow-up

- `m11-blitzit-3.0.54-workspace-settings-20261227.zip` inventories the six Beta Workspace tabs. Preferences includes the general, display and panel, expanded view, timer, completion, and alert options. Notifications, Appearance, Tags, Shortcuts and Archive show the options and current empty states where applicable. This is a settings walkthrough without individual option tests. Verified SHA-256 `6f6ca025d6fad42c13ed02a0cbb3e7ac8bdc3cc8a2919009f4eb33706abd60c4`.
- `m11-blitzit-2.6.69-preferences-timer-cycle-20261227.zip` adds the lower Preferences sections and a live one-minute Timer lifecycle. Time’s Up was visibly followed by explicit resume into overtime. Done showed the success screen, Next Task started the next task, and Reports > Sessions showed the tested `M11 Cycle` entry. Both Break actions returned to the ordinary task list without a visible separate countdown in this configuration. Verified SHA-256 `57bb685b32b1177ba0500a070e84f82842b55312c4f7ad66e881d63dff90f7ff`.
- `m11-blitzit-3.0.54-drag-and-repeat-20261227.zip` records the successful mouse drag of `M11 Drag Proof` from This Week to Today and the visible Floating Timer frame moving from (759, 307) to (352, 160). It also records the saved daily `M11 Repeat Proof` rule, completion of its first due task, and the Planned instances shown in the following week in Calendar. Actual activation of a later occurrence remains unobserved. Verified SHA-256 `15121c39748f7b7dbbd4b412090675bcb42bd69af3e5c74a467c640634bfde42`.

All four originals in the three follow-up archives were captured at 100% scaling with Windows animations on and decoded at 60 fps.

## Frozen Windows capture inventory

The agreed Windows recording scope closed on December 27, 2026. All ten archives in the unpublished M11 draft match their local byte counts and SHA-256 digests and pass ZIP integrity checks. Each contains original video, native timeline and capture metadata. Use the version-specific notes above for exact coverage and observed limits.

The Beta recording shows a saved daily recurrence, the first due task being completed, and later instances listed as Planned. The user scoped the following due-date activation check to Narro implementation validation. The stable Break actions showed a return to the ordinary task list under the recorded settings. A separate break countdown was not observed.

| Draft asset | Bytes | SHA-256 |
|---|---:|---|
| `narro-m11-blitzit-windows-20261225.zip` | 9241710 | `64ba6354fc40d71e99a8df196bd43cecb6b63c1079853e5e234c6b8853552658` |
| `v2-20261225-040711-248492-capture.zip` | 722080 | `d3949c58f2ec340be2103b8f716304552ef3935bca593ae5634a4f318c51ccf5` |
| `v2-20261225-041202-834063-maximized.zip` | 667319 | `6a2f4c1c26c458ed069927d2ec55fcc033e36e1bad31a52a648f02ed0cbfb324` |
| `v2-panel-cpu-114922.zip` | 467912 | `9401a31850349300e5459483340e611debb47ddac492e8530a0afb5e4cc6ccc4` |
| `v2-panel-visible-041920.zip` | 2306913 | `e5b0d7e012642581415601e2a08dbc2eb62a45cc2c6cffa0ad1581453b5e0108` |
| `v2-user-final-192319.zip` | 3064874 | `7d31a545ba40e192a94afa758dbce15c90ba831082e707d801d200455a6d953a` |
| `m11-blitzit-2.6.69-floating-timer-20261226.zip` | 540189 | `24c16b07fb363af8272aa2b2f4b783bdbe912161d57d1042436726aaab48c6de` |
| `m11-blitzit-2.6.69-preferences-timer-cycle-20261227.zip` | 3901459 | `57bb685b32b1177ba0500a070e84f82842b55312c4f7ad66e881d63dff90f7ff` |
| `m11-blitzit-3.0.54-workspace-settings-20261227.zip` | 3231907 | `6f6ca025d6fad42c13ed02a0cbb3e7ac8bdc3cc8a2919009f4eb33706abd60c4` |
| `m11-blitzit-3.0.54-drag-and-repeat-20261227.zip` | 3073313 | `15121c39748f7b7dbbd4b412090675bcb42bd69af3e5c74a467c640634bfde42` |

# External-action boundary

M11 authorization is authorization to perform this audit workflow. It is not blanket authorization to:
- purchase, renew, upgrade or cancel a subscription;
- change billing/account/security settings;
- send external communications;
- perform destructive account actions unrelated to the scripted audit.

Such actions still require the approval normally required by repository/tool policy.

This tracking reconciliation records the already-started M11 work and the user's 2026-12-25 direction to await Codex's return; it does not initiate another campaign, grant additional execution permissions, modify the mandatory 10-milestone denominator, reactivate PA-01–09, transfer ownership or change approved Spectrum Core visuals or behavior.
