// Format only after aggregation. IPC duration strings can exceed Number.MAX_SAFE_INTEGER.
export function formatTaskDuration(rawSeconds: string, compact = false): string {
  if (!/^\d+$/.test(rawSeconds)) return "—";
  const seconds = BigInt(rawSeconds);
  const totalMinutes = seconds / 60n;
  const hours = totalMinutes / 60n;
  const minutes = totalMinutes % 60n;
  const hourUnit = compact ? "h" : "hr";
  const minuteUnit = compact ? "m" : "min";
  if (seconds > 0n && totalMinutes === 0n) return `<1${minuteUnit}`;
  if (hours === 0n) return `${minutes}${minuteUnit}`;
  if (minutes === 0n) return `${hours}${hourUnit}`;
  return `${hours}${hourUnit} ${minutes}${minuteUnit}`;
}

export function formatExactDuration(rawSeconds: string | null): string {
  if (rawSeconds === null || !/^\d+$/.test(rawSeconds)) return "—";
  const seconds = BigInt(rawSeconds);
  return [seconds / 3_600n, (seconds / 60n) % 60n, seconds % 60n]
    .map((field) => field.toString().padStart(2, "0")).join(":");
}
