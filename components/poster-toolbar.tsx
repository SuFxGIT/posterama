"use client"

import * as React from "react"
import {
  Search, ChevronDown,
  ArrowUpAZ, ArrowDownAZ, ArrowDown10, ArrowUp01,
  CircleCheck, CircleX, Library, X,
  Image as ImageIcon, ImageOff,
  Grid3x3, LayoutGrid, Columns2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { SortKey, MatchFilter, TypeFilter, PosterFilter } from "@/hooks/use-poster-filters"
import type { CardSize } from "@/lib/posters"

type PosterToolbarProps = {
  searchQuery: string
  onSearchChange: (value: string) => void
  sortKey: SortKey
  onSortChange: (value: SortKey) => void
  matchFilter: MatchFilter | null
  onMatchFilterChange: (value: MatchFilter | null) => void
  typeFilter: TypeFilter | null
  onTypeFilterChange: (value: TypeFilter | null) => void
  posterFilter: PosterFilter | null
  onPosterFilterChange: (value: PosterFilter | null) => void
  isFiltered: boolean
  onClearFilters: () => void
  cardSize: CardSize
  onSizeChange: (value: CardSize) => void
  total: number
  displayed: number
  disabled?: boolean
}

const SORT_OPTIONS = [
  { value: "asc" as SortKey, icon: ArrowUpAZ, label: "A → Z" },
  { value: "desc" as SortKey, icon: ArrowDownAZ, label: "Z → A" },
  { value: "newest" as SortKey, icon: ArrowDown10, label: "Newest first" },
  { value: "oldest" as SortKey, icon: ArrowUp01, label: "Oldest first" },
]

function IconToggleItem({ value, label, children }: { value: string; label: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ToggleGroupItem value={value} aria-label={label}>
          {children}
        </ToggleGroupItem>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function PosterToolbar({
  searchQuery, onSearchChange,
  sortKey, onSortChange,
  matchFilter, onMatchFilterChange,
  typeFilter, onTypeFilterChange,
  posterFilter, onPosterFilterChange,
  isFiltered, onClearFilters,
  cardSize, onSizeChange,
  total, displayed,
  disabled = false,
}: PosterToolbarProps) {
  const activeSort = SORT_OPTIONS.find((o) => o.value === sortKey)!
  const SortIcon = activeSort.icon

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

      <Separator orientation="vertical" className="h-6" />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" disabled={disabled}>
            <SortIcon data-icon="inline-start" />
            {activeSort.label}
            <ChevronDown data-icon="inline-end" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuRadioGroup
            value={sortKey}
            onValueChange={(v) => onSortChange(v as SortKey)}
          >
            {SORT_OPTIONS.map(({ value, icon: Icon, label }) => (
              <DropdownMenuRadioItem key={value} value={value}>
                <Icon />
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <Separator orientation="vertical" className="h-6" />

      {/* Match filter */}
      <ToggleGroup
        type="single"
        value={matchFilter ?? ""}
        onValueChange={(v) => onMatchFilterChange(v ? v as MatchFilter : null)}
        aria-label="Filter by match status"
        disabled={disabled}
      >
        <IconToggleItem value="matched" label="Matched"><CircleCheck /></IconToggleItem>
        <IconToggleItem value="unmatched" label="Unmatched"><CircleX /></IconToggleItem>
      </ToggleGroup>

      {/* Poster state filter */}
      <ToggleGroup
        type="single"
        value={posterFilter ?? ""}
        onValueChange={(v) => onPosterFilterChange(v ? v as PosterFilter : null)}
        aria-label="Filter by poster state"
        disabled={disabled}
      >
        <IconToggleItem value="has-poster" label="Has poster"><ImageIcon /></IconToggleItem>
        <IconToggleItem value="missing" label="Missing poster"><ImageOff /></IconToggleItem>
      </ToggleGroup>

      {/* Type filter */}
      <ToggleGroup
        type="single"
        value={typeFilter ?? ""}
        onValueChange={(v) => onTypeFilterChange(v ? v as TypeFilter : null)}
        aria-label="Filter by type"
        disabled={disabled}
      >
        <IconToggleItem value="collection" label="Collection"><Library /></IconToggleItem>
      </ToggleGroup>

      {isFiltered && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onClearFilters}
          disabled={disabled}
          aria-label="Clear all filters"
        >
          <X data-icon="inline-start" />
          Clear
        </Button>
      )}

      <Separator orientation="vertical" className="h-6" />

      <ToggleGroup
        type="single"
        value={cardSize}
        onValueChange={(v) => { if (v) onSizeChange(v as CardSize) }}
        aria-label="Poster size"
        disabled={disabled}
      >
        <IconToggleItem value="sm" label="Small"><Grid3x3 /></IconToggleItem>
        <IconToggleItem value="md" label="Medium"><LayoutGrid /></IconToggleItem>
        <IconToggleItem value="lg" label="Large"><Columns2 /></IconToggleItem>
      </ToggleGroup>

      <Separator orientation="vertical" className="h-6" />

      {total > 0 && (
        <span className="text-xs text-muted-foreground ml-auto">
          {displayed} of {total}
        </span>
      )}
    </div>
  )
}
