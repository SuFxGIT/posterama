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

  const removePending = React.useCallback((id: string) => {
    setPendingIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      writeIds(storageKey, next)
      return next
    })
  }, [storageKey])

  const mutation = useMutation<TData, Error, string>({
    mutationFn,
    onSuccess: (data, id) => {
      removePending(id)
      onSuccess?.(data, id)
    },
    onError: (_error, id) => {
      removePending(id)
      onError?.(id)
    },
  })

  // Use a ref so the `mutate` callback stays stable without listing `mutation` as a dep.
  const mutationRef = React.useRef(mutation)
  mutationRef.current = mutation

  const mutate = React.useCallback((id: string) => {
    setPendingIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      writeIds(storageKey, next)
      return next
    })
    mutationRef.current.mutate(id)
  }, [storageKey])

  // On mount, re-fire any IDs that were pending when the page was closed/refreshed.
  const didRetryRef = React.useRef(false)
  React.useEffect(() => {
    if (didRetryRef.current) return
    didRetryRef.current = true
    readIds(storageKey).forEach((id) => mutationRef.current.mutate(id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return {
    mutate,
    isPendingFor: (id: string) => pendingIds.has(id),
  }
}
