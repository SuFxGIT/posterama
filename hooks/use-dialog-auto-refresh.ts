"use client"

import * as React from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"

type UseDialogAutoRefreshResult = {
  isRefreshing: boolean
  isError: boolean
  retry: () => void
}

/**
 * Fires POST /refresh when `open` becomes true, resets on close.
 * Invalidates ["posters", folderId] and ["poster-info", folderId, dirTitle] on success.
 */
export function useDialogAutoRefresh(
  folderId: string,
  dirTitle: string,
  open: boolean
): UseDialogAutoRefreshResult {
  const qc = useQueryClient()
  const encodedTitle = encodeURIComponent(dirTitle)

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(
        `/api/asset-folders/${folderId}/posters/${encodedTitle}/refresh`,
        { method: "POST" }
      )
      if (!res.ok) throw new Error("Refresh failed")
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["posters", folderId] })
      void qc.invalidateQueries({ queryKey: ["poster-info", folderId, dirTitle] })
    },
  })

  // mutate() is stable — [open] is the complete dep array
  React.useEffect(() => {
    if (open) mutation.mutate()
    else mutation.reset()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  return {
    // isPending: mutation is in-flight. isIdle+open: effect hasn't fired yet on this render
    // cycle (effects run after render), so treat it as refreshing to avoid a one-frame flash.
    isRefreshing: mutation.isPending || (open && mutation.isIdle),
    isError: mutation.isError,
    retry: () => mutation.mutate(),
  }
}
