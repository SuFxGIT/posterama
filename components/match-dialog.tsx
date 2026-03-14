"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { ImageOff } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import type { ParsedTitle } from "@/lib/utils"

type TmdbResult = {
  tmdbId: number
  mediaType: "movie" | "tv"
  title: string
  year: number | null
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

async function fetchDetails(tmdbId: number, type: string): Promise<TmdbPreviewDetails> {
  const params = new URLSearchParams({ id: String(tmdbId), type })
  const res = await fetch(`/api/tmdb/details?${params.toString()}`)
  if (!res.ok) throw new Error("Details fetch failed")
  return res.json() as Promise<TmdbPreviewDetails>
}

type MatchDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  dirTitle: string // raw filesystem directory name
  folderId: string
  folderType: "movie" | "tv"
  parsedTitle: ParsedTitle
  currentMatch: MatchResult | null
}

type DialogMode = "matched" | "auto-confirm" | "search"

const POSTER_BASE = "https://image.tmdb.org/t/p/w92"

async function fetchSearch(
  q: string,
  type: string,
  year?: number
): Promise<TmdbResult[]> {
  const params = new URLSearchParams({ q, type })
  if (year != null) params.set("year", String(year))
  const res = await fetch(`/api/tmdb/search?${params.toString()}`)
  if (!res.ok) throw new Error("Search failed")
  return res.json() as Promise<TmdbResult[]>
}

async function fetchFindByImdb(imdbId: string, type: string): Promise<TmdbResult> {
  const params = new URLSearchParams({ imdb_id: imdbId, type })
  const res = await fetch(`/api/tmdb/find?${params.toString()}`)
  if (!res.ok) throw new Error("IMDB lookup failed")
  return res.json() as Promise<TmdbResult>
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
  return res.json() as Promise<MatchResult>
}

async function deleteMatch(folderId: string, title: string): Promise<void> {
  const res = await fetch(
    `/api/asset-folders/${folderId}/matches?title=${encodeURIComponent(title)}`,
    { method: "DELETE" }
  )
  if (!res.ok) throw new Error("Failed to remove match")
}

function PosterThumb({ posterPath, title }: { posterPath: string | null; title: string }) {
  return posterPath ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`${POSTER_BASE}${posterPath}`}
      alt={title}
      className="h-20 w-[53px] shrink-0 rounded object-cover"
    />
  ) : (
    <div className="flex h-20 w-[53px] shrink-0 items-center justify-center rounded bg-muted">
      <ImageOff className="size-4 text-muted-foreground" aria-hidden="true" />
    </div>
  )
}

function ResultRow({
  result,
  onSelect,
  disabled,
}: {
  result: TmdbResult
  onSelect: () => void
  disabled: boolean
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      className="flex w-full items-center gap-3 rounded-md p-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
    >
      <PosterThumb posterPath={result.posterPath} title={result.title} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{result.title}</p>
        <p className="text-xs text-muted-foreground">
          {result.year ?? "Unknown year"} · ★ {result.voteAverage.toFixed(1)}
        </p>
      </div>
    </button>
  )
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

  const initialMode = (): DialogMode => {
    if (currentMatch !== null) return "matched"
    if (parsedTitle.strategy === "tmdb-id" || parsedTitle.strategy === "imdb-id")
      return "auto-confirm"
    return "search"
  }

  const [mode, setMode] = React.useState<DialogMode>(initialMode)
  const [searchInput, setSearchInput] = React.useState(
    parsedTitle.strategy === "search" ? parsedTitle.title : ""
  )
  const [debouncedInput, setDebouncedInput] = React.useState(searchInput)
  const [userHasEdited, setUserHasEdited] = React.useState(false)

  // Reset state each time the dialog opens
  React.useEffect(() => {
    if (!open) return
    setMode(initialMode())
    const initial = parsedTitle.strategy === "search" ? parsedTitle.title : ""
    setSearchInput(initial)
    setDebouncedInput(initial)
    setUserHasEdited(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  React.useEffect(() => {
    const id = setTimeout(() => setDebouncedInput(searchInput), 250)
    return () => clearTimeout(id)
  }, [searchInput])

  // IMDB ID resolution query (auto-confirm, imdb-id strategy only)
  const imdbQuery = useQuery({
    queryKey: [
      "tmdb-find",
      parsedTitle.strategy === "imdb-id" ? parsedTitle.imdbId : null,
      folderType,
    ],
    queryFn: () =>
      parsedTitle.strategy === "imdb-id"
        ? fetchFindByImdb(parsedTitle.imdbId, folderType)
        : Promise.reject(new Error("not imdb-id")),
    enabled: open && mode === "auto-confirm" && parsedTitle.strategy === "imdb-id",
    retry: false,
  })

  // tmdb-id details query (auto-confirm, tmdb-id strategy only)
  const tmdbIdDetailsQuery = useQuery({
    queryKey: [
      "tmdb-details",
      parsedTitle.strategy === "tmdb-id" ? parsedTitle.tmdbId : null,
      folderType,
    ],
    queryFn: () =>
      parsedTitle.strategy === "tmdb-id"
        ? fetchDetails(parsedTitle.tmdbId, folderType)
        : Promise.reject(new Error("not tmdb-id")),
    enabled: open && mode === "auto-confirm" && parsedTitle.strategy === "tmdb-id",
    retry: false,
  })

  // imdb-id details query — runs after imdbQuery resolves, fetches certification
  const imdbDetailsQuery = useQuery({
    queryKey: [
      "tmdb-details",
      imdbQuery.data?.tmdbId ?? null,
      folderType,
    ],
    queryFn: () =>
      imdbQuery.data
        ? fetchDetails(imdbQuery.data.tmdbId, folderType)
        : Promise.reject(new Error("no imdb result")),
    enabled:
      open &&
      mode === "auto-confirm" &&
      parsedTitle.strategy === "imdb-id" &&
      !!imdbQuery.data,
    retry: false,
  })

  // Search query (debounced, search mode only)
  const searchYear =
    !userHasEdited && parsedTitle.strategy === "search" ? parsedTitle.year : undefined

  const searchQuery = useQuery({
    queryKey: ["tmdb-search", debouncedInput, folderType, searchYear],
    queryFn: () => fetchSearch(debouncedInput, folderType, searchYear),
    enabled: open && mode === "search" && debouncedInput.length > 0,
    staleTime: 60_000,
  })

  const matchMutation = useMutation({
    mutationFn: (result: { tmdbId: number; mediaType: "movie" | "tv" }) =>
      postMatch(folderId, {
        title: dirTitle,
        tmdbId: result.tmdbId,
        mediaType: result.mediaType,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["matches", folderId] })
      toast.success("Match saved")
      onOpenChange(false)
    },
    onError: () => toast.error("Failed to save match"),
  })

  const unmatchMutation = useMutation({
    mutationFn: () => deleteMatch(folderId, dirTitle),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["matches", folderId] })
      toast.success("Match removed")
      onOpenChange(false)
    },
    onError: () => toast.error("Failed to remove match"),
  })

  const isPending = matchMutation.isPending || unmatchMutation.isPending

  const autoConfirmResult: TmdbPreviewDetails | null =
    parsedTitle.strategy === "tmdb-id"
      ? (tmdbIdDetailsQuery.data ?? null)
      : parsedTitle.strategy === "imdb-id"
        ? (imdbDetailsQuery.data ?? null)
        : null

  const isAutoConfirmLoading =
    (parsedTitle.strategy === "tmdb-id" && tmdbIdDetailsQuery.isLoading) ||
    (parsedTitle.strategy === "imdb-id" &&
      (imdbQuery.isLoading || (!!imdbQuery.data && imdbDetailsQuery.isLoading)))

  const isAutoConfirmError =
    (parsedTitle.strategy === "tmdb-id" && tmdbIdDetailsQuery.isError) ||
    (parsedTitle.strategy === "imdb-id" && (imdbQuery.isError || imdbDetailsQuery.isError))

  // On auto-confirm error: toast + redirect to search (spec §6b)
  React.useEffect(() => {
    if (!isAutoConfirmError) return
    toast.error("Could not resolve ID — try searching instead")
    setMode("search")
  }, [isAutoConfirmError]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="truncate pr-6 text-sm">{dirTitle}</DialogTitle>
        </DialogHeader>

        {/* ── Matched state ──────────────────────────────────────── */}
        {mode === "matched" && currentMatch !== null && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3 rounded-md border p-3">
              <PosterThumb posterPath={currentMatch.posterPath} title={currentMatch.title} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{currentMatch.title}</p>
                <p className="text-xs text-muted-foreground">
                  {currentMatch.year ?? "Unknown year"}
                  {currentMatch.certification ? ` · ${currentMatch.certification}` : ""}
                  {" · ★ "}
                  {currentMatch.voteAverage.toFixed(1)}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => unmatchMutation.mutate()}
                disabled={isPending}
              >
                Remove match
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setMode("search")}
                disabled={isPending}
              >
                Change match
              </Button>
            </div>
          </div>
        )}

        {/* ── Auto-confirm (tmdb-id or imdb-id strategy) ─────────── */}
        {mode === "auto-confirm" && (
          <div className="flex flex-col gap-4">
            {isAutoConfirmLoading ? (
              <div className="flex items-center gap-3 rounded-md border p-3">
                <Skeleton className="h-20 w-[53px] shrink-0 rounded" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
            ) : autoConfirmResult ? (
              <div className="flex items-center gap-3 rounded-md border p-3">
                <PosterThumb posterPath={autoConfirmResult.posterPath} title={autoConfirmResult.title} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{autoConfirmResult.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {autoConfirmResult.year ?? "Unknown year"}
                    {autoConfirmResult.certification ? ` · ${autoConfirmResult.certification}` : ""}
                    {" · ★ "}
                    {autoConfirmResult.voteAverage.toFixed(1)}
                  </p>
                </div>
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setMode("search")}
                disabled={isPending || isAutoConfirmLoading}
              >
                Search instead
              </Button>
              <Button
                size="sm"
                onClick={() => autoConfirmResult && matchMutation.mutate(autoConfirmResult)}
                disabled={isPending || !autoConfirmResult || isAutoConfirmLoading}
              >
                {matchMutation.isPending ? "Saving…" : "Confirm match"}
              </Button>
            </div>
          </div>
        )}

        {/* ── Search flow ─────────────────────────────────────────── */}
        {mode === "search" && (
          <div className="flex flex-col gap-3">
            <Input
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value)
                setUserHasEdited(true)
              }}
              placeholder="Search TMDB…"
              autoFocus
            />
            <div className="max-h-72 overflow-y-auto">
              {searchQuery.isLoading && (
                <div className="space-y-1 p-1">
                  {[...Array(3)].map((_, i) => (
                    <div key={i} className="flex items-center gap-3 p-2">
                      <Skeleton className="h-20 w-[53px] shrink-0 rounded" />
                      <div className="flex-1 space-y-2">
                        <Skeleton className="h-4 w-3/4" />
                        <Skeleton className="h-3 w-1/2" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {!searchQuery.isLoading && searchQuery.data?.length === 0 && (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  No results found — try adjusting your search
                </p>
              )}
              {searchQuery.data?.map((result) => (
                <ResultRow
                  key={result.tmdbId}
                  result={result}
                  onSelect={() => matchMutation.mutate(result)}
                  disabled={isPending}
                />
              ))}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
