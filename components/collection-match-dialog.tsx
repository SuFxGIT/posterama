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

export function CollectionMatchDialog({
  open,
  onOpenChange,
  dirTitle,
  folderId,
  currentMatch,
}: CollectionMatchDialogProps) {
  const [plexQuery, setPlexQuery] = React.useState("")
  const [debouncedPlexQuery, setDebouncedPlexQuery] = React.useState("")
  const [selectedPlex, setSelectedPlex] = React.useState<SelectedPlex | null>(null)

  const [tmdbQuery, setTmdbQuery] = React.useState("")
  const [debouncedTmdbQuery, setDebouncedTmdbQuery] = React.useState("")
  const [selectedTmdb, setSelectedTmdb] = React.useState<SelectedTmdb | null>(null)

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
      setDebouncedPlexQuery("")
      setDebouncedTmdbQuery("")
    }
  }, [open, currentMatch, dirTitle])

  // Inline debounce — mirrors MatchDialog pattern
  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedPlexQuery(plexQuery), 300)
    return () => clearTimeout(timer)
  }, [plexQuery])

  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedTmdbQuery(tmdbQuery), 300)
    return () => clearTimeout(timer)
  }, [tmdbQuery])

  const { data: plexResults, isFetching: plexFetching } = useQuery({
    queryKey: ["plex-collection-search", folderId, debouncedPlexQuery],
    queryFn: () => searchPlex(folderId, debouncedPlexQuery),
    enabled: debouncedPlexQuery.length >= 2,
    staleTime: 60 * 1000,
  })

  const { data: tmdbResults, isFetching: tmdbFetching } = useQuery({
    queryKey: ["tmdb-collection-search", debouncedTmdbQuery],
    queryFn: () => searchTmdb(debouncedTmdbQuery),
    enabled: debouncedTmdbQuery.length >= 2,
    staleTime: 60 * 1000,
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
      void qc.invalidateQueries({ queryKey: ["posters", folderId] })
      void qc.invalidateQueries({ queryKey: ["collectionMatches", folderId] })
      onOpenChange(false)
    },
    onError: () => {
      toast.error("Failed to save match")
    },
  })

  const showPlexResults = debouncedPlexQuery.length >= 2
  const showTmdbResults = debouncedTmdbQuery.length >= 2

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
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="flex-1 truncate">
                {selectedPlex.title}
              </Badge>
              <Button
                variant="ghost"
                size="icon"
                className="size-6 shrink-0"
                onClick={() => setSelectedPlex(null)}
                aria-label="Remove Plex link"
              >
                <X />
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Not linked</p>
          )}
          <Input
            placeholder="Search Plex collections…"
            value={plexQuery}
            onChange={(e) => setPlexQuery(e.target.value)}
          />
          {showPlexResults && (
            <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
              {plexFetching && <Skeleton className="h-8 w-full" />}
              {!plexFetching && plexResults?.length === 0 && (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">No results</p>
              )}
              {plexResults?.map((r) => (
                <Button
                  key={r.ratingKey}
                  variant="ghost"
                  className="h-auto justify-start py-1.5"
                  onClick={() => {
                    setSelectedPlex({ ratingKey: r.ratingKey, title: r.title })
                    setPlexQuery("")
                  }}
                >
                  <div className="flex flex-col items-start">
                    <span className="text-sm">{r.title}</span>
                    {r.summary && (
                      <span className="max-w-xs truncate text-xs text-muted-foreground">
                        {r.summary}
                      </span>
                    )}
                  </div>
                </Button>
              ))}
            </div>
          )}
        </div>

        <Separator />

        {/* TMDB section */}
        <div className="flex flex-col gap-3">
          <p className="text-sm font-medium">TMDB Collection</p>
          {selectedTmdb ? (
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="flex-1 truncate">
                {selectedTmdb.title}
              </Badge>
              <Button
                variant="ghost"
                size="icon"
                className="size-6 shrink-0"
                onClick={() => setSelectedTmdb(null)}
                aria-label="Remove TMDB link"
              >
                <X />
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Not linked</p>
          )}
          <Input
            placeholder="Search TMDB collections…"
            value={tmdbQuery}
            onChange={(e) => setTmdbQuery(e.target.value)}
          />
          {showTmdbResults && (
            <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
              {tmdbFetching && <Skeleton className="h-8 w-full" />}
              {!tmdbFetching && tmdbResults?.length === 0 && (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">No results</p>
              )}
              {tmdbResults?.map((r) => (
                <Button
                  key={r.tmdbId}
                  variant="ghost"
                  className="h-auto justify-start py-1.5"
                  onClick={() => {
                    setSelectedTmdb({ tmdbId: r.tmdbId, title: r.title, posterPath: r.posterPath })
                    setTmdbQuery("")
                  }}
                >
                  <span className="text-sm">{r.title}</span>
                </Button>
              ))}
            </div>
          )}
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
