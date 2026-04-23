// lib/schedule-presets.ts
// Single source of truth for label→cron mapping.
// "Disabled" is handled separately in the UI (sends { enabled: false }) and is NOT in these arrays.
// The UI dropdown renders: ["Disabled", ...presets, "Custom"]
//
// SHORT_SCHEDULE_PRESETS — for polling tasks (plex-recently-added)
// LONG_SCHEDULE_PRESETS  — for heavy tasks (library sync, normalize, collection sync)

import { CronExpressionParser } from "cron-parser"

export const SHORT_SCHEDULE_PRESETS = [
  { label: "Every 10 minutes", value: "*/10 * * * *" },
  { label: "Every hour",       value: "0 * * * *"    },
  { label: "Every 6 hours",    value: "0 */6 * * *"  },
  { label: "Every 12 hours",   value: "0 */12 * * *" },
  { label: "Every 24 hours",   value: "0 0 * * *"    },
] as const

export const LONG_SCHEDULE_PRESETS = [
  { label: "Every 12 hours",    value: "0 */12 * * *" },
  { label: "Daily at 3 AM",     value: "0 3 * * *"    },
  { label: "Every 2 days",      value: "0 3 */2 * *"  },
  { label: "Every 3 days",      value: "0 3 */3 * *"  },
  { label: "Weekly (Sun 3 AM)", value: "0 3 * * 0"    },
] as const

export function computeNextRun(enabled: number, cronExpr: string): string | null {
  if (!enabled) return null
  try {
    return CronExpressionParser.parse(cronExpr).next().toDate().toISOString()
  } catch {
    return null
  }
}
