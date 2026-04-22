import { formatInTimeZone } from "date-fns-tz"

export function formatAbsolute(
  date: Date | string | number,
  timezone: string,
  pattern = "EEE, MMM d, h:mm aa"
): string {
  return formatInTimeZone(date, timezone, pattern)
}
