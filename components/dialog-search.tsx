"use client"

import * as React from "react"
import { ImageOff, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { cn, formatTitleWithYear } from "@/lib/utils"
import { TMDB_POSTER_BASE } from "@/lib/constants"

export { TMDB_POSTER_BASE }

// ─── SelectedBadge ────────────────────────────────────────────────────────────

export function SelectedBadge({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <Badge variant="secondary" className="flex-1 truncate">
        {label}
      </Badge>
      <Button
        variant="ghost"
        size="icon-xs"
        className="shrink-0"
        onClick={onRemove}
        aria-label="Remove link"
      >
        <X />
      </Button>
    </div>
  )
}

// ─── PosterThumb ──────────────────────────────────────────────────────────────

function PosterThumb({ url, title }: { url: string | null; title: string }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={title} className="h-20 w-[53px] shrink-0 rounded object-cover" />
  ) : (
    <div className="flex h-20 w-[53px] shrink-0 items-center justify-center rounded bg-muted">
      <ImageOff className="size-4 text-muted-foreground" aria-hidden="true" />
    </div>
  )
}

// ─── PosterResultRow ──────────────────────────────────────────────────────────
// Shared result row used by all search sections: poster + title (year) + description.

export function PosterResultRow({
  posterUrl,
  title,
  year,
  description,
  onSelect,
  disabled,
}: {
  posterUrl: string | null
  title: string
  year?: number | null
  description?: string | null
  onSelect: () => void
  disabled?: boolean
}) {
  return (
    <Button
      variant="ghost"
      className="h-auto w-full justify-start p-2 text-left"
      onClick={onSelect}
      disabled={disabled}
    >
      <PosterThumb url={posterUrl} title={title} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {formatTitleWithYear(title, year)}
        </p>
        {description && (
          <p className="truncate text-xs text-muted-foreground">{description}</p>
        )}
      </div>
    </Button>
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
    <div className={cn("flex flex-col gap-0.5 min-w-0", className)}>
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

// ─── SearchSection ────────────────────────────────────────────────────────────
// A self-contained section: label + current selection + search input + results.
// Provide either `renderItem` for custom row rendering, or `getLabel` + `onSelect`
// for the default text-only button rows.

export type SearchSectionProps<T> = {
  label: string
  placeholder: string
  notLinkedText?: string
  // Current selection
  selectedLabel: string | null
  onRemove: () => void
  /** Show a skeleton in place of the badge/placeholder while auto-resolving */
  isResolving?: boolean
  // Search
  query: string
  onQueryChange: (q: string) => void
  minLength?: number
  isFetching: boolean
  results: T[] | undefined
  getKey: (item: T) => string | number
  emptyText?: string
  // Item rendering — provide renderItem OR getLabel + onSelect
  renderItem?: (item: T) => React.ReactNode
  getLabel?: (item: T) => string
  getDescription?: (item: T) => string | null | undefined
  onSelect?: (item: T) => void
}

export function SearchSection<T>({
  label,
  placeholder,
  notLinkedText = "Not linked",
  selectedLabel,
  onRemove,
  isResolving,
  query,
  onQueryChange,
  minLength = 2,
  isFetching,
  results,
  getKey,
  emptyText,
  renderItem,
  getLabel,
  getDescription,
  onSelect,
}: SearchSectionProps<T>) {
  return (
    <div className="flex flex-col gap-3 min-w-0">
      <p className="text-sm font-medium">{label}</p>
      {isResolving ? (
        <Skeleton className="h-8 w-full" />
      ) : selectedLabel ? (
        <SelectedBadge label={selectedLabel} onRemove={onRemove} />
      ) : (
        <p className="text-sm text-muted-foreground">{notLinkedText}</p>
      )}
      <Input
        placeholder={placeholder}
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
      />
      {renderItem ? (
        <SearchResultList
          show={query.length >= minLength}
          isFetching={isFetching}
          results={results}
          getKey={getKey}
          emptyText={emptyText}
          className="max-h-48 overflow-y-auto"
          renderItem={renderItem}
        />
      ) : (
        <SearchResultList
          show={query.length >= minLength}
          isFetching={isFetching}
          results={results}
          getKey={getKey}
          emptyText={emptyText}
          className="max-h-48 overflow-y-auto"
          getLabel={getLabel!}
          getDescription={getDescription}
          onSelect={onSelect!}
        />
      )}
    </div>
  )
}

// ─── SearchDialog ─────────────────────────────────────────────────────────────
// Dialog shell with consistent header + footer.
// Pass one or more <SearchSection>s (with optional <Separator>) as children.

export type SearchDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  titleClassName?: string
  children: React.ReactNode
  // Footer
  canSave: boolean
  isSaving: boolean
  onSave: () => void
  /** Show a "Remove match" button on the left of the footer */
  onRemove?: () => void
  isRemoving?: boolean
}

export function SearchDialog({
  open,
  onOpenChange,
  title,
  titleClassName,
  children,
  canSave,
  isSaving,
  onSave,
  onRemove,
  isRemoving,
}: SearchDialogProps) {
  const isPending = isSaving || (isRemoving ?? false)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className={cn("truncate pr-6", titleClassName)}>{title}</DialogTitle>
        </DialogHeader>

        {children}

        <DialogFooter>
          {onRemove && (
            <Button
              variant="ghost"
              size="sm"
              className="mr-auto"
              onClick={onRemove}
              disabled={isPending}
            >
              Remove match
            </Button>
          )}
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={isPending}>
            Cancel
          </Button>
          <Button onClick={onSave} disabled={!canSave || isPending}>
            {isSaving && <Spinner data-icon="inline-start" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
