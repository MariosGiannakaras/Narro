# Narro work-log directory

This directory is the preferred durable implementation/validation log for all new work.

## Why this exists

The original root `WORK_LOG.md` became large and was accidentally overwritten during multi-agent work. Replacing a giant append-only file is fragile when different tools/APIs edit repository files differently.

Therefore:

- the retired root `WORK_LOG.md` is recoverable in Git; do not recreate it as another current log or overwrite its history;
- all **new** coherent work/validation slices should create one new Markdown file in this directory;
- new work-log entries are authoritative tracking artifacts and should be committed directly to `main` without Windows CI, even while the source implementation they describe lives on a feature branch. Markdown entries are path-ignored by CI; sanitized non-Markdown evidence under `work-log/evidence/` may also be published directly with `[skip ci]`. They record branch/SHA/validation state; they do not themselves validate or merge that source.

## Naming

Use a sortable descriptive filename such as:

`YYYY-MM-DD-HHMM-agent-short-slice.md`

If exact time is not useful/known:

`YYYY-MM-DD-agent-short-slice.md`

Do not overwrite an existing entry. If a correction is needed, create a new correction entry.

## Required entry content

Each new log file should include:

- date/time or date;
- agent/tool identity when useful;
- milestone/slice;
- reachable commit SHA(s);
- materially changed files/components;
- decisions and reasoning;
- exact tests/build/CI/manual observations with PASS/FAIL/NOT RUN;
- measurements when relevant;
- TODO/STATUS/HANDOFF changes;
- known blockers/limitations;
- exact continuation point.

## Evidence discipline

Do not write vague statements such as `works`, `done`, `optimized`, or `production-ready` without the evidence that supports them.

Distinguish:

- implemented;
- compiled;
- automated validated;
- manual Windows validated.

## Reading history

For recent context, read the newest relevant entries in `work-log/` first.

Use Git history for the retired root log only when a specific older Milestone 1 decision is needed. Current source work and acceptance are selected by HANDOFF and TODO, not that archive.

`HANDOFF.md` remains the authoritative current continuation state and should not be replaced by log history.

## Reading historical links

The [live handoff](../HANDOFF.md) and [repository map](../docs/TRACKER_STATUS_INDEX.md) supersede old operational directions. Keep dated receipts immutable. In particular, some old links used repository-root paths relative to this directory. Resolve a literal `work-log/…` or `docs/…` from the repository root when the relative destination is missing. For retired media and trackers, inspect the tree at the receipt's commit or the last commit before retirement. Do not copy retired evidence back into the current tree.

All 52 line references in the [December 8 triage](2026-12-08-m5-m9-remaining-criteria.md) refer to [TODO at the original commit](https://github.com/MariosGiannakaras/Narro/blob/889d0229365fc81c97cb1128a44d736794bb3996/TODO.md#L257). Use that revision for the original line numbers. The current task list has moved.
