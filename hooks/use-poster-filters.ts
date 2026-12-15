"use client"

import * as React from "react"
import type { PosterItem } from "@/lib/posters"
import { usePersistentState } from "@/hooks/use-persistent-state"

export type SortKey      = "asc" | "desc" | "newest" | "oldest"
export type MatchFilter  = "matched" | "unmatched"
export type TypeFilter   = "collection" | "title"
export type PosterFilter = "has-poster" | "missing"

type FilterState = {
  searchQuery: string
  sortKey: SortKey
  matchFilter: MatchFilter | null
  typeFilter: TypeFilter | null
  posterFilter: PosterFilter | null
  /** Hide titles that belong to a collection (the collections themselves stay). */
  hideInCollections: boolean
}

const DEFAULT_FILTERS: FilterState = {
  searchQuery: "",
  sortKey: "asc",
  matchFilter: null,
  typeFilter: null,
  posterFilter: null,
  hideInCollections: false,
}

const oneOf = <T extends string>(v: unknown, opts: readonly T[]): v is T =>
  typeof v === "string" && (opts as readonly string[]).includes(v)
const orNull = <T extends string>(v: unknown, opts: readonly T[]) => v === null || oneOf(v, opts)

function isFilterState(v: unknown): v is FilterState {
  if (typeof v !== "object" || v === null) return false
  const f = v as Record<string, unknown>
  return typeof f.searchQuery === "string"
    && oneOf(f.sortKey, ["asc", "desc", "newest", "oldest"] as const)
    && orNull(f.matchFilter, ["matched", "unmatched"] as const)
    && orNull(f.typeFilter, ["collection", "title"] as const)
    && orNull(f.posterFilter, ["has-poster", "missing"] as const)
    && (f.hideInCollections === undefined || typeof f.hideInCollections === "boolean")
}

/**
 * Search, sort and filter state for a poster grid. With a folderId the state is
 * kept per folder in sessionStorage, so it survives in-tab navigation.
 */
export function usePosterFilters(posters: PosterItem[], folderId?: string) {
  const storageKey = folderId ? `posterama:filters:${folderId}` : "posterama:filters"
  const [filters, setFilters] = usePersistentState("session", storageKey, DEFAULT_FILTERS, isFilterState)
  const { searchQuery, sortKey, matchFilter, typeFilter, posterFilter } = filters
  // Saved before this filter existed: treat as off
  const hideInCollections = filters.hideInCollections ?? false

  const setField = React.useCallback(
    <K extends keyof FilterState>(key: K) => (value: FilterState[K]) =>
      setFilters((prev) => ({ ...prev, [key]: value })),
    [setFilters],
  )

  const isFiltered =
    !!searchQuery.trim() ||
    matchFilter  !== null ||
    typeFilter   !== null ||
    posterFilter !== null ||
    hideInCollections

  function clearFilters() {
    setFilters((prev) => ({ ...DEFAULT_FILTERS, sortKey: prev.sortKey }))
  }

  const displayPosters = React.useMemo(() => {
    let result = posters
    const q = searchQuery.trim().toLowerCase()
    if (q)                             result = result.filter((p) => p.displayTitle.toLowerCase().includes(q))
    if (matchFilter === "matched")     result = result.filter((p) => p.isMatched)
    if (matchFilter === "unmatched")   result = result.filter((p) => !p.isMatched)
    if (typeFilter  === "collection")  result = result.filter((p) => p.isCollection)
    if (typeFilter  === "title")       result = result.filter((p) => !p.isCollection)
    if (posterFilter === "has-poster") result = result.filter((p) => p.hasPoster)
    if (posterFilter === "missing")    result = result.filter((p) => !p.hasPoster)
    if (hideInCollections)             result = result.filter((p) => !p.inCollection)
    return result.slice().sort((a, b) => {
      switch (sortKey) {
        case "asc":    return a.displayTitle.localeCompare(b.displayTitle)
        case "desc":   return b.displayTitle.localeCompare(a.displayTitle)
        case "newest": return b.modifiedAt - a.modifiedAt
        case "oldest": return a.modifiedAt - b.modifiedAt
      }
    })
  }, [posters, searchQuery, sortKey, matchFilter, typeFilter, posterFilter, hideInCollections])

  return {
    searchQuery,  setSearchQuery:  setField("searchQuery"),
    sortKey,      setSortKey:      setField("sortKey"),
    matchFilter,  setMatchFilter:  setField("matchFilter"),
    typeFilter,   setTypeFilter:   setField("typeFilter"),
    posterFilter, setPosterFilter: setField("posterFilter"),
    hideInCollections, setHideInCollections: setField("hideInCollections"),
    clearFilters,
    isFiltered,
    displayPosters,
  }
}
