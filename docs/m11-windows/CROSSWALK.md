# M11 · Earlier source questions

[Original register](../BLITZIT_UNVERIFIED_BEHAVIOR_REGISTER.md) · [Comparisons](FINDINGS.md)

The historical 40-question list grew to 41. Narro local implementation coverage remains separate from reference certainty. Each row gives the new evidence or the precise limit. No old acceptance is revoked.

| ID | Topic | Evidence and disposition |
|---|---|---|
| U01 | List color presets and custom-picker behavior | F043–044 · 42 147s shows picker, no precedence change justified. |
| U02 | Large builtin list icons/letter/upload precedence | F043 · upload affordance only. Keep the approved image, letter and 218-icon behavior. |
| U03 | Success sounds, selectors, volume and preview | F071–072 · selectors visible. No audio or gain inference. |
| U04 | Archived Done deletion and safety | F076 · empty archive only. Deletion and recovery not observed. |
| U05 | Subtask add, draft clear and repeated Enter | F056 · 40 125–134s supports repeated Enter and next draft. Cancellation not established. |
| U06 | Reports calendar double arrows | F079 · picker visible. Double-arrow jump size not exercised. |
| U07 | Reports small copy labels | F078–083 · captured labels apply only to sampled versions and locales. |
| U08 | Focus list scope switching | F017 · header selector visible. Active timer on scope switch not isolated. |
| U09 | Reports chart options | F078 · chart visible. Options and export actions not exercised. |
| U10 | Preferences alert control structure | F071 · 10 and 30 show parent and nested controls. Saved combinations unobserved. |
| U11 | Preferences monitor selector | F064 · thumbnails, role and side visible. No monitor preference change requested. |
| U12 | Timezone dropdown | F068 · selected timezone visible. Dropdown change unobserved. |
| U13 | Home list preview trailing times | F041 · previews show times. Meaning of each trailing duration not proven. |
| U14 | Reports stacked list-filter identity, multi-select effects | F081 · list picker observed. Stacked selection effects not isolated. |
| U15 | Preferences global dirty/save/cancel behavior | F063 · dialog and page observed. No dirty/save test by scope. |
| U16 | Reports punctuality/aggregates | F094 · visible early label after overtime. Does not establish Reports aggregate formula. |
| U17 | Global and in-app shortcut presentation | F075 · 30 50–52s global and task bindings. No rebinding. |
| U18 | Reports zero-activity calendar dates and long-range chart | F078–079 · empty and loaded views. No long-range stress case. |
| U19 | Sessions detail/Add Session nested focus and keyboard | F080, F083, F102 · dismissal and focus return evidence. Full tab order unobserved. |
| U20 | Preferences opening from Main/Focus | F017, F063 · main dialog and Panel shortcut. Origin-specific differences uncertain. |
| U21 | Break active-card identity | F032 · 40 320s standalone Break time card. Original task during all break types unknown. |
| U22 | Completed Break in Focus Done | F082 · Sessions Break row does not establish a Done item in Focus. |
| U23 | Pomodoro POMO badge and transient Break EST | F070 · Pomodoro switch only. No badge or transient EST sequence. |
| U24 | This Week progress fraction/bar | F061 · 60 and 20 show changing lane counts. Full denominator membership not inferred. |
| U25 | New task insertion order | F053 · selected insertion sequence only. Scheduled and recurring siblings not compared. |
| U26 | Focus header controls and Extend placement | F026–027 · 10 158.20s explicitly labels Extend. Beta automatic overtime differs. |
| U27 | Sessions Break filter icon and pressed behavior | F082 · 40 338→345s shows positive Show switch and change from two rows to one. |
| U28 | Inline create source control anatomy | F053–054 · 40 89–109s inline entry and presets. Layout depends on version. |
| U29 | Sessions Total Tasks definition | F082 · beta counts 2→1 with Break filter. 42 66.72s stable 2 tasks with 0 sessions. Do not equate tasks and sessions. |
| U30 | Preferences small info icons, tooltip and group copy | F063–071 · info affordances visible. Full tooltip text and every hover not established. |
| U31 | Empty Today Blitz CTA | F025 · empty queue does not prove enabled state of Board CTA. |
| U32 | Success composition and GIF selection | F029–031, F072, F098 · inline GIF and staged results. Selection algorithm unknown. |
| U33 | Early-finish count/wording | F094 · 41 120.35s early and 0min saved after overtime. Keep exact delta before rounding. |
| U34 | Extended timer negative overtime | F004, F027, F094 · older negative convention conflicts with both new positive readings. D04 sign is a separate choice. |
| U35 | Recent Tasks picker sorting/dismissal | F080 · Add Session picker and Escape. Sorting not established. |
| U36 | Unschedule destination lane | F099 · beta clears date and retains This Week. Original manual lane and exact removal path differ from VE-007. Keep the manual-lane invariant pending decision. |
| U37 | Floating Time's Up label | F037 · Tower expiry is not a Floating expiry label. No new confirmation. |
| U38 | Take a Break after completed task | F032, F095 · 40 315–320s shows timed break after success. Stable does not prove one. Keep separate actions. |
| U39 | All Clear empty-lane presentation | F025 · Tower All clear and empty Done lane are distinct states. |
| U40 | Today Add vs eligibility state | F024–025 · Add and queue states captured. Empty versus all ineligible CTA not isolated. |
| U41 | Done with success visuals disabled | F031 shows explicit Next with success enabled. Success OFF remains unobserved in Blitzit. Narro C05 was independently approved on 28 December. Show a compact explicit choice. |
