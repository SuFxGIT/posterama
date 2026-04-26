"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { PosterResultRow, SearchDialog, SearchSection, TMDB_POSTER_BASE } from "@/components/dialog-search"
import { useDebounce } from "@/hooks/use-debounce"
import { formatTitleWithYear, type ParsedTitle } from "@/lib/utils"
import { usePosterLoading } from "@/components/poster-loading-context"

type TmdbResult = {
  tmdbId: number
  mediaType: "movie" | "tv"
  title: string
  year: number | null
  overview: string
  posterPath: string | null
  voteAverage: number
}

type MatchResult = {
  tmdbId: number
  mediaType: "movie" | "tv"
  title: string
  year: number | null
  certification: string | null
  voteAverage: number
  posterPath: string | null
}

type TmdbPreviewDetails = {
  tmdbId: number
  mediaType: "movie" | "tv"
  title: string
  year: number | null
  certification: string | null
  posterPath: string | null
  voteAverage: number
}

type SelectedMatch = {
  tmdbId: number
  mediaType: "movie" | "tv"
  title: string
  year: number | null
  voteAverage: number
}

export type MatchDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  dirTitle: string
  folderId: string
  folderType: "movie" | "tv" | "collection"
  parsedTitle: ParsedTitle
  currentMatch: MatchResult | null
}

async function fetchSearch(q: string, type: string, year?: number): Promise<TmdbResult[]> {
  const params = new URLSearchParams({ q, type })
  if (year != null) params.set("year", String(year))
  const res = await fetch(`/api/tmdb/search?${params.toString()}`)
  if (!res.ok) throw new Error("Search failed")
  return (await res.json()) as TmdbResult[]
}

async function fetchFindByImdb(imdbId: string, type: string): Promise<TmdbResult> {
  const params = new URLSearchParams({ imdb_id: imdbId, type })
  const res = await fetch(`/api/tmdb/find?${params.toString()}`)
  if (!res.ok) throw new Error("IMDB lookup failed")
  return (await res.json()) as TmdbResult
}

async function fetchDetails(tmdbId: number, type: string): Promise<TmdbPreviewDetails> {
  const params = new URLSearchParams({ id: String(tmdbId), type })
  const res = await fetch(`/api/tmdb/details?${params.toString()}`)
  if (!res.ok) throw new Error("Details fetch failed")
  return (await res.json()) as TmdbPreviewDetails
}

async function postMatch(
  folderId: string,
  payload: { title: string; tmdbId: number; mediaType: string }
): Promise<MatchResult> {
  const res = await fetch(`/api/asset-folders/${folderId}/matches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error("Failed to save match")
  return (await res.json()) as MatchResult
}

async function deleteMatch(folderId: string, title: string): Promise<void> {
  const res = await fetch(
    `/api/asset-folders/${folderId}/matches?title=${encodeURIComponent(title)}`,
    { method: "DELETE" }
  )
  if (!res.ok) throw new Error("Failed to remove match")
}


export function MatchDialog({
  open,
  onOpenChange,
  dirTitle,
  folderId,
  folderType,
  parsedTitle,
  currentMatch,
}: MatchDialogProps) {
  const qc = useQueryClient()
  const { refreshCard } = usePosterLoading()

  const [selectedMatch, setSelectedMatch] = React.useState<SelectedMatch | null>(
    currentMatch ?? null
  )
  const [query, setQuery] = React.useState(
    parsedTitle.strategy === "search" ? parsedTitle.title : ""
  )
  const [userHasEdited, setUserHasEdited] = React.useState(false)

  const debouncedQuery = useDebounce(query, 250)

  // Reset and pre-populate on open
  React.useEffect(() => {
    if (!open) return
    setSelectedMatch(currentMatch ?? null)
    setQuery(parsedTitle.strategy === "search" ? parsedTitle.title : "")
    setUserHasEdited(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Auto-resolve: tmdb-id strategy
  const tmdbIdQuery = useQuery({
    queryKey: ["tmdb-details", parsedTitle.strategy === "tmdb-id" ? parsedTitle.tmdbId : null, folderType],
    queryFn: () =>
      parsedTitle.strategy === "tmdb-id"
        ? fetchDetails(parsedTitle.tmdbId, folderType)
        : Promise.reject(new Error("not tmdb-id")),
    enabled: open && !currentMatch && parsedTitle.strategy === "tmdb-id",
    retry: false,
  })

  // Auto-resolve: imdb-id strategy
  const imdbQuery = useQuery({
    queryKey: ["tmdb-find", parsedTitle.strategy === "imdb-id" ? parsedTitle.imdbId : null, folderType],
    queryFn: () =>
      parsedTitle.strategy === "imdb-id"
        ? fetchFindByImdb(parsedTitle.imdbId, folderType)
        : Promise.reject(new Error("not imdb-id")),
    enabled: open && !currentMatch && parsedTitle.strategy === "imdb-id",
    retry: false,
  })

  // When auto-resolve succeeds, pre-populate the badge
  React.useEffect(() => {
    if (currentMatch || userHasEdited) return
    if (parsedTitle.strategy === "tmdb-id" && tmdbIdQuery.data) {
      setSelectedMatch(tmdbIdQuery.data)
    } else if (parsedTitle.strategy === "imdb-id" && imdbQuery.data) {
      setSelectedMatch(imdbQuery.data)
    }
  }, [tmdbIdQuery.data, imdbQuery.data, currentMatch, userHasEdited, parsedTitle.strategy])

  // Toast on auto-resolve error
  const autoResolveError =
    (parsedTitle.strategy === "tmdb-id" && tmdbIdQuery.isError) ||
    (parsedTitle.strategy === "imdb-id" && imdbQuery.isError)

  React.useEffect(() => {
    if (!autoResolveError || currentMatch) return
    toast.error("Could not auto-detect match — search manually")
  }, [autoResolveError, currentMatch])

  const isResolving =
    !currentMatch &&
    ((parsedTitle.strategy === "tmdb-id" && tmdbIdQuery.isLoading) ||
      (parsedTitle.strategy === "imdb-id" && imdbQuery.isLoading))

  // Search query (only fires after user edits, or for search-strategy directories)
  const searchYear =
    !userHasEdited && parsedTitle.strategy === "search" ? parsedTitle.year : undefined

  const searchQuery = useQuery({
    queryKey: ["tmdb-search", debouncedQuery, folderType, searchYear],
    queryFn: () => fetchSearch(debouncedQuery, folderType, searchYear),
    enabled: open && debouncedQuery.length > 0 && (userHasEdited || parsedTitle.strategy === "search"),
    staleTime: 60_000,
  })

  const saveMutation = useMutation({
    mutationFn: () =>
      postMatch(folderId, {
        title: dirTitle,
        tmdbId: selectedMatch!.tmdbId,
        mediaType: selectedMatch!.mediaType,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["matches", folderId] })
      void refreshCard(dirTitle)
      toast.success("Match saved")
      onOpenChange(false)
    },
    onError: () => toast.error("Failed to save match"),
  })

  const removeMutation = useMutation({
    mutationFn: () => deleteMatch(folderId, dirTitle),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["matches", folderId] })
      void refreshCard(dirTitle)
      toast.success("Match removed")
      onOpenChange(false)
    },
    onError: () => toast.error("Failed to remove match"),
  })

  return (
    <SearchDialog
      open={open}
      onOpenChange={onOpenChange}
      title={dirTitle}
      titleClassName="text-sm"
      canSave={!!selectedMatch}
      isSaving={saveMutation.isPending}
      onSave={() => saveMutation.mutate()}
      onRemove={currentMatch ? () => removeMutation.mutate() : undefined}
      isRemoving={removeMutation.isPending}
    >
      <SearchSection<TmdbResult>
        label="TMDB"
        placeholder="Search TMDB…"
        notLinkedText="Not matched"
        selectedLabel={selectedMatch ? formatTitleWithYear(selectedMatch.title, selectedMatch.year) : null}
        onRemove={() => setSelectedMatch(null)}
        isResolving={isResolving}
        query={query}
        onQueryChange={(q) => {
          setQuery(q)
          setUserHasEdited(true)
        }}
        isFetching={searchQuery.isFetching}
        results={searchQuery.data}
        getKey={(r) => r.tmdbId}
        renderItem={(r) => (
          <PosterResultRow
            posterUrl={r.posterPath ? `${TMDB_POSTER_BASE}${r.posterPath}` : null}
            title={r.title}
            year={r.year}
            description={r.overview || null}
            onSelect={() => {
              setSelectedMatch(r)
              setQuery("")
            }}
          />
        )}
        emptyText="No results found — try adjusting your search"
      />
    </SearchDialog>
  )
}
