import { TaskAlertsEditor, isReminderList, reminderError } from "./TaskAlerts";
import { ActionIcon } from "./ActionIcon";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { formatVisibleDate, formatVisibleDateTime } from "./dateTimeFormat";
import { recurrenceEnding, recurrencePresetLabels, recurrenceSummary, type RecurrenceEnding, type RecurrencePreset } from "./recurrenceSummary";
import { ScheduleCalendarStep } from "./ScheduleCalendarStep";
import { validCalendarDate } from "./scheduleCalendar";
import { clockTime12, clockTime24 } from "./scheduleTime12";
import { formatInvokeError } from "./diagnosticApi";
import { useScheduleFormDraft } from "./useScheduleFormDraft";
import { listenForBoardInvalidation } from "./boardInvalidation";
import {
  getTaskScheduleEditor,
  previewBoardTaskDates,
  removeTaskRecurrence,
  resolveTaskScheduleShortcut,
  saveTaskRecurrence,
  updateTaskSchedule,
  type BoardRecurrenceRule,
  type RecurrenceDraft,
  type RecurrenceUnit,
  type ScheduleShortcut,
  type AlertRule,
  type TaskSchedule,
  type TaskScheduleEditorSnapshot,
} from "./taskScheduleApi";

const WEEKDAYS = [
  { label: "M", name: "Monday", bit: 1 },
  { label: "T", name: "Tuesday", bit: 2 },
  { label: "W", name: "Wednesday", bit: 4 },
  { label: "T", name: "Thursday", bit: 8 },
  { label: "F", name: "Friday", bit: 16 },
  { label: "S", name: "Saturday", bit: 32 },
  { label: "S", name: "Sunday", bit: 64 },
] as const;

const WEEKDAY_MASK = 31;

type MonthPattern = "date" | "weekdays" | "ordinal";

type Props = {
  taskId: string;
  listId: string;
  taskTitle: string;
  displayTimezone: string;
  presentation?: "modal" | "inline";
  routineRuleId?: string;
  onClose: () => void;
  onCommitted: (taskId: string, message: string, warning?: string | null) => Promise<void>;
};

function dateWeekdayBit(localDate: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) return 0;
  const date = new Date(`${localDate}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return 0;
  const mondayIndex = (date.getUTCDay() + 6) % 7;
  return 1 << mondayIndex;
}

function dateMonthDay(localDate: string): number | null {
  const match = /^\d{4}-\d{2}-(\d{2})$/.exec(localDate);
  if (!match) return null;
  const value = Number(match[1]);
  return value >= 1 && value <= 31 ? value : null;
}

export function recurrenceDateLabel(date: string): string {
  try { return formatVisibleDate(date); }
  catch { return date; }
}

function scheduleDraft(schedule: TaskSchedule) {
  if (schedule.kind === "none") {
    return { localDate: "", useTime: false, localTime: "", timezone: "" };
  }
  if (schedule.kind === "date_only") {
    return { localDate: schedule.local_date, useTime: false, localTime: "", timezone: "" };
  }
  return {
    localDate: schedule.local_date,
    useTime: true,
    localTime: schedule.local_time,
    timezone: schedule.timezone,
  };
}

function inferPreset(rule: BoardRecurrenceRule): RecurrencePreset {
  if (rule.fromCompletion) return "completion";
  if (rule.intervalCount === 1 && rule.unit === "day" && rule.weekdayMask === 0 && rule.monthDay === null) {
    return "daily";
  }
  if (rule.intervalCount === 1 && rule.unit === "week" && rule.weekdayMask === WEEKDAY_MASK) {
    return "weekdays";
  }
  if (
    rule.intervalCount === 1
    && rule.unit === "week"
    && rule.weekdayMask === dateWeekdayBit(rule.startsLocalDate)
  ) {
    return "weekly";
  }
  if (rule.intervalCount === 1 && rule.unit === "month" && rule.monthDay === dateMonthDay(rule.startsLocalDate)) {
    return "monthly";
  }
  return "custom";
}

type ScheduleForm = {
  reminders: AlertRule[];
  autoMoveDoDate: boolean;
  deadlineDate: string; deadlineTime: string; deadlineZone: string;
  localDate: string; useTime: boolean; localTime: string; timezone: string;
};
type RepeatForm = RecurrenceEnding & {
  preset: RecurrencePreset; startsLocalDate: string; useTime: boolean; localTime: string; timezone: string;
  interval: number; unit: RecurrenceUnit; weekdayMask: number; monthPattern: MonthPattern;
  monthDay: number; monthWeekdayOrdinal: number; ordinalWeekdayBit: number;
};

function isScheduleForm(value: unknown): value is ScheduleForm {
  if (!value || typeof value !== "object") return false;
  const form = value as Partial<ScheduleForm>;
  return isReminderList(form.reminders) && typeof form.deadlineDate === "string" && typeof form.deadlineTime === "string"
    && typeof form.deadlineZone === "string" && typeof form.autoMoveDoDate === "boolean" && typeof form.localDate === "string" && typeof form.useTime === "boolean"
    && typeof form.localTime === "string" && typeof form.timezone === "string";
}
function isRepeatForm(value: unknown): value is RepeatForm {
  if (!value || typeof value !== "object") return false;
  const form = value as Partial<RepeatForm>;
  return ["none", "daily", "weekdays", "weekly", "monthly", "custom", "completion"].includes(form.preset ?? "")
    && ["never", "date", "count"].includes(form.ends ?? "") && typeof form.endLocalDate === "string"
    && typeof form.maxOccurrences === "number" && Number.isFinite(form.maxOccurrences)
    && typeof form.startsLocalDate === "string" && typeof form.useTime === "boolean"
    && typeof form.localTime === "string" && typeof form.timezone === "string"
    && ["day", "week", "month", "year"].includes(form.unit ?? "")
    && ["date", "weekdays", "ordinal"].includes(form.monthPattern ?? "")
    && [form.interval, form.weekdayMask, form.monthDay, form.monthWeekdayOrdinal, form.ordinalWeekdayBit]
      .every(n => typeof n === "number" && Number.isFinite(n));
}

function repeatDefaults(rule: BoardRecurrenceRule | null, date: string, timezone: string): RepeatForm {
  return {
    preset: rule ? inferPreset(rule) : "weekly",
    ends: rule?.endLocalDate ? "date" : rule?.maxOccurrences != null ? "count" : "never",
    endLocalDate: rule?.endLocalDate ?? "",
    maxOccurrences: rule?.maxOccurrences ?? 1,
    startsLocalDate: rule?.startsLocalDate ?? date,
    useTime: rule?.localTime != null,
    localTime: rule?.localTime ?? "",
    timezone: rule?.timezone ?? timezone,
    interval: rule?.intervalCount ?? 1,
    unit: rule?.unit ?? "week",
    weekdayMask: rule?.weekdayMask || 1,
    monthPattern: rule && rule.monthWeekdayOrdinal != null ? "ordinal"
      : rule && rule.monthDay === null ? "weekdays" : "date",
    monthDay: rule?.monthDay ?? dateMonthDay(rule?.startsLocalDate ?? date) ?? 1,
    monthWeekdayOrdinal: rule?.monthWeekdayOrdinal ?? 2,
    ordinalWeekdayBit: rule && rule.monthWeekdayOrdinal != null ? rule.weekdayMask
      : dateWeekdayBit(rule?.startsLocalDate ?? date) || 64,
  };
}

function scheduleFromDraft(
  localDate: string,
  useTime: boolean,
  localTime: string,
  timezone: string,
): TaskSchedule | null {
  if (!localDate) return { kind: "none" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) return null;
  if (!useTime) return { kind: "date_only", local_date: localDate };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(localTime) || !timezone.trim()) return null;
  return {
    kind: "local_datetime",
    local_date: localDate,
    local_time: localTime,
    timezone,
  };
}

function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.hasAttribute("hidden"));
}

export function TaskScheduleDialog({
  taskId,
  listId,
  taskTitle,
  displayTimezone,
  presentation = "modal",
  routineRuleId,
  onClose,
  onCommitted,
}: Props) {
  const inline = presentation === "inline";
  const routineOnly = Boolean(routineRuleId);
  const titleId = routineOnly ? "routine-editor-title" : "task-schedule-dialog-title";
  const repeatId = routineOnly ? "routine-repeat-title" : "task-recurrence-section-title";
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [snapshot, setSnapshot] = useState<TaskScheduleEditorSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const operationRef = useRef(false);
  const committedRef = useRef(false);
  const [committed, setCommitted] = useState(false);
  const [calendarStep, setCalendarStep] = useState<"date" | "details">("date");
  const [returnToDetails, setReturnToDetails] = useState(false);
  const calendarButton = useRef<HTMLButtonElement>(null);
  const repeatButton = useRef<HTMLButtonElement>(null);
  const [repeatOpen, setRepeatOpen] = useState(!inline || routineOnly);
  const [todayLocalDate, setTodayLocalDate] = useState<string | null>(null);
  // Destructive intent is deliberately local and must be reconfirmed after
  // navigation or reload. It is not part of either shared draft form.
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [deleteExisting, setDeleteExisting] = useState(false);
  const generatedOccurrence = snapshot?.recurrenceParentTaskId != null;
  const existingRule = snapshot?.recurrence ?? null;
  const deadlineInitial = scheduleDraft(snapshot?.deadline ?? { kind: "none" });
  const scheduleInitial = scheduleDraft(snapshot?.schedule ?? { kind: "none" });
  const scheduleForm = useScheduleFormDraft<ScheduleForm>(
    snapshot ? { taskId, listId, field: "schedule", base: JSON.stringify({
      schedule: snapshot.schedule, reminders: snapshot.reminders ?? [], parentTaskId: snapshot.recurrenceParentTaskId,
      autoMoveDoDate: snapshot.autoMoveDoDate ?? true, deadline: snapshot.deadline ?? { kind: "none" },
    }) } : null,
    { ...scheduleInitial, reminders: snapshot?.reminders ?? [], deadlineDate: deadlineInitial.localDate, deadlineTime: deadlineInitial.localTime,
      deadlineZone: deadlineInitial.timezone || displayTimezone, autoMoveDoDate: snapshot?.autoMoveDoDate ?? true, timezone: scheduleInitial.timezone || displayTimezone }, isScheduleForm, !inline || routineOnly,
  );
  const { localDate: scheduleLocalDate, useTime: scheduleUseTime, localTime: scheduleLocalTime, timezone: scheduleTimezone } = scheduleForm.form;
  const { deadlineDate, deadlineTime, deadlineZone } = scheduleForm.form;
  const dates = useMemo(() => ({
    schedule: scheduleFromDraft(scheduleLocalDate.trim(), scheduleUseTime, scheduleLocalTime.trim(), scheduleTimezone),
    deadline: scheduleFromDraft(deadlineDate, Boolean(deadlineTime), deadlineTime, deadlineZone),
    displayTimezone,
  }), [scheduleLocalDate, scheduleUseTime, scheduleLocalTime, scheduleTimezone,
    deadlineDate, deadlineTime, deadlineZone, displayTimezone]);
  const [preview, setPreview] = useState<{ input: typeof dates; warning: boolean; error?: string } | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const checkDeadline = !routineOnly && dates.deadline !== null && dates.deadline.kind !== "none" && dates.schedule !== null;
  useEffect(() => {
    if (!checkDeadline || !dates.schedule || !dates.deadline) return;
    let disposed = false;
    void previewBoardTaskDates(dates.schedule, dates.deadline, dates.displayTimezone)
      .then(warning => { if (!disposed) setPreview({ input: dates, warning }); })
      .catch((failure: unknown) => {
        if (!disposed) setPreview({ input: dates, warning: false, error: formatInvokeError(failure) });
      });
    return () => { disposed = true; };
  }, [dates, checkDeadline, previewAttempt]);
  const previewReady = !checkDeadline || (preview?.input === dates && !preview.error);
  const repeatForm = useScheduleFormDraft<RepeatForm>(
    snapshot && !generatedOccurrence ? { taskId, listId, field: "recurrence", base: JSON.stringify({
      ruleId: existingRule?.id ?? null, updatedAt: existingRule?.updatedAt ?? null,
    }) } : null,
    repeatDefaults(existingRule, scheduleLocalDate, displayTimezone), isRepeatForm, !inline,
  );
  const { preset, startsLocalDate, useTime: recurrenceUseTime, localTime: recurrenceLocalTime,
    ends, endLocalDate, maxOccurrences,
    timezone: recurrenceTimezone, interval: customInterval, unit: customUnit, weekdayMask: customWeekdayMask,
    monthPattern: customMonthPattern, monthDay: customMonthDay, monthWeekdayOrdinal: customMonthWeekdayOrdinal,
    ordinalWeekdayBit: customOrdinalWeekdayBit } = repeatForm.form;
  const setScheduleLocalDate = (value: string) => scheduleForm.set("localDate", value);
  const setScheduleUseTime = (value: boolean) => scheduleForm.set("useTime", value);
  const setScheduleLocalTime = (value: string | ((current: string) => string)) => scheduleForm.set("localTime", value);
  const setScheduleTimezone = (value: string) => scheduleForm.set("timezone", value);
  const setPreset = (value: RecurrencePreset) => repeatForm.set("preset", value);
  const setStartsLocalDate = (value: string) => repeatForm.set("startsLocalDate", value);
  const setRecurrenceUseTime = (value: boolean) => repeatForm.set("useTime", value);
  const setRecurrenceLocalTime = (value: string) => repeatForm.set("localTime", value);
  const setCustomInterval = (value: number) => repeatForm.set("interval", value);
  const setCustomUnit = (value: RecurrenceUnit) => repeatForm.set("unit", value);
  const setCustomWeekdayMask = (value: number | ((current: number) => number)) => repeatForm.set("weekdayMask", value);
  const setCustomMonthPattern = (value: MonthPattern) => repeatForm.set("monthPattern", value);
  const setCustomMonthDay = (value: number) => repeatForm.set("monthDay", value);
  const setCustomMonthWeekdayOrdinal = (value: number) => repeatForm.set("monthWeekdayOrdinal", value);
  const setCustomOrdinalWeekdayBit = (value: number) => repeatForm.set("ordinalWeekdayBit", value);
  const draftReady = scheduleForm.ready && (generatedOccurrence || repeatForm.ready);
  const draftsBusy = scheduleForm.busy || repeatForm.busy;
  const draftError = scheduleForm.error || (!generatedOccurrence ? repeatForm.error : null);
  const scheduleConflict = scheduleForm.conflict;
  const repeatConflict = !generatedOccurrence && repeatForm.conflict;

  useEffect(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    return () => { if (!inline) openerRef.current?.focus(); };
  }, []);

  useEffect(() => {
    let disposed = false;
    setSnapshot(null);
    setLoadError(null);
    setMutationError(null);
    setTodayLocalDate(null);
    void resolveTaskScheduleShortcut({ kind: "today" }, displayTimezone)
      .then((resolved) => {
        if (!disposed && resolved.kind === "date_only") setTodayLocalDate(resolved.local_date);
      })
      .catch(() => { /* Today marker is optional; scheduling remains usable. */ });
    void getTaskScheduleEditor(taskId, listId)
      .then((value) => {
        if (disposed) return;
        if (value.taskId !== taskId || value.listId !== listId || (routineRuleId && value.recurrence?.id !== routineRuleId)) {
          setLoadError("Schedule details no longer match this task.");
          return;
        }
        setSnapshot(value);
        setCalendarStep(!inline && value.schedule.kind === "none" && value.recurrence === null ? "date" : "details");
        setRepeatOpen(!inline || routineOnly);
        setReturnToDetails(false);
        scheduleForm.resetLocal();
        repeatForm.resetLocal();
        setReplaceExisting(false);
        setDeleteExisting(false);
      })
      .catch((failure: unknown) => {
        if (!disposed) setLoadError(formatInvokeError(failure));
      });
    return () => {
      disposed = true;
    };
  }, [displayTimezone, listId, taskId, loadAttempt, inline, routineRuleId]);

  useEffect(() => {
    if (!inline || !snapshot) return;
    let disposed = false;
    let generation = 0;
    let unlisten: (() => void) | undefined;
    const refresh = () => {
      if (operationRef.current || committedRef.current) return;
      const request = ++generation;
      setReplaceExisting(false);
      setDeleteExisting(false);
      void getTaskScheduleEditor(taskId, listId).then(next => {
        if (disposed || request !== generation || operationRef.current || committedRef.current) return;
        if (next.taskId !== taskId || next.listId !== listId || (routineRuleId && next.recurrence?.id !== routineRuleId)) {
          setMutationError("Schedule details no longer match this task.");
          return;
        }
        setReplaceExisting(false);
        setDeleteExisting(false);
        setSnapshot(next);
        scheduleForm.refresh();
        repeatForm.refresh();
      }).catch(failure => {
        if (!disposed && request === generation && !operationRef.current) setMutationError(formatInvokeError(failure));
      });
    };
    window.addEventListener("focus", refresh);
    void listenForBoardInvalidation(refresh).then(stop => {
      if (disposed) stop(); else unlisten = stop;
    }).catch(() => { /* Window focus and explicit reload remain available. */ });
    return () => {
      disposed = true;
      window.removeEventListener("focus", refresh);
      unlisten?.();
    };
  }, [inline, taskId, listId, Boolean(snapshot), routineRuleId]);

  const recurrenceEnabled = !generatedOccurrence;
  const dateLabels = recurrencePresetLabels(startsLocalDate || scheduleLocalDate);
  const ruleSummary = recurrenceSummary({
    preset,
    startDate: startsLocalDate || scheduleLocalDate,
    interval: customInterval,
    unit: customUnit,
    weekdayMask: customMonthPattern === "ordinal" && customUnit === "month"
      ? customOrdinalWeekdayBit
      : customWeekdayMask,
    monthPattern: customMonthPattern,
    monthDay: customMonthDay,
    monthWeekdayOrdinal: customMonthWeekdayOrdinal,
  });

  const scheduleDescription = useMemo(() => {
    if (!scheduleLocalDate) return "Unscheduled";
    try {
      const visibleDate = formatVisibleDate(scheduleLocalDate);
      if (!scheduleUseTime) return visibleDate;
      if (!scheduleLocalTime) return `${visibleDate} · ${scheduleTimezone}`;
      return `${formatVisibleDateTime(scheduleLocalDate, scheduleLocalTime)} · ${scheduleTimezone}`;
    } catch {
      if (!scheduleUseTime) return scheduleLocalDate;
      return `${scheduleLocalDate} at ${scheduleLocalTime || "—"} · ${scheduleTimezone}`;
    }
  }, [scheduleLocalDate, scheduleLocalTime, scheduleTimezone, scheduleUseTime]);

  const { hour: clockHour12, minute: clockMinute, ampm: clockMeridiem } = clockTime12(scheduleLocalTime);

  const updateInlineTime = (hour12: number, minute: number, ampm: string) => {
    setScheduleLocalTime(clockTime24(hour12, minute, ampm) ?? "");
  };

  const finishCommitted = async (message: string, warning?: string | null) => {
    committedRef.current = true;
    setCommitted(true);
    try {
      await onCommitted(taskId, message, warning);
    } catch (failure: unknown) {
      setMutationError("The change was saved, but the view could not refresh. " + formatInvokeError(failure));
    }
  };

  const applyShortcut = async (shortcut: ScheduleShortcut) => {
    if (!scheduleForm.ready || pending || operationRef.current || committedRef.current) return;
    operationRef.current = true;
    setPending(true);
    setMutationError(null);
    try {
      const schedule = await resolveTaskScheduleShortcut(shortcut, displayTimezone);
      const draft = scheduleDraft(schedule);
      setScheduleLocalDate(draft.localDate);
      setScheduleUseTime(draft.useTime);
      setScheduleLocalTime(draft.localTime);
      setScheduleTimezone(draft.timezone || displayTimezone);
    } catch (failure: unknown) {
      setMutationError(formatInvokeError(failure));
    } finally {
      operationRef.current = false;
      setPending(false);
    }
  };

  const saveSchedule = async () => {
    if (!snapshot || !scheduleForm.ready || scheduleForm.conflict || scheduleForm.error
      || pending || operationRef.current || committedRef.current) return;
    const { schedule, deadline } = dates;
    if (!previewReady || reminderError(scheduleForm.form.reminders)) return;
    if (!schedule || !deadline) {
      setMutationError("Choose a valid local date and optional 24-hour local time.");
      return;
    }
    operationRef.current = true;
    setPending(true);
    setMutationError(null);
    try {
      const movement = { expected: snapshot.autoMoveDoDate ?? true, enabled: scheduleForm.form.autoMoveDoDate };
      const details = { movement, expectedReminders: snapshot.reminders ?? [], reminders: scheduleForm.form.reminders,
        expectedDeadline: snapshot.deadline ?? { kind: "none" as const }, deadline };
      const staged = await scheduleForm.prepare({ kind: "schedule", schedule, details });
      if (!staged) return;
      await updateTaskSchedule({
        taskId,
        listId,
        expectedSchedule: snapshot.schedule,
        details,
        schedule,
        draftRevision: staged.revision,
      });
      staged.committed();
      await finishCommitted(schedule.kind === "none" && deadline.kind === "none" && !details.reminders.length ? "Task schedule cleared." : "Task schedule saved.");
    } catch (failure: unknown) {
      setMutationError(formatInvokeError(failure));
      scheduleForm.refresh();
    } finally {
      operationRef.current = false;
      setPending(false);
    }
  };

  const ensureRecurrenceStartDate = async (): Promise<string | null> => {
    if (startsLocalDate) return startsLocalDate;
    try {
      const today = await resolveTaskScheduleShortcut({ kind: "today" }, displayTimezone);
      if (today.kind !== "date_only") return null;
      setStartsLocalDate(today.local_date);
      return today.local_date;
    } catch (failure: unknown) {
      setMutationError(formatInvokeError(failure));
      return null;
    }
  };

  const recurrenceDraft = (startDate: string): RecurrenceDraft | null => {
    if (preset === "none") return null;
    if (!validCalendarDate(startDate)) return null;
    const timed = recurrenceUseTime;
    if (timed && !/^([01]\d|2[0-3]):[0-5]\d$/.test(recurrenceLocalTime)) return null;
    const timeFields = timed
      ? { localTime: recurrenceLocalTime, timezone: recurrenceTimezone }
      : { localTime: null, timezone: null };

    if (preset === "daily") {
      return { intervalCount: 1, unit: "day", weekdayMask: 0, monthDay: null, startsLocalDate: startDate, replaceExisting: existingRule ? replaceExisting : false, ...timeFields };
    }
    if (preset === "weekdays") {
      return { intervalCount: 1, unit: "week", weekdayMask: WEEKDAY_MASK, monthDay: null, startsLocalDate: startDate, replaceExisting: existingRule ? replaceExisting : false, ...timeFields };
    }
    if (preset === "weekly") {
      const weekdayMask = dateWeekdayBit(startDate);
      if (!weekdayMask) return null;
      return { intervalCount: 1, unit: "week", weekdayMask, monthDay: null, startsLocalDate: startDate, replaceExisting: existingRule ? replaceExisting : false, ...timeFields };
    }
    if (preset === "monthly") {
      const monthDay = dateMonthDay(startDate);
      if (!monthDay) return null;
      return { intervalCount: 1, unit: "month", weekdayMask: 0, monthDay, startsLocalDate: startDate, replaceExisting: existingRule ? replaceExisting : false, ...timeFields };
    }

    if (!Number.isInteger(customInterval) || customInterval < 1 || customInterval > 365) return null;
    const intervalCount = customInterval;
    if (preset === "completion") {
      return {
        intervalCount, unit: customUnit, startsLocalDate: startDate,
        weekdayMask: customUnit === "week" ? dateWeekdayBit(startDate) : 0,
        monthDay: customUnit === "month" ? dateMonthDay(startDate) : null,
        replaceExisting: Boolean(existingRule && replaceExisting), ...timeFields,
      };
    }
    if (customUnit === "week") {
      if (customWeekdayMask < 1 || customWeekdayMask > 127) return null;
      return { intervalCount, unit: "week", weekdayMask: customWeekdayMask, monthDay: null, startsLocalDate: startDate, replaceExisting: existingRule ? replaceExisting : false, ...timeFields };
    }
    if (customUnit === "month") {
      if (customMonthPattern === "ordinal") {
        if (!Number.isInteger(customMonthWeekdayOrdinal)
          || customMonthWeekdayOrdinal < 1
          || customMonthWeekdayOrdinal > 5
          || customOrdinalWeekdayBit < 1
          || customOrdinalWeekdayBit > 64
          || (customOrdinalWeekdayBit & (customOrdinalWeekdayBit - 1)) !== 0) return null;
        return { intervalCount, unit: "month", weekdayMask: customOrdinalWeekdayBit, monthDay: null,
          monthWeekdayOrdinal: customMonthWeekdayOrdinal, startsLocalDate: startDate,
          replaceExisting: existingRule ? replaceExisting : false, ...timeFields };
      }
      if (customMonthPattern === "weekdays") {
        if (customWeekdayMask < 1 || customWeekdayMask > 127) return null;
        return { intervalCount, unit: "month", weekdayMask: customWeekdayMask, monthDay: null, startsLocalDate: startDate, replaceExisting: existingRule ? replaceExisting : false, ...timeFields };
      }
      if (customMonthDay < 1 || customMonthDay > 31) return null;
      return { intervalCount, unit: "month", weekdayMask: 0, monthDay: customMonthDay, startsLocalDate: startDate, replaceExisting: existingRule ? replaceExisting : false, ...timeFields };
    }
    return { intervalCount, unit: customUnit, weekdayMask: 0, monthDay: null, startsLocalDate: startDate, replaceExisting: existingRule ? replaceExisting : false, ...timeFields };
  };

  const saveRecurrence = async () => {
    if (!snapshot || !repeatForm.ready || repeatForm.conflict || repeatForm.error
      || pending || !recurrenceEnabled || operationRef.current || committedRef.current) return;
    operationRef.current = true;
    setPending(true);
    setMutationError(null);
    try {

    if (existingRule && preset === "none") {
      try {
        const staged = await repeatForm.prepare({ kind: "remove", deleteExistingTasks: deleteExisting });
        if (!staged) return;
        const result = await removeTaskRecurrence({
          taskId,
          listId,
          expectedRuleId: existingRule.id,
          expectedRuleUpdatedAt: existingRule.updatedAt,
          deleteExistingTasks: deleteExisting,
          draftRevision: staged.revision,
        });
        staged.committed();
        const protectedMessage = deleteExisting && result.preservedExistingCount > 0
          ? ` ${result.preservedExistingCount} customized, completed, archived, or history-bearing task${result.preservedExistingCount === 1 ? "" : "s"} were preserved as independent tasks.`
          : "";
        await finishCommitted(
          deleteExisting
            ? `Recurrence removed; ${result.removedExistingCount} untouched generated task${result.removedExistingCount === 1 ? "" : "s"} deleted.${protectedMessage}`
            : `Recurrence removed; ${result.preservedExistingCount} existing task${result.preservedExistingCount === 1 ? "" : "s"} remain independent.`,
        );
      } catch (failure: unknown) {
        setMutationError(formatInvokeError(failure));
        setDeleteExisting(false);
        repeatForm.refresh();
      }
      return;
    }

    const startDate = await ensureRecurrenceStartDate();
    if (!startDate) {
      setMutationError((current) => current ?? "Choose a recurrence start date.");
      return;
    }
    const recurrence = recurrenceDraft(startDate);
    if (!recurrence) {
      setMutationError("Choose a valid recurrence interval, pattern, start date and optional local time.");
      return;
    }
    try {
      const ending = recurrenceEnding(repeatForm.form, startDate);
      if (!ending) {
        setMutationError(ends === "date" ? "Choose an end date on or after the start." : "Choose a positive whole number of occurrences.");
        return;
      }
      const submitted = { ...recurrence, ...ending, fromCompletion: preset === "completion", monthWeekdayOrdinal: recurrence.monthWeekdayOrdinal ?? null };
      const staged = await repeatForm.prepare({ kind: "recurrence", recurrence: submitted }, { startsLocalDate: startDate });
      if (!staged) return;
      const result = await saveTaskRecurrence({
        taskId,
        listId,
        expectedRuleId: existingRule?.id ?? null,
        expectedRuleUpdatedAt: existingRule?.updatedAt ?? null,
        recurrence: submitted,
        draftRevision: staged.revision,
      });
      staged.committed();
      await finishCommitted(
        existingRule ? "Task recurrence saved." : "Task recurrence created.",
        result.materializationWarning,
      );
    } catch (failure: unknown) {
      setMutationError(formatInvokeError(failure));
      setReplaceExisting(false);
      repeatForm.refresh();
    }
    } finally {
      operationRef.current = false;
      setPending(false);
    }
  };

  const discardAndClose = async () => {
    if (pending || operationRef.current || draftsBusy) return;
    if (!inline || !snapshot || committedRef.current) { onClose(); return; }
    operationRef.current = true;
    setPending(true);
    setMutationError(null);
    try {
      const dateDiscarded = await scheduleForm.discard();
      const repeatDiscarded = generatedOccurrence || await repeatForm.discard();
      if (dateDiscarded && repeatDiscarded) onClose();
      else setMutationError("Could not discard all drafts. Reload and review before retrying.");
    } finally { operationRef.current = false; setPending(false); }
  };

  const reloadDrafts = () => {
    setReplaceExisting(false);
    setDeleteExisting(false);
    scheduleForm.refresh();
    repeatForm.refresh();
    setLoadAttempt(attempt => attempt + 1);
  };

  const closePreservingDrafts = () => {
    if (!pending && !operationRef.current && !draftsBusy) onClose();
  };

  const handleDialogKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!pending && !operationRef.current && !draftsBusy) {
        if (inline && calendarStep === "date" && returnToDetails) {
          setReturnToDetails(false);
          setCalendarStep("details");
          calendarButton.current?.focus();
        } else if (inline && repeatOpen && !routineOnly) {
          setRepeatOpen(false);
          repeatButton.current?.focus();
        } else closePreservingDrafts();
      }
      return;
    }
    if (inline || event.key !== "Tab" || !dialogRef.current) return;

    const focusable = focusableElements(dialogRef.current);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className={inline ? "task-schedule-inline" : "task-schedule-dialog__backdrop"}
      data-task-schedule-dialog="true"
      data-task-schedule-presentation={presentation}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (!inline && event.target === event.currentTarget) closePreservingDrafts();
      }}
    >
      <section
        ref={dialogRef}
        className={inline ? "task-schedule-dialog task-schedule-dialog--inline" : "task-schedule-dialog motion-overlay"}
        role={inline ? "region" : "dialog"}
        aria-modal={inline ? undefined : true}
        aria-labelledby={titleId}
        data-task-schedule-state={snapshot ? "ready" : loadError ? "error" : "loading"}
        onKeyDown={handleDialogKeyDown}
      >
        <header className="task-schedule-dialog__header">
          <div>
            <p className="type-metadata">{routineOnly ? "Edit routine" : "Schedule / Repeat"}</p>
            <h2 id={titleId} className="type-section-title">{taskTitle}</h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="task-schedule-dialog__close motion-interactive"
            aria-label="Close scheduling editor"
            data-task-schedule-control="close"
            disabled={pending || draftsBusy}
            onClick={closePreservingDrafts}
          >
            <ActionIcon name="close" />
          </button>
        </header>

        {loadError ? (
          <div className="task-schedule-dialog__error type-metadata" role="alert">
            <span>Schedule could not be loaded. {loadError}</span>
            <button type="button" className="task-schedule-dialog__cancel motion-interactive"
              data-task-schedule-control="retry-load"
              onClick={() => {
                setLoadError(null);
                setSnapshot(null);
                setLoadAttempt((attempt) => attempt + 1);
              }}>
              Retry loading schedule
            </button>
          </div>
        ) : null}
        {!snapshot && !loadError ? <div className="task-schedule-dialog__loading type-metadata">Loading schedule…</div> : null}

        {snapshot && !draftReady && !draftError ? <div className="task-schedule-dialog__loading type-metadata" role="status">Loading shared drafts…</div> : null}
        {snapshot && (draftError || scheduleConflict || repeatConflict) ? (
          <div className="task-schedule-dialog__error type-metadata" role="alert">
            <span>{draftError ?? "The saved schedule or shared draft changed. Review it before saving."}</span>
            {draftError ? <button type="button" disabled={pending || draftsBusy} onClick={reloadDrafts}>Reload details and drafts</button> : null}
            {scheduleConflict && !scheduleForm.error ? <button type="button" disabled={pending || draftsBusy || !scheduleForm.ready}
              onClick={scheduleForm.keep}>Keep date draft</button> : null}
            {repeatConflict && !repeatForm.error ? <button type="button" disabled={pending || draftsBusy || !repeatForm.ready}
              onClick={() => { setReplaceExisting(false); setDeleteExisting(false); repeatForm.keep(); }}>Keep repeat draft</button> : null}
          </div>
        ) : null}
        {snapshot && draftReady ? (
          <div className="task-schedule-dialog__content">
            {mutationError ? <div className="task-schedule-dialog__error type-metadata" role="alert">{mutationError}</div> : null}

            {!routineOnly && (inline || calendarStep === "date") && (
              <section className="task-schedule-dialog__calendar-step" aria-label="Pick a schedule date">
                <div className="task-schedule-dialog__shortcuts" aria-label="Schedule shortcuts">
                {([
                  [{ kind: "today" }, "Today"],
                  [{ kind: "later_today" }, "Later today"],
                  [{ kind: "tomorrow" }, "Tomorrow"],
                  [{ kind: "next_week" }, "Next week"],
                ] as Array<[ScheduleShortcut, string]>).map(([shortcut, label]) => (
                  <button
                    key={shortcut.kind}
                    type="button"
                    className="task-schedule-dialog__shortcut motion-interactive"
                    data-task-schedule-shortcut={shortcut.kind}
                    disabled={pending}
                    onClick={() => void applyShortcut(shortcut)}
                  >
                    {label}
                  </button>
                ))}
              </div>

                {inline && <button type="button" ref={calendarButton}
                  className="task-schedule-dialog__text-action motion-interactive"
                  data-task-schedule-control="pick-date" disabled={pending}
                  aria-expanded={calendarStep === "date"}
                  onClick={() => {
                    setReturnToDetails(calendarStep !== "date");
                    setCalendarStep(calendarStep === "date" ? "details" : "date");
                  }}>{calendarStep === "date" ? "Hide calendar" : "Pick date"}</button>}
                {calendarStep === "date" && <ScheduleCalendarStep
                  selectedDate={scheduleLocalDate}
                  todayDate={todayLocalDate}
                  disabled={pending}
                  onSelect={(localDate) => {
                    setScheduleLocalDate(localDate);
                    if (inline) {
                      setCalendarStep("details");
                      setReturnToDetails(false);
                      calendarButton.current?.focus();
                    }
                  }}
                />}
              </section>
            )}
            {(inline || calendarStep === "details") && (
              <>
                {!inline && <button
                  type="button"
                  className="task-schedule-dialog__pick-date motion-interactive"
                  data-task-schedule-control="pick-date"
                  disabled={pending}
                  onClick={() => { setReturnToDetails(true); setCalendarStep("date"); }}
                ><ActionIcon name="chevron-left" /> PICK DATE</button>}
            {!routineOnly && <section className="task-schedule-dialog__section" aria-labelledby="task-schedule-section-title">
              <div className="task-schedule-dialog__section-heading">
                <div>
                  <h3 id="task-schedule-section-title">Do Date</h3>
                  <p className="type-metadata">{scheduleDescription}</p>
                </div>
                <button
                  type="button"
                  className="task-schedule-dialog__text-action motion-interactive"
                  data-task-schedule-control="clear"
                  disabled={pending}
                  onClick={() => {
                    setScheduleLocalDate("");
                    setScheduleUseTime(false);
                    setScheduleLocalTime("");
                  }}
                >
                  Unscheduled
                </button>
              </div>


              <div className="task-schedule-dialog__date-summary" data-task-schedule-details="true">
                <strong>{scheduleDescription}</strong>
              </div>
              <div className="task-schedule-dialog__time-row">
                <label className="task-schedule-dialog__check type-metadata">
                  <input type="checkbox" data-task-schedule-control="auto-move"
                    checked={scheduleForm.form.autoMoveDoDate}
                    disabled={pending || !scheduleLocalDate || committed || draftsBusy || scheduleConflict}
                    onChange={(event) => scheduleForm.set("autoMoveDoDate", event.target.checked)} />
                  Move automatically by Do Date
                </label>
              </div>
              <div className="task-schedule-dialog__time-row">
                <span className="type-metadata">Add Time</span>
                <button
                  type="button"
                  className="task-schedule-dialog__text-action motion-interactive"
                  data-task-schedule-control="time-toggle"
                  disabled={pending || !scheduleLocalDate}
                  onClick={() => {
                    if (scheduleUseTime) {
                      setScheduleUseTime(false);
                      setScheduleLocalTime("");
                    } else {
                      setScheduleLocalTime((value) => value || "09:00");
                      setScheduleUseTime(true);
                    }
                  }}
                >
                  {scheduleUseTime ? <><ActionIcon name="close" /> REMOVE</> : <><ActionIcon name="plus" /> ADD</>}
                </button>
              </div>
              {scheduleUseTime ? (
                <div className="task-schedule-dialog__inline-time" aria-label="Local time in hours minutes and AM or PM">
                  <label>
                    <span className="type-metadata">Hour</span>
                    <select
                      data-task-schedule-control="time"
                      aria-label="Schedule hour"
                      value={clockHour12}
                      disabled={pending}
                      onChange={(event) => updateInlineTime(Number(event.target.value), clockMinute, clockMeridiem)}
                    >
                      {Array.from({ length: 12 }, (_, index) => index + 1).map((hour) => (
                        <option key={hour} value={hour}>{String(hour).padStart(2, "0")}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="type-metadata">Minute</span>
                    <select
                      aria-label="Schedule minute"
                      value={clockMinute}
                      disabled={pending}
                      onChange={(event) => updateInlineTime(clockHour12, Number(event.target.value), clockMeridiem)}
                    >
                      {Array.from({ length: 60 }, (_, minute) => minute).map((minute) => (
                        <option key={minute} value={minute}>{String(minute).padStart(2, "0")}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="type-metadata">AM / PM</span>
                    <select
                      aria-label="Schedule AM or PM"
                      value={clockMeridiem}
                      disabled={pending}
                      onChange={(event) => updateInlineTime(clockHour12, clockMinute, event.target.value)}
                    >
                      <option value="AM">AM</option>
                      <option value="PM">PM</option>
                    </select>
                  </label>
                </div>
              ) : null}
              <p className="task-schedule-dialog__timezone type-metadata">
                Tasks with a time use {scheduleTimezone || displayTimezone}. Tasks without a time stay on the calendar day you select.
              </p>

              <fieldset className="task-schedule-dialog__deadline" disabled={pending || committed || draftsBusy || scheduleConflict}>
                <legend>Deadline</legend>
                <label>Date
                  <input type="date" value={deadlineDate} data-task-schedule-control="deadline"
                    onChange={event => {
                      scheduleForm.set("deadlineDate", event.target.value);
                      if (!event.target.value) scheduleForm.set("deadlineTime", "");
                    }} />
                </label>
                {deadlineDate && <>
                  <label>Time (optional)
                    <input type="time" step="60" value={deadlineTime} data-task-schedule-control="deadline-time"
                      onChange={event => scheduleForm.set("deadlineTime", event.target.value)} />
                  </label>
                  <span className="type-metadata">{deadlineTime ? deadlineZone : "End of day · " + displayTimezone}</span>
                  <button type="button" className="task-schedule-dialog__text-action" onClick={() => {
                    scheduleForm.set("deadlineDate", "");
                    scheduleForm.set("deadlineTime", "");
                    scheduleForm.set("deadlineZone", displayTimezone);
                  }}>Remove deadline</button>
                </>}
              </fieldset>
              <TaskAlertsEditor key={taskId} rows={scheduleForm.form.reminders} zone={displayTimezone}
                doDate={scheduleLocalDate} deadline={deadlineDate}
                disabled={pending || committed || draftsBusy || scheduleConflict}
                onChange={rows => scheduleForm.set("reminders", rows)} />
              {checkDeadline && preview?.input === dates && (preview.error
                ? <p className="task-schedule-dialog__error type-metadata" role="alert">
                    {preview.error} <button type="button" onClick={() => {
                      setPreview(null);
                      setPreviewAttempt(attempt => attempt + 1);
                    }}>Retry date check</button>
                  </p>
                : preview.warning && <p role="status" className="task-schedule-dialog__warning type-metadata">
                    The Do Date is after the deadline. Saving keeps both dates.
                  </p>)}
              <div className="task-schedule-dialog__section-actions">
                <button
                  type="button"
                  className="task-schedule-dialog__primary motion-interactive"
                  data-task-schedule-control="save-schedule"
                  disabled={pending || !previewReady || Boolean(reminderError(scheduleForm.form.reminders)) || committed || draftsBusy || scheduleConflict || Boolean(scheduleForm.error)}
                  onClick={() => void saveSchedule()}
                >
                  Save schedule
                </button>
              </div>
            </section>}

            <section className="task-schedule-dialog__section" aria-labelledby={repeatId}>
              <div className="task-schedule-dialog__section-heading">
                <div>
                  <h3 id={repeatId}>{inline && !routineOnly ? (
                    <button type="button" ref={repeatButton} aria-expanded={repeatOpen}
                      className="task-schedule-dialog__text-action motion-interactive"
                      data-task-recurrence-control="expand" disabled={pending}
                      onClick={() => setRepeatOpen(value => !value)}>
                      {repeatOpen ? "Hide repeat options" : existingRule ? "Repeat · Edit rule" : "Repeat"}
                    </button>
                  ) : "Repeat"}</h3>
                  {repeatOpen && <p className="type-metadata">
                    {generatedOccurrence
                      ? "This date is part of a repeating task. You can reschedule this occurrence without changing the repeat rule."
                      : existingRule
                        ? "Changes apply to future occurrences. Edited tasks and tasks with recorded history are kept."
                        : "Choose how often to repeat this task. Upcoming copies will be added as their dates approach."}
                  </p>}
                </div>
              </div>

              {repeatOpen && !generatedOccurrence ? (
                <div className="task-schedule-dialog__recurrence-form">
                  <label>
                    <span className="type-metadata">Pattern</span>
                    <select
                      value={preset}
                      disabled={pending}
                      data-task-recurrence-control="preset"
                      onChange={(event) => {
                        const next = event.target.value as RecurrencePreset;
                        setPreset(next);
                        if (next !== "none") setDeleteExisting(false);
                      }}
                    >
                      {existingRule ? <option value="none">No Repeat</option> : null}
                      <option value="daily">Every day</option>
                      <option value="weekdays">Every weekday</option>
                      <option value="weekly">{dateLabels.weekly}</option>
                      <option value="monthly">{dateLabels.monthly}</option>
                      <option value="custom">Custom</option>
                      <option value="completion">After completion</option>
                    </select>
                  </label>
                  {preset !== "none" ? (
                    <label>
                      <span className="type-metadata">Starts</span>
                      <input
                        type="date"
                        value={startsLocalDate}
                        disabled={pending}
                        data-task-recurrence-control="start-date"
                        onChange={(event) => setStartsLocalDate(event.target.value)}
                      />
                    </label>
                  ) : null}

                  {preset === "custom" || preset === "completion" ? (
                    <div className="task-schedule-dialog__custom-rule">
                      <label>
                        <span className="type-metadata">{preset === "completion" ? "Wait after Done" : "Every"}</span>
                        <input
                          type="number"
                          min="1"
                          max="365"
                          value={customInterval}
                          disabled={pending}
                          data-task-recurrence-control="interval"
                          onChange={(event) => setCustomInterval(Number(event.target.value))}
                        />
                      </label>
                      <label>
                        <span className="type-metadata">Unit</span>
                        <select
                          value={customUnit}
                          disabled={pending}
                          data-task-recurrence-control="unit"
                          onChange={(event) => setCustomUnit(event.target.value as RecurrenceUnit)}
                        >
                          <option value="day">Day(s)</option>
                          <option value="week">Week(s)</option>
                          <option value="month">Month(s)</option>
                          <option value="year">Year(s)</option>
                        </select>
                      </label>

                      {preset === "custom" && customUnit === "month" ? (
                        <label>
                          <span className="type-metadata">Monthly selector</span>
                          <select
                            value={customMonthPattern}
                            disabled={pending}
                            data-task-recurrence-control="month-pattern"
                            onChange={(event) => setCustomMonthPattern(event.target.value as MonthPattern)}
                          >
                            <option value="date">Calendar date</option>
                            <option value="weekdays">Selected weekdays</option>
                            <option value="ordinal">Nth weekday of month</option>
                          </select>
                        </label>
                      ) : null}

                      {preset === "custom" && customUnit === "month" && customMonthPattern === "date" ? (
                        <label>
                          <span className="type-metadata">Day of month</span>
                          <input
                            type="number"
                            min="1"
                            max="31"
                            value={customMonthDay}
                            disabled={pending}
                            data-task-recurrence-control="month-day"
                            onChange={(event) => setCustomMonthDay(Number(event.target.value))}
                          />
                        </label>
                      ) : null}

                      {preset === "custom" && customUnit === "month" && customMonthPattern === "ordinal" ? (
                        <>
                          <label>
                            <span className="type-metadata">Week of month</span>
                            <select
                              value={customMonthWeekdayOrdinal}
                              disabled={pending}
                              data-task-recurrence-control="month-weekday-ordinal"
                              onChange={(event) => setCustomMonthWeekdayOrdinal(Number(event.target.value))}
                            >
                              <option value={1}>1st</option>
                              <option value={2}>2nd</option>
                              <option value={3}>3rd</option>
                              <option value={4}>4th</option>
                              <option value={5}>5th (months where present)</option>
                            </select>
                          </label>
                          <label>
                            <span className="type-metadata">Weekday</span>
                            <select
                              value={customOrdinalWeekdayBit}
                              disabled={pending}
                              data-task-recurrence-control="month-ordinal-weekday"
                              onChange={(event) => setCustomOrdinalWeekdayBit(Number(event.target.value))}
                            >
                              {WEEKDAYS.map((day) => (
                                <option key={day.bit} value={day.bit}>{day.name}</option>
                              ))}
                            </select>
                          </label>
                        </>
                      ) : null}

                      {preset === "custom" && (customUnit === "week" || (customUnit === "month" && customMonthPattern === "weekdays")) ? (
                        <fieldset className="task-schedule-dialog__weekdays">
                          <legend className="type-metadata">Weekdays</legend>
                          {WEEKDAYS.map((weekday) => (
                            <label key={weekday.name} title={weekday.name}>
                              <input
                                type="checkbox"
                                checked={(customWeekdayMask & weekday.bit) !== 0}
                                disabled={pending}
                                data-task-recurrence-weekday={weekday.name.toLowerCase()}
                                onChange={(event) => {
                                  setCustomWeekdayMask((current) => event.target.checked
                                    ? current | weekday.bit
                                    : current & ~weekday.bit);
                                }}
                              />
                              <span>{weekday.label}</span>
                            </label>
                          ))}
                        </fieldset>
                      ) : null}
                    </div>
                  ) : null}

                  {preset !== "none" ? (
                    <>
                      <label>
                        <span className="type-metadata">Ends</span>
                        <select value={ends} data-task-recurrence-control="ends" disabled={pending}
                          onChange={event => repeatForm.set("ends", event.target.value as RecurrenceEnding["ends"])}>
                          <option value="never">Never</option>
                          <option value="date">On date (inclusive)</option>
                          <option value="count">After a number of occurrences</option>
                        </select>
                      </label>
                      {ends === "date" && <label>
                        <span className="type-metadata">Last date</span>
                        <input type="date" disabled={pending} min={startsLocalDate} value={endLocalDate}
                          data-task-recurrence-control="end-date" onChange={event => repeatForm.set("endLocalDate", event.target.value)} />
                      </label>}
                      {ends === "count" && <label>
                        <span className="type-metadata">Occurrences</span>
                        <input type="number" disabled={pending} min={1} max={0xffffffff} step={1} value={maxOccurrences || ""}
                          data-task-recurrence-control="count" onChange={event => repeatForm.set("maxOccurrences", Number(event.target.value))} />
                      </label>}
                      <label className="task-schedule-dialog__check">
                        <input
                          type="checkbox"
                          checked={recurrenceUseTime}
                          disabled={pending}
                          data-task-recurrence-control="time-toggle"
                          onChange={(event) => setRecurrenceUseTime(event.target.checked)}
                        />
                        <span>Use a local occurrence time</span>
                      </label>
                      {recurrenceUseTime ? (
                        <label>
                          <span className="type-metadata">Occurrence time</span>
                          <input
                            type="time"
                            value={recurrenceLocalTime}
                            disabled={pending}
                            data-task-recurrence-control="time"
                            onChange={(event) => setRecurrenceLocalTime(event.target.value)}
                          />
                        </label>
                      ) : null}
                      <p className="task-schedule-dialog__timezone type-metadata">
                        {recurrenceUseTime
                          ? `Timed occurrences use ${recurrenceTimezone}.`
                          : "Date-only occurrences retain their local calendar date."}
                      </p>
                    </>
                  ) : null}

                  <p
                    className="task-schedule-dialog__rule-summary type-metadata"
                    data-task-recurrence-summary="true"
                    role="status"
                    aria-live="polite"
                  >
                    {ruleSummary}
                    {preset === "custom" && customUnit === "month" && customMonthPattern === "weekdays"
                      ? " (every selected weekday in each eligible month)"
                      : null}
                    {preset !== "none" && ends === "date" && endLocalDate && ` · through ${recurrenceDateLabel(endLocalDate)}`}
                    {preset !== "none" && ends === "count" && ` · ${maxOccurrences} occurrence${maxOccurrences === 1 ? "" : "s"}`}
                    {existingRule && !existingRule.isActive && preset !== "none" && " · Paused"}
                  </p>

                  {existingRule && preset !== "none" ? (
                    <label className="task-schedule-dialog__check task-schedule-dialog__check--consequence">
                      <input
                        type="checkbox"
                        checked={replaceExisting}
                        disabled={pending}
                        data-task-recurrence-control="replace-existing"
                        onChange={(event) => setReplaceExisting(event.target.checked)}
                      />
                      <span>Replace existing tasks ({snapshot.deleteExistingEligibleCount}) — untouched generated tasks may be regenerated; customized or history-bearing tasks are preserved.</span>
                    </label>
                  ) : null}

                  {existingRule && preset === "none" ? (
                    <label className="task-schedule-dialog__check task-schedule-dialog__check--destructive">
                      <input
                        type="checkbox"
                        checked={deleteExisting}
                        disabled={pending || snapshot.deleteExistingEligibleCount === 0}
                        data-task-recurrence-control="delete-existing"
                        onChange={(event) => setDeleteExisting(event.target.checked)}
                      />
                      <span>
                        <strong>Delete existing tasks ({snapshot.deleteExistingEligibleCount})</strong>
                        <small>
                          {snapshot.protectedExistingCount > 0
                            ? ` ${snapshot.protectedExistingCount} customized, completed, archived, or history-bearing task${snapshot.protectedExistingCount === 1 ? "" : "s"} will be kept as independent tasks.`
                            : " Only untouched generated tasks are eligible for deletion."}
                        </small>
                      </span>
                    </label>
                  ) : null}

                  <div className="task-schedule-dialog__section-actions">
                    <span />
                    <button
                      type="button"
                      className="task-schedule-dialog__primary motion-interactive"
                      data-task-recurrence-control="save"
                      disabled={pending || committed || draftsBusy || repeatConflict || Boolean(repeatForm.error)}
                      onClick={() => void saveRecurrence()}
                    >
                      {preset === "none" ? (routineOnly ? "Remove recurrence" : "Schedule") : existingRule ? "Save recurrence" : "Create recurrence"}
                    </button>
                  </div>
                </div>
              ) : null}
            </section>
              </>
            )}
          </div>
        ) : null}

        <footer className="task-schedule-dialog__footer">
          <button
            type="button"
            className="task-schedule-dialog__cancel motion-interactive"
            disabled={pending || draftsBusy}
            onClick={() => void discardAndClose()}
          >
            {routineOnly ? "Discard repeat draft" : inline ? "Cancel and discard drafts" : "Cancel"}
          </button>
          {!inline && snapshot && draftReady && calendarStep === "date" ? (
            <button
              type="button"
              className="task-schedule-dialog__primary motion-interactive"
              data-task-schedule-control="next"
              disabled={pending || !validCalendarDate(scheduleLocalDate)}
              onClick={() => {
                setReturnToDetails(false);
                setCalendarStep("details");
              }}
            >Next</button>
          ) : null}
        </footer>
      </section>
    </div>
  );
}
