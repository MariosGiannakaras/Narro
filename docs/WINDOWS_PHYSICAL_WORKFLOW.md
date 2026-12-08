# Windows physical checks

**Windows physical checks (current host, 2026-12-08).** Run each physical scenario once on the current Windows configuration with the user's usual visual effects and animations enabled, Windows display scaling at 100%, and Narro/WebView zoom at 100%. Verify and record the actual settings before capture. Preserve system preferences and omit forced motion flags, alternate zoom levels and duplicate normal/reduced-motion runs. This rule supersedes older capture matrices and handoffs for this host. Report coverage only for the configuration observed.

Use the [current handoff](https://github.com/MariosGiannakaras/Narro/blob/main/HANDOFF.md), its launch sheet and the open TODO rows to determine the exact candidate and criteria. Keep each milestone's existing acceptance and activation decisions. Use this operating procedure when running those checks from this host.

## Quality threshold for all Narro implementations

The implementing agent owns the quality threshold and decides when a change is good enough for everyday use. Judge the intended user flow first in the supported, ordinary configuration. For Windows visual reviews on this host, use 100% display scaling and app zoom, system animations enabled and real-time playback or interaction.

Prioritize issues that a user notices in ordinary use or that affect correctness, responsiveness, readability, accessibility, input, task and timer state, or persistence. Treat differences detectable only through zoom, slow motion, frame stepping or a synthetic metric as diagnostic observations when ordinary use is satisfactory. Record a short rationale and defer negligible-impact issues. After repeated attempts without a meaningful gain, stop iterating and move to the next user-impacting issue. Reopen when practical impact is demonstrated or the affected behavior regresses.

Apply this threshold across all milestones. Scope any PASS to the checks actually performed. A deferred observation leaves untested functional behavior open. Follow any specific acceptance requirement the user explicitly keeps in force.

## Before recording

In the campaign directory, keep one working ledger outside the frozen session folders. Map every open physical criterion to an existing exact-build receipt or a planned scenario. Use the actual criterion IDs. A single scenario can cover several rows. Record hardware or source prerequisites where relevant.

| Criterion IDs | Build and mode | Action and expected observation | Depends on | Packet and time marker | Verdict and finding |
|---|---|---|---|---|---|

Prepare the fixture, exact controls, task identity, evidence markers and normal tray Quit path before recording. Verify candidate, recorder and input ownership. Use a clean desktop with unrelated windows out of the capture area even when Main hides. Check all recorded monitors; a backdrop window alone can lose its stacking position. A bundled controller may upload automatically immediately after collection, so establish a clean capture surface before launching it. If isolation cannot guarantee that unrelated content stays out, choose the explicit local-review route before recording. Older automatic-upload controllers cannot promise a local hold and cannot be retrofitted in their admitted packages.

## Run compatible scenarios together

Use one continuous recording for cases sharing executable, motion mode, fixture and recorder requirements. For example, traverse the list board, paused task, Focus, Home and re-entry, then independent Preferences and Reports paths. Put mutations and restarts after the cases that need the original state. Mark each scenario at its start and outcome using the selected controller's `mark` command with the case IDs. Record actual process exit through Quit and the new process identity for restart checks.

Measure quiet performance separately with the matching quiet executable and recorder stopped. For the real 25-minute Work and 5-minute Break cycle, pass `--real-cycle` to the host launcher. It reserves 40 minutes, including setup and normal Quit. An explicit `NARRO_CAPTURE_MAX_SECONDS` overrides the preset; for real-cycle runs allow more than 30 minutes. Use the existing exact-source register and campaign directory for every launch.

## Decide what continues

- On a product failure, mark the criterion and continue all independent scenarios in the prepared route. A transient Focus defect leaves Reports executable. Losing the active task invalidates downstream assertions requiring that same task.
- On loss of recording, identity or input ownership, suspend only claims requiring that evidence. Preserve the partial packet. Resume affected scenarios from the last verified state in a fresh valid session.
- Freeze original packets and deliver clean ones immediately through the verified draft-release route. For a capture requiring privacy review, select `--review-before-upload` before launch. The admitted controller persists review mode, blocks every automatic collection/recovery upload, and leaves `PRIVACY_REVIEW_REQUIRED`; the launcher must not fall through to automatic delivery. Inspect the complete packet locally. If clean, immediately run the current uploader with `--root <frozen-session> --confirm-clean` and verify the receipt. If unrelated private content is present, keep the original local and record the reason without publishing it. Continue independent clean cases once the capture surface is isolated. For an ordinary upload failure, retain the original and retry delivery. Never promise that a hold can recall an upload already started by an older/immediate-mode controller.

## Review and retest

Watch the marked transitions at normal speed before seeking to a suspect frame. Record whether a viewer noticed a defect, under which conditions, and whether task identity, time, input or persistence was affected. If normal-speed review was not performed, record perceptibility as unassessed. For a strict frame-continuity criterion inspect all required transition frames at actual PTS. Keep the written criterion verdict separate from perceptual impact and release priority.

Use PASS, FAIL, INCONCLUSIVE or NOT RUN per criterion. Link repeat observations of the same symptom to one finding with occurrence count, attempts, build, mode and timestamps. Preserve separate source-specific verdicts. After a fix, repeat the affected path and its dependents plus any cases whose earlier evidence is invalid for the changed build.

Before closing the batch, verify playable original, timestamps, case markers, trace gaps, normal exit where required, and delivery status. Record elapsed operator time (preparation through review), distinct criteria resolved, and repeat acquisitions caused by preparation or recording gaps. Compare resolved criteria per operator hour and avoidable repeat acquisitions across comparable batches. Close a milestone only when its required criteria have the supporting evidence and approvals.

## Running the host launcher from a checkout

Start from the [59-row batch ledger](M5_M9_PHYSICAL_CASE_ROUTES.md). Copy it to the private campaign directory for results. Reconcile its pinned TODO lines with the live handoff before running.

In PowerShell, set `NARRO_CAPTURE_WORKSPACE` to the external Windows workspace containing PhysicalEvidence, and `NARRO_CAPTURE_REGISTER` to the current admitted JSON register. Keep the matched ffmpeg.exe and ffprobe.exe directory on PATH alongside Node, Python and authenticated gh. Run `python scripts/run-capture-and-upload.py <candidate-pr>` from the checkout. Add `--real-cycle` for the real Work/Break batch or `--reduced` for the reduced-motion run. Add `--review-before-upload` only for a session requiring local privacy review; the launcher checks the exact admitted controller/uploader bytes and capability before launch, and refuses older unsupported controllers. Normal isolated clean captures retain immediate automatic upload. The controller comes from the admitted package. Raw recordings belong in the external workspace.
