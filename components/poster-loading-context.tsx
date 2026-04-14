"use client"

import * as React from "react"

type PosterLoadingContextValue = {
  refreshCard: (dirTitle: string) => Promise<void>
}

export const PosterLoadingContext =
  React.createContext<PosterLoadingContextValue | null>(null)

export function usePosterLoading(): PosterLoadingContextValue {
  const ctx = React.useContext(PosterLoadingContext)
  if (!ctx) throw new Error("usePosterLoading must be used within PosterGrid")
  return ctx
}
