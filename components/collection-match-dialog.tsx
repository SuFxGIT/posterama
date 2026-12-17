"use client"

import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Separator } from "@/components/ui/separator"
import { PosterResultRow, SearchDialog, SearchSection, TMDB_POSTER_BASE } from "@/components/dialog-search"
import { useDebounce } from "@/hooks/use-debounce"
import { usePosterLoading } from "@/components/poster-loading-context"

export type CollectionMatchEntry = {
  plexRatingKey: string | null
  tmdbId: number | null
  tmdbPosterPath: string | null
}

type PlexResult = { ratingKey: string; title: string; summary: string | null; thumbUrl: string }
type TmdbResult = { tmdbId: number; title: string; overview: string; posterPath: string | null }

type SelectedPlex = { ratingKey: string; title: string }
type SelectedTmdb = { tmdbId: number; title: string; posterPath: string | null }

export type CollectionMatchDialogProps = {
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
  const [selectedPlex, setSelectedPlex] = React.useState<SelectedPlex | null>(null)
  const [selectedTmdb, setSelectedTmdb] = React.useState<SelectedTmdb | null>(null)

  const [plexQuery, setPlexQuery] = React.useState("")
  const [tmdbQuery, setTmdbQuery] = React.useState("")

  const debouncedPlexQuery = useDebounce(plexQuery, 300)
  const debouncedTmdbQuery = useDebounce(tmdbQuery, 300)

  // Reset and pre-populate when dialog opens
  React.useEffect(() => {
    if (!open) return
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
    // Start with the folder name searched, so results show straight away
    setPlexQuery(dirTitle)
    setTmdbQuery(dirTitle)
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
  const { refreshCard } = usePosterLoading()
  const saveMutation = useMutation({
    mutationFn: () =>
      saveMatch(folderId, {
        dirTitle,
        plexRatingKey: selectedPlex?.ratingKey ?? null,
        tmdbId: selectedTmdb?.tmdbId ?? null,
        tmdbPosterPath: selectedTmdb?.posterPath ?? null,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["collectionMatches", folderId] })
      void refreshCard(dirTitle)
      onOpenChange(false)
    },
    onError: () => {
      toast.error("Failed to save match")
    },
  })

  return (
    <SearchDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Match Collection"
      canSave={!!selectedPlex || !!selectedTmdb}
      isSaving={saveMutation.isPending}
      onSave={() => saveMutation.mutate()}
    >
      <SearchSection<PlexResult>
        label="Plex Collection"
        placeholder="Search Plex collections…"
        selectedLabel={selectedPlex?.title ?? null}
        onRemove={() => setSelectedPlex(null)}
        query={plexQuery}
        onQueryChange={setPlexQuery}
        isFetching={plexFetching}
        results={plexResults}
        getKey={(r) => r.ratingKey}
        renderItem={(r) => (
          <PosterResultRow
            posterUrl={r.thumbUrl}
            title={r.title}
            description={r.summary}
            onSelect={() => {
              setSelectedPlex({ ratingKey: r.ratingKey, title: r.title })
              setPlexQuery("")
            }}
          />
        )}
      />

      <Separator />

      <SearchSection<TmdbResult>
        label="TMDB Collection"
        placeholder="Search TMDB collections…"
        selectedLabel={selectedTmdb?.title ?? null}
        onRemove={() => setSelectedTmdb(null)}
        query={tmdbQuery}
        onQueryChange={setTmdbQuery}
        isFetching={tmdbFetching}
        results={tmdbResults}
        getKey={(r) => r.tmdbId}
        renderItem={(r) => (
          <PosterResultRow
            posterUrl={r.posterPath ? `${TMDB_POSTER_BASE}${r.posterPath}` : null}
            title={r.title}
            description={r.overview || null}
            onSelect={() => {
              setSelectedTmdb({ tmdbId: r.tmdbId, title: r.title, posterPath: r.posterPath })
              setTmdbQuery("")
            }}
          />
        )}
      />
    </SearchDialog>
  )
}
