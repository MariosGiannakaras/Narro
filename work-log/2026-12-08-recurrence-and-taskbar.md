# December 8 recurring parent and Timer taskbar follow-up

Both checks ran on the same isolated Windows Narro profile and local cffa97c checkpoint executable from the preceding batch. SHA-256 13ef07d2231caa27b496ec521648e625175215f79c42462e49e1c27a71c8c87b. Focus reported DPR 1 and viewport scale 1, with reduced motion false. Windows minimize animations were enabled. The ordinary taskbar was auto-hidden and was revealed with Ctrl+Esc; no Windows preferences were modified.

## M5 recurring parent menu

**Native PASS.** Opened Update Recurring from the real parent Task actions menu, changed Daily to Weekdays and saved with Replace existing tasks off. The UI showed Weekdays and the isolated SQLite profile stored a weekly rule with weekday mask 31. Six generated tasks remained linked. After user confirmation, clicked Remove Recurring in the same parent menu. The UI reported that six existing occurrences were kept. SQLite confirmed the rule was gone, the parent was retained as a regular task, and all six dated tasks survived detached. Original reference motion remains open.

## M7 Timer taskbar visibility

**Native PASS.** Closing Main left the same Narro Focus host visible with the test task paused at 00:05. Verified Main absent and Focus visible using native window visibility. When revealing the ordinary Windows taskbar, the Narro button was absent in Compact and Expanded, then appeared at the same taskbar position after Return to Focus Panel. The two isolated Timer taskbar crops were byte-identical. The Panel crop showed the Narro button, which served as a positive control on the same desktop. With Main visible a single Narro group appeared in all three modes, so the isolated comparison establishes which surface owns the taskbar button. Together with the [existing drag and topmost results](2026-12-08-windows-pre-m10-checkpoint.md), this closes the standalone M7 row.

No captures or raw telemetry are published. No fresh CI or build was needed for this pass.
