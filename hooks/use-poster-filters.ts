"use client"

import * as React from "react"
import type { PosterItem } from "@/lib/posters"

export type SortKey = "asc" | "desc" | "newest" | "oldest"
export type PosterFilter = "all" | "has-poster" | "missing"

export function usePosterFilters(posters: PosterItem[]) {
  const [searchQuery, setSearchQuery] = React.useState("")
  const [sortKey, setSortKey] = React.useState<SortKey>("asc")
  const [posterFilter, setPosterFilter] = React.useState<PosterFilter>("all")

  const displayPosters = React.useMemo(() => {
    let result = posters
    const q = searchQuery.trim().toLowerCase()
    if (q) result = result.filter((p) => p.displayTitle.toLowerCase().includes(q))
    if (posterFilter === "has-poster") result = result.filter((p) => p.hasPoster)
    if (posterFilter === "missing") result = result.filter((p) => !p.hasPoster)
    return result.slice().sort((a, b) => {
      switch (sortKey) {
        case "asc":    return a.displayTitle.localeCompare(b.displayTitle)
        case "desc":   return b.displayTitle.localeCompare(a.displayTitle)
        case "newest": return b.modifiedAt - a.modifiedAt
        case "oldest": return a.modifiedAt - b.modifiedAt
      }
    })
  }, [posters, searchQuery, posterFilter, sortKey])

  return {
    searchQuery, setSearchQuery,
    sortKey, setSortKey,
    posterFilter, setPosterFilter,
    displayPosters,
  }
}
