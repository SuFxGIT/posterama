"use client"

import * as React from "react"
import { X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

// ─── SelectedBadge ────────────────────────────────────────────────────────────

export function SelectedBadge({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <Badge variant="secondary" className="flex-1 truncate">
        {label}
      </Badge>
      <Button
        variant="ghost"
        size="icon"
        className="size-6 shrink-0"
        onClick={onRemove}
        aria-label="Remove link"
      >
        <X />
      </Button>
    </div>
  )
}

// ─── SearchResultList ─────────────────────────────────────────────────────────

type SearchResultListBaseProps<T> = {
  show: boolean
  isFetching: boolean
  results: T[] | undefined
  getKey: (item: T) => string | number
  emptyText?: string
  className?: string
}

type SearchResultListWithRenderProps<T> = SearchResultListBaseProps<T> & {
  renderItem: (item: T) => React.ReactNode
  getLabel?: never
  getDescription?: never
  onSelect?: never
}

type SearchResultListWithLabelProps<T> = SearchResultListBaseProps<T> & {
  renderItem?: never
  getLabel: (item: T) => string
  getDescription?: (item: T) => string | null | undefined
  onSelect: (item: T) => void
}

export type SearchResultListProps<T> =
  | SearchResultListWithRenderProps<T>
  | SearchResultListWithLabelProps<T>

export function SearchResultList<T>({
  show,
  isFetching,
  results,
  getKey,
  emptyText = "No results",
  className,
  ...rest
}: SearchResultListProps<T>) {
  if (!show) return null
  return (
    <div className={cn("flex flex-col gap-0.5", className)}>
      {isFetching && <Skeleton className="h-8 w-full" />}
      {!isFetching && results?.length === 0 && (
        <p className="px-2 py-1.5 text-sm text-muted-foreground">{emptyText}</p>
      )}
      {"renderItem" in rest && rest.renderItem
        ? results?.map((item) => (
            <React.Fragment key={getKey(item)}>{rest.renderItem(item)}</React.Fragment>
          ))
        : results?.map((item) => {
            const labelProps = rest as SearchResultListWithLabelProps<T>
            const desc = labelProps.getDescription?.(item)
            return (
              <Button
                key={getKey(item)}
                variant="ghost"
                className="h-auto justify-start py-1.5"
                onClick={() => labelProps.onSelect(item)}
              >
                <div className="flex flex-col items-start">
                  <span className="text-sm">{labelProps.getLabel(item)}</span>
                  {desc && (
                    <span className="max-w-xs truncate text-xs text-muted-foreground">{desc}</span>
                  )}
                </div>
              </Button>
            )
          })}
    </div>
  )
}
