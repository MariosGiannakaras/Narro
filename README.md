<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/narro-logo-stacked-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/branding/narro-logo-stacked-light.svg">
    <img src="assets/branding/narro-logo-stacked-light.svg" alt="Narro logo" width="160">
  </picture>
</p>

**2026-12-25 — M11 IN PROGRESS / PAUSED (Codex usage limit).** The user confirmed Codex has paused some recordings and is expected to resume the existing M11 capture campaign when its usage allowance returns. This records the existing work and user direction, not a new campaign or transfer of ownership. M10 remains COMPLETE (18/18; M5–M9 scoped 49/49; accepted Narro application `f39e3aa9dccae2a7701c9354dfb67d8b92e2516c`); mandatory milestones 10/10, M11 separately incomplete, M12 DORMANT / NOT RUN. No public release. The capture corpus is partial and NOT FROZEN; no M11 parity acceptance, remediation or new Narro build. Resume from [current HANDOFF](HANDOFF.md) and [M11 evidence index](docs/BLITZIT_LIVE_REFERENCE_AUDIT.md#panel-and-timer-evidence-index). All earlier phase/owner/count/next-action statements below are historical.

### Historical M10 closure and prior checkpoints

**2026-12-24 — M10 COMPLETE · 18/18.** [Final acceptance and evidence](docs/M10_FINAL_ACCEPTANCE.md). Windows candidate f39e3aa9 accepted, including PR535 Sessions keyboard fixes. M5–M9 scoped checks 49/49. No public release. M11 and M12 remain inactive pending explicit opt-in. Earlier progress counts and holds below are historical.

# Narro

**2026-12-21 — M10 in progress, release on hold.** [Windows evidence and remaining work](docs/M10_ACCEPTANCE_INVENTORY.md). PR531–533 integrated through `24c09069`. Eight of 18 M10 rows closed, including ordinary 100% rendering. Packaged WebView policy tightened. Task summaries aligned with Focus and Reports entry stabilized. MSI and NSIS contents checked. Installed lifecycle, sign-in, physical HDMI and final review remain open. No release published.

Narro is a personal, local-only **Windows desktop productivity application** inspired by the core Blitzit planning -> focus workflow, rebuilt without accounts, cloud services, subscriptions, telemetry or multi-user infrastructure.

The project prioritizes:

- fast planning-to-focus workflow;
- a compact Focus Panel and lightweight always-on-top Floating Timer;
- reliable local timer/session tracking;
- stable task identity/order/scheduling behavior;
- Windows-native lifecycle, monitor, shortcut, tray and notification behavior;
- recognizable source-product hierarchy and interaction character without reproducing known bugs.

## AI / coding-agent continuation

**If you are an AI taking over this repository with no previous chat context, start here:**

[`AI_START_HERE.md`](AI_START_HERE.md)

The repository is intentionally **self-handing-off**. ChatGPT, Codex, Antigravity/Gemini, Claude-like coding agents, Copilot or another capable AI should be able to continue from the latest repository state without the user copying a custom prompt, previous-chat summary or agent-specific rules.

Canonical continuation files:

- `AI_START_HERE.md` — universal zero-context bootstrap;
- `AGENTS.md` — durable product/engineering/correctness rules;
- `AGENT_WORKFLOW.md` — multi-agent evidence/commit/handoff protocol;
- `HANDOFF.md` — exact current continuation point;
- `TODO.md` — ordered work; `[x]` means implemented **and validated**;
- `STATUS.md` — concise project-level truth and architecture/capability state;
- `work-log/*.md` — preferred immutable per-slice implementation/validation logs for new work;
- [`docs/TRACKER_STATUS_INDEX.md`](docs/TRACKER_STATUS_INDEX.md) — active vs frozen tracker ownership, exact immutable history snapshots;
- [`docs/PHYSICAL_ACCEPTANCE_NEW_RECORDING_BASELINE_2026-11-06.md`](docs/PHYSICAL_ACCEPTANCE_NEW_RECORDING_BASELINE_2026-11-06.md) — current fresh-session admission, candidates and execution matrix;
- [M1-M12 closure route](docs/M1_M12_CLOSURE_MAP.md) — remaining acceptance, integration and independently gated stages.

Agent-specific files such as `GEMINI.md`, `CLAUDE.md` and `.github/copilot-instructions.md` are thin pointers to the same canonical state. Retired kickoff prompts are not part of present onboarding.

## Historical phase — source corrections, 2026-11-08 (superseded by current HANDOFF)

Historical Narro recording cleanup is complete. The [unfinished-source review](docs/OPEN_M5_M9_DEEP_REVIEW_2026-11-08.md) found D01 Preferences reply ordering, D02 image-selection/Save races and D03 missing default watchdog contention recovery. These affected open criteria need source correction; D04/D05 retain their separate Reports/test limits. [Workflow and repository audit](docs/WORKFLOW_REPOSITORY_AUDIT_2026-11-08.md) reconciles the current instructions without changing application code or acceptance. At that historical checkpoint HANDOFF selected that source batch; unaffected dependency-ready physical cases remain authorized. A physical chat follows [HANDOFF](HANDOFF.md) and the [fresh-capture protocol](docs/PHYSICAL_ACCEPTANCE_NEW_RECORDING_BASELINE_2026-11-06.md), with a verified default PR437 candidate and independent A389/B419 controls. Artifacts are verified; new native acquisition/analysis remains NOT RUN. A newer main/workflow build does not replace an unmerged feature candidate merely by date.

Normal Windows profile and Narro-only disposable test data are already authorized. Old execution packets, pauses, isolated-profile requirements, branch/build IDs and raw Narro films are historical; only original Blitzit is the comparison source for fresh captures. Strict per-PR native holds remain. M10 requires its later user review/approval; M11/M12 are independent opt-ins. See current tracking for actual prerequisites and source/CI/native distinctions.

## Product scope

Initial Narro scope includes:

- local lists and tasks;
- Backlog / This Week / Today / Done planning;
- EST and actual Time Taken;
- scheduling, recurrence and local reminders;
- subtasks and rich task notes;
- focus sessions;
- Focus Panel;
- movable always-on-top Floating Timer;
- EST countdown, Pomodoro and count-up modes;
- Windows shortcuts/global hotkeys;
- local archive/search/preferences;
- light/dark/system theme;
- local productivity/session reports and local exports where specified.

Explicitly excluded unless the project owner changes scope:

- accounts/login/auth;
- subscriptions/billing/licensing/trials;
- cloud backend or cloud sync;
- collaboration/multi-user;
- remote integrations/webhooks/MCP;
- AI/Blitzy;
- telemetry sent off-device;
- remote calendar sync;
- remote voice transcription;
- macOS/Linux/mobile/web targets.

## Current technical direction

Starting architecture:

- **Tauri 2** desktop shell;
- **React + TypeScript** frontend;
- **Rust** authoritative runtime/domain/native coordination;
- **SQLite** durable local persistence with migrations;
- **WebView2** Windows renderer runtime;
- exactly two normal runtime webview windows in the current corrective architecture:
  - `main`;
  - one persistent fixed-host `focusSurface`, whose React root dynamically presents Focus Panel, compact Timer, or expanded Timer.

Normal Panel/Timer switching is component/presentation toggling inside `focusSurface` plus native visible-region/position coordination; it is not implemented by opening/closing, hiding/showing, resizing, or alternating multiple Focus WebViews. This architecture is currently selected from the recorded Windows evidence. Reopen it only if exact-build validation proves the single-host design technically insufficient.

## Fidelity and reliability target

Narro should be recognizably related to the supplied current Blitzit desktop experience, not a generic task manager. Original screenshots and research are evidence for hierarchy, density and workflow, not assets or infallible implementation instructions.

Narro intentionally improves source-product friction where evidence supports it, including:

- no hover layout shift or moving pointer targets;
- robust long-title handling;
- explicit note-URL activation only;
- authoritative non-renderer timer/session state;
- stable immutable task IDs;
- anti-duplication reorder/schedule behavior;
- explicit date-only vs date+time scheduling;
- dynamic monitor/off-screen recovery;
- larger/resizable Notes editing while preserving compact focus access;
- reduced-motion support;
- strict idle-resource discipline for Floating Timer.

## Research and specifications

Broad source-product research is already complete. Do not repeat it by default.

Primary implementation references:

- `docs/PRODUCT_SPEC.md` — domain/product behavior;
- `docs/UI_UX_SPEC.md` — visual hierarchy, states, motion and accessibility;
- `docs/ARCHITECTURE.md` — current technical architecture proposal;
- `docs/RESEARCH_EVIDENCE.md` — supplied screenshot inventory and source conflicts;
- `docs/SOURCE_AUDIT.md` — exhaustive official/source/feedback research;
- `docs/REFERENCES.md` — compact direct-link source index;
- `reference/original-blitzit/screenshots/` — original-product visual references.

Optional planning/verification aids live in `docs/BEHAVIOR_MATRIX.md`, `docs/DECISION_GATES.md`, `docs/INTERACTION_CAPTURE_GUIDE.md` and `docs/decisions/`. They are aids, not additional product requirements.

## Branding

Narro branding is maintained from the owner-supplied pure-vector artwork under `assets/branding/`.

Canonical scalable sources:

- `narro-logo-stacked-light.svg` / `narro-logo-stacked-dark.svg` — stacked lockups for light/dark surfaces;
- `narro-logo-horizontal-light.svg` / `narro-logo-horizontal-dark.svg` — horizontal lockups;
- `narro-symbol.svg` — symbol-only transparent vector;
- `narro-app-icon-light.svg` / `narro-app-icon-dark.svg` — square launcher/app-icon compositions.

`narro-logo-master.svg` is retained as a compatibility alias of the stacked-light vector. PNG files in the same folder are raster derivatives, not the editable source of truth.

The supplied PureVector kit was independently audited: all 16 SVG files are genuine vector XML with paths/rectangles/gradients, no embedded raster images, no external image resources, no scripts and no live text/font dependency. Platform-specific Android, iOS and web/PWA export trees are intentionally not copied into this Windows-only repository.

Do not substitute Blitzit branding or independently redraw/recolor/distort the Narro mark.

## Development principle

The repository separates:

1. **binding user requirements/invariants**;
2. **observed Blitzit behavior/visual evidence**;
3. **current Narro implementation proposals**.

Future agents may improve proposals when a better approach is measurably simpler, more reliable, faster, lighter, more accessible or more Windows-appropriate while preserving product intent. Material durable deviations must be documented rather than silently introduced.

The latest implementation truth is always `HANDOFF.md` + `STATUS.md` + the active `TODO.md` milestone, verified against actual code/tests/CI.
