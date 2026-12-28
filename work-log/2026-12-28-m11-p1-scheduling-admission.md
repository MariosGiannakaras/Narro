# M11 P1 · scheduling admission checkpoint

2026-12-28 · Phase 1/5 · source and regression definitions only.

## Committed source

- [2b0091aa](https://github.com/MariosGiannakaras/Narro/commit/2b0091aa65c2a3706452153ce0f881ff8475640e): shared native planning projection for effective lane, Focus readiness and Do Date lateness; exact-time and recurrence-template exclusion; shared Board/Focus readiness. Quick clear retains original saved manual lane/rank and no longer compacts siblings. The older quick-clear effective-lane expectation is superseded by approved D09.5. Existing visual `isOverdue` remains a Do Date alias until independent Deadline; new production readiness uses the native enum. Regression definitions include exact due time, projected lane, manual position, rollback and fixtures.
- [aee5ed2e](https://github.com/MariosGiannakaras/Narro/commit/aee5ed2e96db1dee232f87e969530ace800220ee): exact scoped queue admission inside SQLite writer reservation for guarded start/switch. Checks list, task/version, active status, eligibility, first rank when required and persisted/sampled instant. Excludes the current source task on switch; never substitutes a task. Blitz also uses the guard. Prior session/checkpoint unchanged on rejection. Native definitions for scope, rank, time, version and rejection.
- [1eb75e91](https://github.com/MariosGiannakaras/Narro/commit/1eb75e911d3a34909026c2fc6771e1ac954d8f36): Next, Skip and Make Live supply scope/version admission. Stale Next re-reads queue and offers new proposal without executing it or repeating Done. Skip refreshes after conflict. Explicit Make Live does not require first rank. Renderer contract, real owner/rollback and native idle/switch rejection regression definitions. Compatibility wrappers retained for prior internal/manual callers and frozen fixture payloads.

## Status and limits

D09.5 implemented in source. D08.5 and D19.2 partial; do not credit either yet. Open Board/Focus does not yet refresh solely at a local-day or timed Do Date boundary. Implement boundary-driven refresh and persisted default-on/disable movement option, without conflating future-time readiness with lane. Deadline, unified popover, reminders and Snooze remain. No schema migration in this slice. Week starts Monday until D21. No compiler, tests, build, CI or Windows observation executed; all new definitions NOT RUN per phase 1. No user blocker. Main tracking only, W1a PR #536 unchanged.

Phase 1/5 · 8/23 implementations · 47/99 substeps · D08 3/5 · D09 4/5 · D19 0/5 · D23 1/7 · D24 6/7.
