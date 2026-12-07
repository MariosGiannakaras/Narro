# December 7 — review-capable combined Windows candidate

Continuation of [Focus technical admission](2026-12-07-chatgpt-focus-candidate-technical-admission.md). The Dec6 Windows file-chooser recording remained local; PR516's immutable controller lacks the merged PR509 local-review guard. A matching review-capable corrected-default candidate is useful for cases that cannot guarantee isolated clean capture. Do not modify admitted package files or require duplicate full campaigns.

New draft [PR518](https://github.com/MariosGiannakaras/Narro/pull/518), branch `fix/held-review-capable-candidate-20261207`, exact head `a5d00e9d7071fbaa5332cfcfc08c56903c733303`, one-commit strict descendant of PR516 `3d4a10ea0e296563a74ab84237668e3e4ebac811`. Verified old main and PR516 controller/uploader and their test blobs byte-identical; lifecycle test unchanged. Reused six exact blobs from green merged PR509 source `5c11aecf0f46ced9e984174bd7a1b472635c07a0`:
- scripts/physical-session.mjs `e0a7cbe4b7c38c0d3ea05bbc3568e56881d8a4e5`;
- scripts/upload-physical-evidence.py `ce8766ded3414ec74d0e5c5acec4defafc022e87`;
- scripts/test-physical-session.mjs `3cfe9da8d992934e2e9c24afb416cfab75e1651a`;
- scripts/test-physical-evidence-upload.py `59a2af6a99afd6b59b919aa35c83224aba5851e8`;
- scripts/run-capture-and-upload.py `63ab64d651c8c58260e489073ad4e4feaf5ed46d`;
- scripts/capture-batch-deadline.ps1 `be27dbefb95ee5024dae8090d6ba59b6cb6eb64b`.

Compare verified exactly six script changes; no product source, persistence, motion, Timer/Sessions behavior or original evidence change. Normal immediate clean delivery unchanged. Review route requires exact admitted new controller/uploader and explicit pre-capture selection; no claim it can recall prior automatic uploads.

Temporary draft PR519, branch `chore/pr518-exact-source-ci-20261207`, wrapper `a448c07e3d5fa8ba5dbafe04072c401a023d4043`, [run47874928814](https://github.com/MariosGiannakaras/Narro/actions/runs/47874928814) validation SUCCESS, fast IN_PROGRESS, Windows PENDING at checkpoint. Both checkouts/provenance fields pin exact PR518 SHA using original source-era gates, with actual Git HEAD assertions. No dispatch capability on connector. Never merge wrapper; close and restore original workflow after terminal result. Local preflight NOT RUN.

PR516 remains immutable, exact CI3/3 and package admission12/12 PASS, available for clean targeted tests. PR509 resulting-main exact CI3/3, package admission12/12 PASS, review workflow only, not a held-product substitute. Current launch sheet updated with explicit package identities and first dependency, avoiding stale PR499 for corrected claims. Next: inspect run47874928814, diagnose actual failures or authenticate package pair, retire wrapper unmerged, then use admitted review-capable PR518 for combined corrected-default route rather than duplicated PR513/516/518 campaigns. Fresh host Q0 and source-specific native tests remain required. Do not perform new Windows actions in repository-only chat. Preserve PR437 and independent A389/B419 gates. No new milestone acceptance: 4/10 accepted, 59 M5–M9 criteria OPEN; M10 separate approval; M11/M12 inactive.
