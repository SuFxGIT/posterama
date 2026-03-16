// lib/schedule-presets.ts
// Single source of truth for label→cron mapping.
// "Disabled" is handled separately in the UI (sends { enabled: false }) and is NOT in this array.
// The UI dropdown renders: ["Disabled", ...SCHEDULE_PRESETS, "Custom"]

import { CronExpressionParser } from "cron-parser"

export const SCHEDULE_PRESETS = [
  { label: "Every 5 minutes",   value: "*/5 * * * *"  },
  { label: "Every 6 hours",     value: "0 */6 * * *"  },
  { label: "Every 12 hours",    value: "0 */12 * * *" },
  { label: "Daily at 3 AM",     value: "0 3 * * *"    },
  { label: "Weekly (Sun 3 AM)", value: "0 3 * * 0"    },
] as const

export type SchedulePreset = typeof SCHEDULE_PRESETS[number]

export function computeNextRun(enabled: number, cronExpr: string): string | null {
  if (!enabled) return null
  try {
    return CronExpressionParser.parse(cronExpr).next().toDate().toISOString()
  } catch {
    return null
  }
}
