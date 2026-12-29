# M11 P7 · Planned vs Actual · 2026-12-29

Phase 1/5 · 18/23 implementations · 93/99 substeps · D23 5/7. Source and regression definitions only, NOT RUN.

D23.5 [490e219e](https://github.com/MariosGiannakaras/Narro/commit/490e219e8220a326c287e19b0ac03f22ae416f90) · C20/C23/C28 · V20–22. Daily native comparison reads current persisted Calendar blocks in the same SQLite snapshot as Overview, using selected list scope and half-open local dates with native timezone day boundaries. Reservation demand sums overlapping blocks; coverage merges their union. Existing completed/archived task blocks remain in historical scope if persisted. No historic plan reconstruction, no EST substitution. Observed work comes from canonical daily interval credit. Unknown placement and signed adjustments shown separately. Difference = observed work minus planned demand; coverage is not measured adherence to a particular block. Millisecond block precision and signed differences serialized as decimal strings; UI aggregates exact integers before formatting. Overview and its live PDF share one daily table.

Definitions: overlap (2h demand / 1.5h union), crossing local midnight, unrelated list exclusion, DST fold real elapsed duration, unknown credit and negative correction excluded from observed comparison; mounted canonical fixture checks demand, coverage, signed difference and print presence. Phase 2 must execute native and mounted/print definitions and verify selected-day bounds, archived blocks, empty period, UI/PDF parity. No compile, tests, build, CI or native checks run. No migrations or main changes.

Next D23.6 previous equal period comparison, D23.7 tag/folder scope (extend all native projections including annual activity and Planned vs Actual), D20.4 Habits, D11.4, P8, W3c.
