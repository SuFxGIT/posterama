"use client"

import * as React from "react"
import { useMutation } from "@tanstack/react-query"

function readIds(key: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]") as string[]
  } catch {
    return []
  }
}

function writeIds(key: string, ids: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...ids]))
  } catch { /* storage unavailable */ }
}

/**
 * `useMutation` wrapper that persists in-flight IDs to `localStorage`.
 *
 * On remount (e.g. browser refresh) any IDs that were pending when the page
 * was unloaded are automatically retried, so loading indicators survive
 * a hard refresh.
 *
 * - `mutationKey` is set to `[storageKey]` for DevTools visibility.
 * - `onMutate` handles the localStorage write — the idiomatic TanStack pattern
 *   for side-effects that run before the mutationFn fires.
 *
 * Usage:
 * ```ts
 * const { mutate, isPendingFor } = usePersistentMutation({
 *   storageKey: "posterama:pendingClean",
 *   mutationFn: (id) => fetch(`/api/asset-folders/${id}/clean-empty`, { method: "POST" }).then(r => r.json()),
 *   onSuccess: (data, id) => { toast.success("Done") },
 *   onError:   (id)       => { toast.error("Failed") },
 * })
 * ```
 */
export function usePersistentMutation<TData = unknown>({
  storageKey,
  mutationFn,
  onSuccess,
  onError,
}: {
  storageKey: string
  mutationFn: (id: string) => Promise<TData>
  onSuccess?: (data: TData, id: string) => void
  onError?: (id: string) => void
}) {
  const [pendingIds, setPendingIds] = React.useState<Set<string>>(
    () => new Set(readIds(storageKey))
  )

  const addPending = React.useCallback((id: string) => {
    setPendingIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      writeIds(storageKey, next)
      return next
    })
  }, [storageKey])

  const removePending = React.useCallback((id: string) => {
    setPendingIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      writeIds(storageKey, next)
      return next
    })
  }, [storageKey])

  const mutation = useMutation<TData, Error, string>({
    mutationKey: [storageKey],
    mutationFn,
    // onMutate is the idiomatic TanStack hook for side-effects before mutationFn fires.
    onMutate: addPending,
    onSuccess: (data, id) => {
      removePending(id)
      onSuccess?.(data, id)
    },
    onError: (_error, id) => {
      removePending(id)
      onError?.(id)
    },
  })

  // On mount, re-fire any IDs that were pending when the page was closed/refreshed.
  // IDs are already in `pendingIds` from the lazy initializer, so the spinner
  // shows immediately. onMutate will attempt to add them again (no-op: Set deduplicates).
  const didRetryRef = React.useRef(false)
  React.useEffect(() => {
    if (didRetryRef.current) return
    didRetryRef.current = true
    readIds(storageKey).forEach((id) => mutation.mutate(id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return {
    mutate: mutation.mutate,
    isPendingFor: (id: string) => pendingIds.has(id),
  }
}
