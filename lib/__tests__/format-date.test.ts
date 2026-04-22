// @vitest-environment node
import { describe, it, expect } from "vitest"
import { formatAbsolute } from "@/lib/format-date"

describe("formatAbsolute", () => {
  // UTC timestamp: 2026-04-22T00:00:00Z
  const UTC_MIDNIGHT = "2026-04-22T00:00:00.000Z"
  const UTC_MIDNIGHT_MS = new Date(UTC_MIDNIGHT).getTime()

  it("formats a string ISO date in the given timezone", () => {
    // Kuwait = UTC+3, so midnight UTC → 3 AM in Kuwait
    expect(formatAbsolute(UTC_MIDNIGHT, "Asia/Kuwait")).toBe("Wed, Apr 22, 3:00 AM")
  })

  it("formats a Date object identically to a string", () => {
    const result = formatAbsolute(new Date(UTC_MIDNIGHT), "Asia/Kuwait")
    expect(result).toBe("Wed, Apr 22, 3:00 AM")
  })

  it("formats a numeric timestamp identically to a string", () => {
    const result = formatAbsolute(UTC_MIDNIGHT_MS, "Asia/Kuwait")
    expect(result).toBe("Wed, Apr 22, 3:00 AM")
  })

  it("respects a custom pattern override", () => {
    const result = formatAbsolute(UTC_MIDNIGHT, "Asia/Kuwait", "HH:mm")
    expect(result).toBe("03:00")
  })

  it("falls back gracefully to UTC when timezone is UTC", () => {
    // UTC+0: midnight stays midnight
    expect(formatAbsolute(UTC_MIDNIGHT, "UTC")).toBe("Wed, Apr 22, 12:00 AM")
  })
})
