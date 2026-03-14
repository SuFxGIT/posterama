import pino from "pino"

const VALID_LEVELS = ["trace", "debug", "info", "warn", "error", "fatal"] as const

function resolveLevel(): (typeof VALID_LEVELS)[number] {
  const envLevel = process.env.LOG_LEVEL
  if (envLevel !== undefined && !VALID_LEVELS.includes(envLevel)) {
    console.warn(`[logger] Invalid LOG_LEVEL "${envLevel}" — must be one of: ${VALID_LEVELS.join(", ")}. Falling back to default.`)
    return process.env.NODE_ENV === "production" ? "info" : "debug"
  }
  return envLevel ?? (process.env.NODE_ENV === "production" ? "info" : "debug")
}

export const logger = pino({
  level: resolveLevel(),
  ...(process.env.NODE_ENV !== "production" && {
    transport: { target: "pino-pretty", options: { colorize: true } },
  }),
})
