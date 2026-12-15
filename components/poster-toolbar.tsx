"use client"

import * as React from "react"
import {
  Search, ChevronDown,
  ArrowUpAZ, ArrowDownAZ, ArrowDown10, ArrowUp01,
  Link, Unlink, Library, Clapperboard, X,
  Image as ImageIcon, ImageOff,
  Grid3x3, LayoutGrid, Columns2, ListChecks, EyeOff,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { cn } from "@/lib/utils"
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
  hideInCollections: boolean
  onHideInCollectionsChange: (value: boolean) => void
  isFiltered: boolean
  onClearFilters: () => void
  cardSize: CardSize
  onSizeChange: (value: CardSize) => void
  total: number
  displayed: number
  disabled?: boolean
  searchInputRef?: React.Ref<HTMLInputElement>
  selecting: boolean
  onToggleSelecting: () => void
}

const SORT_OPTIONS = [
  { value: "asc" as SortKey, icon: ArrowUpAZ, label: "A → Z" },
  { value: "desc" as SortKey, icon: ArrowDownAZ, label: "Z → A" },
  { value: "newest" as SortKey, icon: ArrowDown10, label: "Newest first" },
  { value: "oldest" as SortKey, icon: ArrowUp01, label: "Oldest first" },
]

const SIZE_OPTIONS = [
  { value: "sm" as CardSize, icon: Grid3x3, label: "Small" },
  { value: "md" as CardSize, icon: LayoutGrid, label: "Medium" },
  { value: "lg" as CardSize, icon: Columns2, label: "Large" },
]

export function PosterToolbar({
  searchQuery, onSearchChange,
  sortKey, onSortChange,
  matchFilter, onMatchFilterChange,
  typeFilter, onTypeFilterChange,
  posterFilter, onPosterFilterChange,
  hideInCollections, onHideInCollectionsChange,
  isFiltered, onClearFilters,
  cardSize, onSizeChange,
  total, displayed,
  disabled = false,
  searchInputRef,
  selecting, onToggleSelecting,
}: PosterToolbarProps) {
  const activeSort = SORT_OPTIONS.find((o) => o.value === sortKey)!
  const SortIcon = activeSort.icon
  const activeSize = SIZE_OPTIONS.find((o) => o.value === cardSize)!
  const SizeIcon = activeSize.icon

  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b shrink-0">
      <div className="relative flex-1 min-w-40">
        <Search
          className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none"
          aria-hidden="true"
        />
        <Input
          ref={searchInputRef}
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search…  ( / )"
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
        variant="outline"
        size="sm"
        value={matchFilter ?? ""}
        onValueChange={(v) => onMatchFilterChange(v ? v as MatchFilter : null)}
        aria-label="Filter by match status"
        disabled={disabled}
      >
        <ToggleGroupItem value="matched"><Link data-icon="inline-start" aria-hidden="true" />Matched</ToggleGroupItem>
        <ToggleGroupItem value="unmatched"><Unlink data-icon="inline-start" aria-hidden="true" />Unmatched</ToggleGroupItem>
      </ToggleGroup>

      {/* Poster state filter */}
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={posterFilter ?? ""}
        onValueChange={(v) => onPosterFilterChange(v ? v as PosterFilter : null)}
        aria-label="Filter by poster state"
        disabled={disabled}
      >
        <ToggleGroupItem value="has-poster"><ImageIcon data-icon="inline-start" aria-hidden="true" />Has poster</ToggleGroupItem>
        <ToggleGroupItem value="missing"><ImageOff data-icon="inline-start" aria-hidden="true" />Missing poster</ToggleGroupItem>
      </ToggleGroup>

      {/* Type filter */}
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={typeFilter ?? ""}
        onValueChange={(v) => onTypeFilterChange(v ? v as TypeFilter : null)}
        aria-label="Filter by type"
        disabled={disabled}
      >
        <ToggleGroupItem value="title"><Clapperboard data-icon="inline-start" aria-hidden="true" />Titles</ToggleGroupItem>
        <ToggleGroupItem value="collection"><Library data-icon="inline-start" aria-hidden="true" />Collections</ToggleGroupItem>
      </ToggleGroup>

      {/* Titles already covered by a collection */}
      <Toggle
        variant="outline"
        size="sm"
        pressed={hideInCollections}
        onPressedChange={onHideInCollectionsChange}
        disabled={disabled}
      >
        <EyeOff data-icon="inline-start" aria-hidden="true" />
        Hide titles in collections
      </Toggle>

      <Button
        variant="ghost"
        size="sm"
        onClick={onClearFilters}
        disabled={disabled || !isFiltered}
        aria-label="Clear all filters"
        className={cn(!isFiltered && "invisible pointer-events-none")}
      >
        <X data-icon="inline-start" />
        Clear
      </Button>

      <Separator orientation="vertical" className="h-6" />

      <span className="text-xs text-muted-foreground min-w-[7rem] text-right tabular-nums">
        {total > 0 ? `${displayed} of ${total}` : ""}
      </span>

      <div className="ml-auto flex items-center gap-2">
        <Separator orientation="vertical" className="h-6" />

        <Button
          variant={selecting ? "default" : "outline"}
          size="sm"
          onClick={onToggleSelecting}
          disabled={disabled}
        >
          <ListChecks data-icon="inline-start" />
          {selecting ? "Selecting" : "Select"}
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" disabled={disabled} aria-label="Poster size">
              <SizeIcon data-icon="inline-start" />
              Size: {activeSize.label}
              <ChevronDown data-icon="inline-end" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={cardSize}
              onValueChange={(v) => onSizeChange(v as CardSize)}
            >
              {SIZE_OPTIONS.map(({ value, icon: Icon, label }) => (
                <DropdownMenuRadioItem key={value} value={value}>
                  <Icon />
                  {label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
