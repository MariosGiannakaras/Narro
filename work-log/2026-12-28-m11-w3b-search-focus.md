# M11 W3b · Search task identity — 2026-12-28

- Owner: ChatGPT, phase 1/5; source branch `feat/m11-w1-completion-duration`; baseline `4063b6795e84c3bd398a6798ad5670ca0959d7c9`; source commit [a5255a10](https://github.com/MariosGiannakaras/Narro/commit/a5255a10c48b88ca8338627ae2f810436412f100). Main baseline `b278677fc53ec93ec2e72d6c2adfbfa180f28dee`.
- D10.3 / V08 partial: AppShell retains list and task IDs, clears obsolete navigation intent; ListBoard consumes the latest search intent only against the accepted target projection, expands the matching compact lane, focuses the exact row/title and reports a missing/moved task instead of selecting its neighbour. Same-list navigation reuses the accepted projection rather than resetting drafts or issuing an extra read. No task mutation or implicit editor activation.
- Regression definitions in m7IntegrationRegression.tsx: latest same-list intent during a pending load, compact lane reveal, no editor activation, missing task fallback, same-list retry, mismatched list ownership.
- Verification: NOT RUN (phase 1 only); no build, CI dispatch, packaging, Windows observation or merge. PR #536 remains W1a only. The new source is not integrated into main.
- Counts: 7/23 implementations; 30/99 substeps; D10 0/4 (partial D10.3, non-blocking Search pending). No extra feature credit. D09 1/5.
- Next: W3b D09.2 and D09.4 shared inline editor and cross-window draft identity; continue independent P0a history model and original EST. Preserve prior source, ownership, and scope. Consolidated validation follows phase 1.
