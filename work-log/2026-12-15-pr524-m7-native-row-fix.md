# December 15 Panel motion row correction

Exact draft [PR524](https://github.com/MariosGiannakaras/Narro/pull/524) head `183116e0317e786282190cb14504d63777c61153` now crops the taller Panel plate at native scale as the envelope changes. [CI run 49479718429](https://github.com/MariosGiannakaras/Narro/actions/runs/49479718429). See [the correction and retest checkpoint](work-log/2026-12-15-pr524-m7-native-row-fix.md).

The previous [live 100% review](2026-12-15-pr524-m7-ordinary-visual-verdict.md) showed task rows flattening during Panel contraction and stretching on return. The compositor applied full-height resampling to the taller clean plate on every intermediate frame. The revised compositor copies the visible native rows into the animated envelope. This preserves glyph dimensions and progressively reveals or clips rows at the boundary. Shared title/time staging and endpoint handling use their existing paths.

Added a pixel regression test for three consecutive native-height rows in both directions at 340 and 425 physical pixels. Motion v4, single Focus architecture and protected Timer resize checks passed locally. Full Windows artifact and ordinary-use physical verdict are pending at this source checkpoint. The prior physical artifact remains historical for this code change.

Retest Panel → Compact and Compact → Panel at 100% with system animations, confirm the same paused task and reachable actions, then exercise the real drag and a normal Quit with true new PID. HDMI remains deferred by the user. Source-specific historical holds remain. PR524 remains draft.
