# 2026-12-28 · M11 W3b nested Search and Settings keyboard ownership

Owner: ChatGPT implementation agent. Phase 1/5 only. Source branch `feat/m11-w1-completion-duration`, base b26b3a7fb48c11dbf978097eff4bf7e6c6ab0017, source head `47208a95afde36582f5e4ac9862d4b42af028435`. Main tracking base `111f894f2ff48f8c9237dfc44f1e7a2a7e556dc1`. PR #536 scoped to W1a only; no new PR or merge.

- Preserve Settings workspace when invoking Search from its sidebar; only a selected navigation result replaces the underlying route.
- Preserve the original Search opener through explicit mode/focus requests. Nested quick-create Escape/Back/Cancel return to Search; root Escape dismisses; consumed and IME Escape events do not escape the child. Modeless Search does not intercept an independent focused workspace control; orphaned body Escape recovers the open palette, subject to modal ownership. Explicit dismissal uses visible connected, enabled, non-inert opener/fallback; navigation does not restore stale focus. Nested popovers/menus stop propagation.
- Mounted regression definitions extend real Search mode transition, original opener, outside and orphaned Escape checks; static assertions updated. Existing Settings nested Escape definitions retained.

D10.4 source implemented; D10 4/4, total 8/23 implementations · 36/99 substeps. D09 3/5. Actual WebView keyboard/focus behavior and Blitzit parity NOT RUN/unverified. Narro-local orphaned body Escape and fallback policy are not claimed as original Blitzit behavior. No AppData/install/run changes, protected list editor assets unchanged. No compile/build/CI/Windows execution per phase 1. Next: D12.1–3; P0a independent.
