"use client"

import * as React from "react"
import { X } from "lucide-react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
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
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { useDebounce } from "@/hooks/use-debounce"

export type CollectionMatchEntry = {
  plexRatingKey: string | null
  tmdbId: number | null
  tmdbPosterPath: string | null
}

type PlexResult = { ratingKey: string; title: string; summary: string | null }
type TmdbResult = { tmdbId: number; title: string; posterPath: string | null }

type SelectedPlex = { ratingKey: string; title: string }
type SelectedTmdb = { tmdbId: number; title: string; posterPath: string | null }

type CollectionMatchDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  dirTitle: string
  folderId: string
  currentMatch: CollectionMatchEntry | null
}

// ─── Local sub-components ────────────────────────────────────────────────────

function SelectedBadge({ label, onRemove }: { label: string; onRemove: () => void }) {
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

type SearchResultListProps<T> = {
  show: boolean
  isFetching: boolean
  results: T[] | undefined
  getKey: (item: T) => string | number
  getLabel: (item: T) => string
  getDescription?: (item: T) => string | null | undefined
  onSelect: (item: T) => void
}

function SearchResultList<T>({
  show,
  isFetching,
  results,
  getKey,
  getLabel,
  getDescription,
  onSelect,
}: SearchResultListProps<T>) {
  if (!show) return null
  return (
    <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
      {isFetching && <Skeleton className="h-8 w-full" />}
      {!isFetching && results?.length === 0 && (
        <p className="px-2 py-1.5 text-sm text-muted-foreground">No results</p>
      )}
      {results?.map((item) => {
        const desc = getDescription?.(item)
        return (
          <Button
            key={getKey(item)}
            variant="ghost"
            className="h-auto justify-start py-1.5"
            onClick={() => onSelect(item)}
          >
            <div className="flex flex-col items-start">
              <span className="text-sm">{getLabel(item)}</span>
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

// ─── Fetch helpers ────────────────────────────────────────────────────────────

async function searchPlex(folderId: string, q: string): Promise<PlexResult[]> {
  const res = await fetch(
    `/api/asset-folders/${folderId}/plex-collections/search?q=${encodeURIComponent(q)}`
  )
  if (!res.ok) return []
  return (await res.json()) as PlexResult[]
}

async function searchTmdb(q: string): Promise<TmdbResult[]> {
  const res = await fetch(`/api/tmdb/collections/search?q=${encodeURIComponent(q)}`)
  if (!res.ok) return []
  return (await res.json()) as TmdbResult[]
}

async function saveMatch(
  folderId: string,
  payload: {
    dirTitle: string
    plexRatingKey: string | null
    tmdbId: number | null
    tmdbPosterPath: string | null
  }
): Promise<void> {
  const res = await fetch(`/api/asset-folders/${folderId}/collections/match`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error("Failed to save match")
}

// ─── Dialog ───────────────────────────────────────────────────────────────────

export function CollectionMatchDialog({
  open,
  onOpenChange,
  dirTitle,
  folderId,
  currentMatch,
}: CollectionMatchDialogProps) {
  const [plexQuery, setPlexQuery] = React.useState("")
  const [selectedPlex, setSelectedPlex] = React.useState<SelectedPlex | null>(null)

  const [tmdbQuery, setTmdbQuery] = React.useState("")
  const [selectedTmdb, setSelectedTmdb] = React.useState<SelectedTmdb | null>(null)

  const debouncedPlexQuery = useDebounce(plexQuery, 300)
  const debouncedTmdbQuery = useDebounce(tmdbQuery, 300)

  // Reset and pre-populate when dialog opens
  React.useEffect(() => {
    if (open) {
      setSelectedPlex(
        currentMatch?.plexRatingKey
          ? { ratingKey: currentMatch.plexRatingKey, title: dirTitle }
          : null
      )
      setSelectedTmdb(
        currentMatch?.tmdbId
          ? { tmdbId: currentMatch.tmdbId, title: dirTitle, posterPath: currentMatch.tmdbPosterPath ?? null }
          : null
      )
      setPlexQuery("")
      setTmdbQuery("")
    }
  }, [open, currentMatch, dirTitle])

  const { data: plexResults, isFetching: plexFetching } = useQuery({
    queryKey: ["plex-collection-search", folderId, debouncedPlexQuery],
    queryFn: () => searchPlex(folderId, debouncedPlexQuery),
    enabled: debouncedPlexQuery.length >= 2,
    staleTime: 60_000,
  })

  const { data: tmdbResults, isFetching: tmdbFetching } = useQuery({
    queryKey: ["tmdb-collection-search", debouncedTmdbQuery],
    queryFn: () => searchTmdb(debouncedTmdbQuery),
    enabled: debouncedTmdbQuery.length >= 2,
    staleTime: 60_000,
  })

  const qc = useQueryClient()
  const saveMutation = useMutation({
    mutationFn: () =>
      saveMatch(folderId, {
        dirTitle,
        plexRatingKey: selectedPlex?.ratingKey ?? null,
        tmdbId: selectedTmdb?.tmdbId ?? null,
        tmdbPosterPath: selectedTmdb?.posterPath ?? null,
      }),
    onSuccess: () => {
      // Invalidate both: posters (isMatched changes when plexCollections row is written)
      // and collectionMatches (pre-population data for next open).
      void qc.invalidateQueries({ queryKey: ["posters", folderId] })
      void qc.invalidateQueries({ queryKey: ["collectionMatches", folderId] })
      onOpenChange(false)
    },
    onError: () => {
      toast.error("Failed to save match")
    },
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Match Collection</DialogTitle>
        </DialogHeader>

        {/* Plex section */}
        <div className="flex flex-col gap-3">
          <p className="text-sm font-medium">Plex Collection</p>
          {selectedPlex ? (
            <SelectedBadge label={selectedPlex.title} onRemove={() => setSelectedPlex(null)} />
          ) : (
            <p className="text-sm text-muted-foreground">Not linked</p>
          )}
          <Input
            placeholder="Search Plex collections…"
            value={plexQuery}
            onChange={(e) => setPlexQuery(e.target.value)}
          />
          <SearchResultList
            show={debouncedPlexQuery.length >= 2}
            isFetching={plexFetching}
            results={plexResults}
            getKey={(r) => r.ratingKey}
            getLabel={(r) => r.title}
            getDescription={(r) => r.summary}
            onSelect={(r) => {
              setSelectedPlex({ ratingKey: r.ratingKey, title: r.title })
              setPlexQuery("")
            }}
          />
        </div>

        <Separator />

        {/* TMDB section */}
        <div className="flex flex-col gap-3">
          <p className="text-sm font-medium">TMDB Collection</p>
          {selectedTmdb ? (
            <SelectedBadge label={selectedTmdb.title} onRemove={() => setSelectedTmdb(null)} />
          ) : (
            <p className="text-sm text-muted-foreground">Not linked</p>
          )}
          <Input
            placeholder="Search TMDB collections…"
            value={tmdbQuery}
            onChange={(e) => setTmdbQuery(e.target.value)}
          />
          <SearchResultList
            show={debouncedTmdbQuery.length >= 2}
            isFetching={tmdbFetching}
            results={tmdbResults}
            getKey={(r) => r.tmdbId}
            getLabel={(r) => r.title}
            onSelect={(r) => {
              setSelectedTmdb({ tmdbId: r.tmdbId, title: r.title, posterPath: r.posterPath })
              setTmdbQuery("")
            }}
          />
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
            {saveMutation.isPending && <Spinner data-icon="inline-start" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
