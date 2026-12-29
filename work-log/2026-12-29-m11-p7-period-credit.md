# M11 P7 · canonical period credit · 2026-12-29

Phase 1/5 · 18/23 implementations · 89/99 substeps · D23 1/7. Partial source, NOT RUN. No new implementation or substep credited.

Baseline: 2cf0009060269f47c9bdfb9e9b773170f1a8a4fe. C19, C21–23, C27; V09, V12, V20–21. Added one canonical native period-credit primitive in reporting.rs. Observed credit is intersected with half-open ranges using cumulative integer allocation on the original observed span, preserving seconds across adjacent ranges. Unallocated credit goes only to its start range. Work, Break and signed dated corrections remain separate. No historical timestamp or duration is mutated. Negative period balances remain signed in the primitive; presentation and export representation must agree before adoption.

Regression definitions cover midnight-crossing work with dated correction, fractional-boundary conservation and negative corrections separate from Break. Execution deferred to phase 2. Existing Overview, Sessions and PDF/CSV consumers intentionally remain unchanged until the common projection is wired into all of them; do not treat this partial checkpoint as a finished feature.

Next: use the same primitive for local-date and hour attribution, with unknown placement excluded from hourly patterns. Carry signed corrections and coverage into common projections and exports; preserve original session editing identity. Finish Planning Accuracy, Activity Calendar, Focus Patterns, Planned vs Actual, period comparison, list/Tag/folder filters, Habits reports and Break/detail behavior under approved D11/D20/D23. Add consumer regressions before crediting substeps. No compile, build, tests, CI or native checks executed.
