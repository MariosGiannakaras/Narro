# Narro · Start here

A new ChatGPT conversation can continue using this repository alone. Start from the latest GitHub [`develop`](https://github.com/MariosGiannakaras/Narro/tree/develop) and read its [live handoff](https://github.com/MariosGiannakaras/Narro/blob/develop/HANDOFF.md). `main` is the stable integration target. Check the actual branch, changed files, active PRs and their checks before relying on a previous checkpoint. A desktop session, local paths and the prior chat transcript are unnecessary for source work.

## Resume an existing operation

When continuing the same chat, check for changes to `develop` and `main`, the current handoff and any owned branch, PR, checks or local session. Resume the last safe step if those identities still agree. Read the full onboarding sequence only for a new context or changed scope. Report verified results, real blockers and the next step for the active package.

## First read

1. [HANDOFF](HANDOFF.md) gives the owner, active slice, next action, exact baseline and blockers. Read the current block above the divider.
2. [STATUS](STATUS.md) distinguishes accepted work from design. [TODO](TODO.md#phase-5--reconciliation-and-remediation-plan) is the task ledger. Keep historical checkboxes intact.
3. [AGENTS](AGENTS.md), [workflow](AGENT_WORKFLOW.md), [engineering quality](ENGINEERING_QUALITY.md) and [validation policy](docs/CI_VALIDATION_STRATEGY.md) cover ownership, editing, verification and integration.
4. Check the [decision tracker](docs/m11-windows/IMPLEMENTATION.md#delivery) and update affected rows and totals at handoff. Report phase, implementation, substep and active decision counts as x/y in every update. Follow the [five M11 stages](docs/m11-windows/IMPLEMENTATION.md#m11-order) in order, even when changing agents. Read the [dependency table](docs/m11-windows/IMPLEMENTATION.md#dependencies) and [current code connections](docs/m11-windows/RECONCILIATION.md#integration). Work through W1–W3 and P0–P8 in the same implementation phase before consolidated tests. W4 is last. For M11 use the [decision register](docs/m11-windows/README.md), [conflict and source map](docs/m11-windows/RECONCILIATION.md), [delivery plan](docs/m11-windows/IMPLEMENTATION.md) and [first implementation brief](docs/m11-windows/W1.md). Read the relevant D, C and V rows together. These ID ranges are scoped to M11. Older M5–M9 D identifiers refer to different work.
5. Apply the [failure handling and QA rules](docs/m11-windows/QUALITY.md) to each change, from input to recovery. Write regression cases with the implementation and defer execution to phase 2. Inspect current source, tests and open work for that slice. The [evidence index](docs/m11-windows/EVIDENCE.md) and [source questions](docs/m11-windows/CROSSWALK.md) explain what was actually observed. Read original material only for a specific unresolved question.

## Work with the capabilities available

ChatGPT and Codex follow the same implementation workflow. Resume the next eligible operation based on actual capabilities, not the last agent's name. Coordinate real concurrent edits and preserve the exact-head and phase gates. Physical checks require access to the actual Windows host.

| Access | Useful work | What to leave for another environment |
|---|---|---|
| GitHub read access | Check source, dependencies and tests. Prepare a precise patch and acceptance cases. | State which writes and runs remain outstanding. |
| GitHub write access | Implement the requested slice on `develop`, update tests, use a single PR to `main` when validation is due, inspect exact-head checks and fix demonstrated failures. Use the connected repository tools available. | Report missing tools accurately. A connector that cannot run commands must not claim local validation. |
| Checkout and toolchain | Run the affected preflight, inspect failures, check the diff and reconcile the branch against current main. | Identify the exact artifact and remaining Windows observations. |
| Interactive Windows host | Perform only the still-needed scoped physical checks with matched source, executable, settings and evidence. | Return factual outcomes to the same ledger. |

Never infer that another agent is running or that a stale pull request still blocks work. A limitation of one tool is local to that operation. Keep progressing on independent work. Reuse accepted evidence within its original scope. A private release asset may require separate access. The written decisions and scenarios remain available without downloading any recording.

## End each slice

Replace the live block in [HANDOFF](HANDOFF.md) with the actual checkpoint. Include owner, package, head and base, files touched, tests run and intentionally omitted, CI link, physical status, next action and any user dependency. Update only the changed facts in STATUS and TODO. Use a dated work log for detailed receipts. Avoid copying historical status text into multiple entry files.

[Controller index](docs/TRACKER_STATUS_INDEX.md) · [Earlier bootstrap snapshot](https://github.com/MariosGiannakaras/Narro/blob/f52304b99d92d470494e2b2657c43fa3c2112a2b/AI_START_HERE.md)
