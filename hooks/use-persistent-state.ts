"use client"

import * as React from "react"

type StorageKind = "local" | "session"

function getStorage(kind: StorageKind): Storage | null {
  if (typeof window === "undefined") return null
  try {
    return kind === "local" ? window.localStorage : window.sessionStorage
  } catch {
    return null // storage disabled (privacy mode)
  }
}

export function readStored<T>(kind: StorageKind, key: string): T | undefined {
  const raw = getStorage(kind)?.getItem(key)
  if (raw == null) return undefined
  try {
    return JSON.parse(raw) as T
  } catch {
    return undefined
  }
}

export function writeStored(kind: StorageKind, key: string, value: unknown): void {
  try {
    getStorage(kind)?.setItem(key, JSON.stringify(value))
  } catch {
    // quota exceeded or storage disabled — persistence is best-effort
  }
}

/**
 * useState that survives reloads (localStorage) or in-tab navigation (sessionStorage).
 * Starts from `initial` on the server and first client render (no hydration mismatch),
 * then restores the stored value on mount. `isValid` rejects stale/foreign values.
 */
export function usePersistentState<T>(
  kind: StorageKind,
  key: string,
  initial: T,
  isValid: (v: unknown) => v is T,
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = React.useState<T>(initial)
  const restoredKey = React.useRef<string | null>(null)
  // Only a key change should re-restore, so keep initial/isValid out of the deps.
  const fallback = React.useRef({ initial, isValid })

  React.useEffect(() => {
    const { initial: init, isValid: valid } = fallback.current
    const stored = readStored<unknown>(kind, key)
    setValue(stored !== undefined && valid(stored) ? stored : init)
    restoredKey.current = key
  }, [kind, key])

  React.useEffect(() => {
    // Don't write until this key has been restored, or the default would
    // overwrite the stored value on the first render.
    if (restoredKey.current === key) writeStored(kind, key, value)
  }, [kind, key, value])

  return [value, setValue]
}
