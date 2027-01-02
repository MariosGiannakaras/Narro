# W4 · Serial acquisition · 2027-01-02

Phase 5/5 · 23/23 implementations · 99/99 substeps · D21 5/5 · D12 4/4 · D13 pending · W4 0/22 formally accepted.

User requested recording only and full transfer for later analysis in a separate chat. This is an operator itinerary, not an assessment. Count a partial route separately from a completed criterion. No product PASS or FAIL assigned. The user authorized switching the old paused Pomodoro and confirmed desktop safety during the gap. Do not reset data, recreate the original V10 rule or repeat captured actions before reviewing the packet.

## Retrieval

Revision 6 artifact 18402718268, source dc39e0e66da7548f51746b2f2062ce39fc51dd74, EXE b1f6cc82e98e16c49a5d1b4df24b24eb422126402dd5531ac932127267cbde2a. Matched physical-observability supervisor 10496, initial Narro PID 3496. Host 96 DPI, Main and Focus DPR 1 and reducedMotion false. Session 554647e0-fd8e-41ab-a302-e2772a92f498. Original folder `2027-01-02T08-54-24-260Z-554647e0`. Keep draft private.

UPLOAD_PENDING. The desktop recorder stopped at 12:12:26 UTC before tray Quit. The original packet is incomplete for exit and relaunch. A local waiter was started for PID 3496 and supervisor 10496. Check UPLOAD_STATUS.json and UPLOAD_RECEIPT.json before any retry. If the waiter is interrupted, after both processes exit and only if not already recovered, run the matched controller from the repository root.

~~~powershell
$r = 'artifacts/W4Evidence/2027-01-02T08-54-24-260Z-554647e0'
node artifacts/w4-dc39e0e6-18402718268/kit/scripts/physical-session.mjs recover --root $r --ffprobe (Get-Command ffprobe.exe).Source
~~~

If already collected but upload failed, retry the matched upload-physical-evidence.py on the frozen folder only. Expected draft tag `physical-evidence-2027-01-02T08-54-24-260Z-554647e0`. Verify receipt, remote bytes and SHA-256 before analysis.

Use authenticated repository access. A chat with only Git tree access may need the draft ZIP attached. Verify UPLOAD_MANIFEST.json, then load EVIDENCE_INDEX.json, ANALYSIS_BRIEF.md, actions.jsonl, TIMELINE.jsonl, process logs and original media/desktop.mkv together. Use actual video timestamps and trace clocks. No audio. Compare with [earlier revision 6](2027-01-02-w4-revision6.md) and [original V10](2027-01-02-w4-recovery.md). Use the [criteria](../docs/m11-windows/IMPLEMENTATION.md) and [route](../docs/m11-windows/W4-CHECKLIST.md). Report subcases independently and carry gaps forward.

## Navigation guide for review

Times are approximate UTC action windows on January 2. Athens is UTC+2. The recording began at 08:54:24.264 UTC. Prefer the actual events for boundaries.

| UTC | Cases | Operator actions |
|---|---|---|
| 08:54–08:58:54 | V01–06 | W4 Focus 0101, Alpha, W4 βήμα, Blitz, list selection, Make live, Panel → Timer → Notes → Panel, Tab, save, Escape, complete/reopen subtask, pause near 72 seconds, resume after 30, Done, Next screen, Take a Break and Skip break. Existing Pomodoro settings retained. |
| 08:58:54–09:01:28 | V07–08, V14 | Home, Beta search, Enter and click, estimate filter and clear, note, subtask draft with Escape and Clear, Blitz and return to Beta notes. |
| 09:01:28–09:05:27 | V09, V11–12, V22 setup | Beta work inputs targeted 35 + 35 + 40 seconds with 20 seconds of Break. Open time details, edit, layered Escape. Add independent 110 seconds at 08:58:56 Athens. Enter 23:50–00:10 in a separate editor. Check actual commits later. |
| 09:05:27–approx. 09:06:50 | V09, V12, V22 | View in Reports, toggle Break sessions, Beta action menus, return to Focus history. |
| Approx. 09:07–11:55 | Pause in operator activity | Same recorder continued while conversation was interrupted. Skip idle stretch on first review. Keep original intact. |
| 11:55–11:58:31 | V11, V22 | Beta history, split attempt while active, close Beta, select 08:58:56 again, split at 08:59:31, move second part to original Gamma, Undo session move. |
| 11:58:31–12:06:26 | V13–21 | Overview comparison, Activity Calendar → Session starts → January 2 → Back. Original Gamma, deadline, tomorrow and reminder draft, discard, Greek tag. Quick Prioritize with two tasks → Board → Matrix → Resume → Apply → Undo. Calendar Day drag, Undo, Today, Week. Routines, two-slot W4 Ρουτίνα 0102 with timer enabled, pause habit. Original V10 future editor opened and dismissed. Appearance tabs via keyboard, duplicate W4 Focus 0101, archive copy and Undo. |
| 12:06:26–12:07:32 | V11, V20, exit setup | Original Gamma short work, Done, Next → Delta, Pause. Distinguish the original from the later (Copy) list. |

## Limits to carry forward

The itinerary touches portions of the 22 case groups across the packets. Some involve setup or navigation only. Do not equate this with 22 full runs. In particular reserve the exact short-session boundaries and Undo while running, edge positioning, filtered drag, second V10 scan, actual snooze and future-rule mutations, habit check-in and timer credit, native IME, resize, folder operations, 7/20 and conflict paths, complete estimate samples, export and negative corrections for evidence reconciliation. No product diagnosis in this handoff.

No relaunch or visual Quit recorded. Delta was paused before the exit request.
