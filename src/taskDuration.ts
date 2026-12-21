// Match Focus for elapsed task summaries. Estimates and report aggregates
// have separate rounding rules. Keep the persisted integer exact.
export function formatTaskDuration(rawSeconds: string, compact = false): string {
  if (!/^\d+$/.test(rawSeconds)) return "—";
  const seconds = BigInt(rawSeconds);
  const totalMinutes = seconds > 0n && seconds < 30n ? 1n : (seconds + 30n) / 60n;
  const hours = totalMinutes / 60n;
  const minutes = totalMinutes % 60n;
  const hourUnit = compact ? "h" : "hr";
  const minuteUnit = compact ? "m" : "min";
  if (hours === 0n) return `${minutes}${minuteUnit}`;
  if (minutes === 0n) return `${hours}${hourUnit}`;
  return `${hours}${hourUnit} ${minutes}${minuteUnit}`;
}
