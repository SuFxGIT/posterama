"use client"

import * as React from "react"
import { Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type { SortKey, PosterFilter } from "@/hooks/use-poster-filters"

type PosterToolbarProps = {
  searchQuery: string
  onSearchChange: (value: string) => void
  sortKey: SortKey
  onSortChange: (value: SortKey) => void
  posterFilter: PosterFilter
  onFilterChange: (value: PosterFilter) => void
  total: number
  displayed: number
  disabled?: boolean
}

export function PosterToolbar({
  searchQuery, onSearchChange,
  sortKey, onSortChange,
  posterFilter, onFilterChange,
  total, displayed,
  disabled = false,
}: PosterToolbarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b shrink-0">
      <div className="relative flex-1 min-w-40">
        <Search
          className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none"
          aria-hidden="true"
        />
        <Input
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search…"
          className="pl-8"
          aria-label="Search posters"
          disabled={disabled}
        />
      </div>

      <ToggleGroup
        type="single"
        value={sortKey}
        onValueChange={(v) => { if (v) onSortChange(v as SortKey) }}
        aria-label="Sort order"
        disabled={disabled}
      >
        <ToggleGroupItem value="asc">A→Z</ToggleGroupItem>
        <ToggleGroupItem value="desc">Z→A</ToggleGroupItem>
        <ToggleGroupItem value="newest">Newest</ToggleGroupItem>
        <ToggleGroupItem value="oldest">Oldest</ToggleGroupItem>
      </ToggleGroup>

      <ToggleGroup
        type="single"
        value={posterFilter}
        onValueChange={(v) => { if (v) onFilterChange(v as PosterFilter) }}
        aria-label="Filter by poster"
        disabled={disabled}
      >
        <ToggleGroupItem value="all">All</ToggleGroupItem>
        <ToggleGroupItem value="has-poster">Has Poster</ToggleGroupItem>
        <ToggleGroupItem value="missing">Missing</ToggleGroupItem>
      </ToggleGroup>

      {displayed < total && (
        <span className="text-xs text-muted-foreground ml-auto">
          {displayed} of {total}
        </span>
      )}
    </div>
  )
}
