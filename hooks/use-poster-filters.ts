"use client"

import * as React from "react"
import type { PosterItem } from "@/lib/posters"

export type SortKey      = "asc" | "desc" | "newest" | "oldest"
export type MatchFilter  = "matched" | "unmatched"
export type TypeFilter   = "collection"
export type PosterFilter = "has-poster" | "missing"

export function usePosterFilters(posters: PosterItem[]) {
  const [searchQuery,  setSearchQuery]  = React.useState("")
  const [sortKey,      setSortKey]      = React.useState<SortKey>("asc")
  const [matchFilter,  setMatchFilter]  = React.useState<MatchFilter | null>(null)
  const [typeFilter,   setTypeFilter]   = React.useState<TypeFilter | null>(null)
  const [posterFilter, setPosterFilter] = React.useState<PosterFilter | null>(null)

  const isFiltered =
    !!searchQuery.trim() ||
    matchFilter  !== null ||
    typeFilter   !== null ||
    posterFilter !== null

  function clearFilters() {
    setSearchQuery("")
    setMatchFilter(null)
    setTypeFilter(null)
    setPosterFilter(null)
  }

  const displayPosters = React.useMemo(() => {
    let result = posters
    const q = searchQuery.trim().toLowerCase()
    if (q)                             result = result.filter((p) => p.displayTitle.toLowerCase().includes(q))
    if (matchFilter === "matched")     result = result.filter((p) => p.isMatched)
    if (matchFilter === "unmatched")   result = result.filter((p) => !p.isMatched)
    if (typeFilter  === "collection")  result = result.filter((p) => p.isCollection)
    if (posterFilter === "has-poster") result = result.filter((p) => p.hasPoster)
    if (posterFilter === "missing")    result = result.filter((p) => !p.hasPoster)
    return result.slice().sort((a, b) => {
      switch (sortKey) {
        case "asc":    return a.displayTitle.localeCompare(b.displayTitle)
        case "desc":   return b.displayTitle.localeCompare(a.displayTitle)
        case "newest": return b.modifiedAt - a.modifiedAt
        case "oldest": return a.modifiedAt - b.modifiedAt
      }
    })
  }, [posters, searchQuery, sortKey, matchFilter, typeFilter, posterFilter])

  return {
    searchQuery,  setSearchQuery,
    sortKey,      setSortKey,
    matchFilter,  setMatchFilter,
    typeFilter,   setTypeFilter,
    posterFilter, setPosterFilter,
    clearFilters,
    isFiltered,
    displayPosters,
  }
}
