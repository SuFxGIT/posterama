"use client"

import * as React from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { ImageOff } from "lucide-react"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { toast } from "sonner"
import { Skeleton } from "@/components/ui/skeleton"
import { PosterCard } from "@/components/poster-card"
import { MatchDialog } from "@/components/match-dialog"
import { CollectionMatchDialog } from "@/components/collection-match-dialog"
import { PosterInfoDialog } from "@/components/poster-info-dialog"
import { PosterEditorDialog } from "@/components/poster-editor-dialog"
import type { CollectionMatchEntry } from "@/components/collection-match-dialog"
import { parseDirectoryTitle } from "@/lib/utils"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { PosterToolbar } from "@/components/poster-toolbar"
import { usePosterFilters } from "@/hooks/use-poster-filters"
import { PosterLoadingContext } from "@/components/poster-loading-context"
import type { PosterItem } from "@/lib/posters"
import { CARD_GAP, CARD_META_HEIGHT, GRID_PADDING, CARD_SIZE_MIN_WIDTH } from "@/lib/posters"
import type { CardSize } from "@/lib/posters"

type PosterGridProps = {
  folderId: string
  folderType: "movie" | "tv" | "collection"
}

async function fetchPosters(folderId: string, signal: AbortSignal): Promise<PosterItem[]> {
  const res = await fetch(`/api/asset-folders/${folderId}/posters`, { signal })
  if (!res.ok) throw new Error("Failed to load posters")
  return (await res.json()) as PosterItem[]
}

async function deletePosterTitle(folderId: string, title: string): Promise<void> {
  const res = await fetch(
    `/api/asset-folders/${folderId}/posters/${encodeURIComponent(title)}`,
    { method: "DELETE" }
  )
  if (!res.ok) throw new Error("Failed to delete title")
}

type MatchEntry = {
  tmdbId: number
  mediaType: "movie" | "tv"
  title: string
  year: number | null
  genres: { id: number; name: string }[]
  certification: string | null
  voteAverage: number
  posterPath: string | null
  matchSource: "plex" | "tmdb-id" | "imdb-id" | "search" | "manual" | null
  numberOfSeasons: number | null
  seasonPosterCount: number | null
}

async function fetchMatches(folderId: string): Promise<Record<string, MatchEntry>> {
  const res = await fetch(`/api/asset-folders/${folderId}/matches`)
  if (!res.ok) throw new Error("Failed to load matches")
  return (await res.json()) as Record<string, MatchEntry>
}

async function fetchCollectionMatches(
  folderId: string
): Promise<Record<string, CollectionMatchEntry>> {
  const res = await fetch(`/api/asset-folders/${folderId}/collections`)
  if (!res.ok) throw new Error("Failed to load collection matches")
  return (await res.json()) as Record<string, CollectionMatchEntry>
}

export function PosterGrid({ folderId, folderType }: PosterGridProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const [containerWidth, setContainerWidth] = React.useState(0)
  const [cardSize, setCardSize] = React.useState<CardSize>("sm")

  const { data: posters = [], isLoading, isError } = useQuery({
    queryKey: ["posters", folderId],
    queryFn: ({ signal }) => fetchPosters(folderId, signal),
    staleTime: 5 * 60 * 1000,
  })

  const { data: matches = {} } = useQuery<Record<string, MatchEntry>>({
    queryKey: ["matches", folderId],
    queryFn: () => fetchMatches(folderId),
    staleTime: 5 * 60 * 1000,
  })

  const { data: collectionMatches = {} } = useQuery<Record<string, CollectionMatchEntry>>({
    queryKey: ["collectionMatches", folderId],
    queryFn: () => fetchCollectionMatches(folderId),
    staleTime: 5 * 60 * 1000,
  })

  const [pendingDelete, setPendingDelete] = React.useState<string | null>(null)
  const [infoDialogTitle, setInfoDialogTitle] = React.useState<string | null>(null)
  const [editPosterTitle, setEditPosterTitle] = React.useState<string | null>(null)
  const [matchDialogTitle, setMatchDialogTitle] = React.useState<string | null>(null)
  const [collectionMatchTitle, setCollectionMatchTitle] = React.useState<string | null>(null)

  const qc = useQueryClient()

  const [loadingTitles, setLoadingTitles] = React.useState<ReadonlySet<string>>(new Set<string>())

  const refreshCard = React.useCallback(async (title: string) => {
    setLoadingTitles(prev => new Set(prev).add(title))
    try {
      await qc.invalidateQueries({ queryKey: ["posters", folderId] })
    } finally {
      setLoadingTitles(prev => { const s = new Set(prev); s.delete(title); return s })
    }
  }, [qc, folderId])

  const ctxValue = React.useMemo(() => ({ refreshCard }), [refreshCard])

  const deleteMutation = useMutation({
    mutationFn: (title: string) => deletePosterTitle(folderId, title),
    onSuccess: () => {
      toast.success("Title deleted")
      void qc.invalidateQueries({ queryKey: ["posters", folderId] })
      setPendingDelete(null)
    },
    onError: () => {
      toast.error("Failed to delete title")
      setPendingDelete(null)
    },
  })

  const refreshMutation = useMutation({
    mutationFn: async ({ title }: { title: string }) => {
      const res = await fetch(
        `/api/asset-folders/${folderId}/posters/${encodeURIComponent(title)}/refresh`,
        { method: "POST" }
      )
      if (!res.ok) throw new Error("Refresh failed")
    },
    onSuccess: (_, { title }) => {
      void refreshCard(title)
      void qc.invalidateQueries({ queryKey: ["poster-info", folderId, title] })
      toast.success("Data refreshed")
    },
    onError: () => {
      toast.error("Refresh failed")
    },
  })

  const {
    searchQuery, setSearchQuery,
    sortKey, setSortKey,
    matchFilter, setMatchFilter,
    typeFilter, setTypeFilter,
    posterFilter, setPosterFilter,
    clearFilters,
    isFiltered,
    displayPosters,
  } = usePosterFilters(posters)

  // Measure scroll container width. rAF-debounced so rapid resize events
  // are coalesced into one update per animation frame (~60fps max).
  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let rafId: number
    const ro = new ResizeObserver(([entry]) => {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        setContainerWidth(entry.contentRect.width)
      })
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(rafId)
    }
  }, [])

  const minCardWidth = CARD_SIZE_MIN_WIDTH[cardSize]
  const available = containerWidth - GRID_PADDING * 2
  const colCount = containerWidth > 0
    ? Math.max(2, Math.floor((available + CARD_GAP) / (minCardWidth + CARD_GAP)))
    : 4
  const cardWidth = containerWidth > 0
    ? Math.floor((available - CARD_GAP * (colCount - 1)) / colCount)
    : minCardWidth
  const cardHeight = Math.round(cardWidth * 1.5) + CARD_META_HEIGHT

  const virtualizer = useVirtualizer({
    count: displayPosters.length,
    lanes: colCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => cardHeight,
    gap: CARD_GAP,
    paddingStart: GRID_PADDING,
    paddingEnd: GRID_PADDING,
    overscan: 3,
    useFlushSync: false,
  })

  return (
    <PosterLoadingContext.Provider value={ctxValue}>
      <div className="flex h-full flex-col">
      <PosterToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        sortKey={sortKey}
        onSortChange={setSortKey}
        matchFilter={matchFilter}
        onMatchFilterChange={setMatchFilter}
        typeFilter={typeFilter}
        onTypeFilterChange={setTypeFilter}
        posterFilter={posterFilter}
        onPosterFilterChange={setPosterFilter}
        isFiltered={isFiltered}
        onClearFilters={clearFilters}
        cardSize={cardSize}
        onSizeChange={setCardSize}
        total={posters.length}
        displayed={displayPosters.length}
        disabled={isLoading || isError || posters.length === 0}
      />

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto">
        {isLoading || containerWidth === 0 ? (
          <div className="flex flex-wrap p-4" style={{ gap: CARD_GAP }}>
            {Array.from({ length: colCount * 2 }).map((_, i) => (
              <Skeleton
                key={i}
                className="shrink-0 rounded-none"
                style={{ width: cardWidth, height: cardHeight }}
              />
            ))}
          </div>
        ) : isError ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            Failed to load posters.
          </div>
        ) : posters.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ImageOff aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No Posters</EmptyTitle>
              <EmptyDescription>No posters found in this folder.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : displayPosters.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ImageOff aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No Results</EmptyTitle>
              <EmptyDescription>No posters match your search.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((item) => {
              const poster = displayPosters[item.index]
              const x = item.lane * (cardWidth + CARD_GAP) + GRID_PADDING
              return (
                <div
                  key={item.key}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: x,
                    width: cardWidth,
                    height: item.size,
                    transform: `translateY(${item.start}px)`,
                  }}
                >
                  <PosterCard
                    dirTitle={poster.dirTitle}
                    displayTitle={poster.displayTitle}
                    year={poster.year}
                    isCollection={poster.isCollection}
                    matchSource={poster.isCollection ? undefined : (matches[poster.dirTitle]?.matchSource ?? null)}
                    plexMatched={poster.isCollection ? !!collectionMatches[poster.dirTitle]?.plexRatingKey : undefined}
                    tmdbMatched={poster.isCollection ? !!collectionMatches[poster.dirTitle]?.tmdbId : undefined}
                    thumbUrl={poster.thumbUrl}
                    cardWidth={cardWidth}
                    hasPoster={poster.hasPoster}
                    isRefreshing={loadingTitles.has(poster.dirTitle)}
                    numberOfSeasons={matches[poster.dirTitle]?.numberOfSeasons ?? null}
                    seasonPosterCount={matches[poster.dirTitle]?.seasonPosterCount ?? null}
                    onDeleteFolder={() => setPendingDelete(poster.dirTitle)}
                    isMatchEligible={!poster.isCollection && (poster.isMatched || parseDirectoryTitle(poster.dirTitle).strategy !== "none")}
                    onInfoClick={() => setInfoDialogTitle(poster.dirTitle)}
                    onMatchClick={() => setMatchDialogTitle(poster.dirTitle)}
                    onCollectionMatchClick={() => setCollectionMatchTitle(poster.dirTitle)}
                    onRefreshData={() => refreshMutation.mutate({ title: poster.dirTitle })}
                    onEditPoster={() => setEditPosterTitle(poster.dirTitle)}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>
      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => { if (!open) setPendingDelete(null) }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &quot;{pendingDelete}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{pendingDelete}&quot; and its poster will be permanently deleted from disk. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setPendingDelete(null)}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => { if (pendingDelete) deleteMutation.mutate(pendingDelete) }}
            >
              {deleteMutation.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {matchDialogTitle !== null && (
        <MatchDialog
          open
          onOpenChange={(open) => { if (!open) setMatchDialogTitle(null) }}
          dirTitle={matchDialogTitle}
          folderId={folderId}
          folderType={folderType}
          parsedTitle={parseDirectoryTitle(matchDialogTitle)}
          currentMatch={matches[matchDialogTitle] ?? null}
        />
      )}
      {collectionMatchTitle !== null && (
        <CollectionMatchDialog
          open
          onOpenChange={(open) => { if (!open) setCollectionMatchTitle(null) }}
          dirTitle={collectionMatchTitle}
          folderId={folderId}
          currentMatch={collectionMatches[collectionMatchTitle] ?? null}
        />
      )}
      {infoDialogTitle !== null && (
        <PosterInfoDialog
          open
          onOpenChange={(open) => { if (!open) setInfoDialogTitle(null) }}
          folderId={folderId}
          dirTitle={infoDialogTitle}
          isMatched={matches[infoDialogTitle] !== undefined}
          onMatchClick={() => {
            setMatchDialogTitle(infoDialogTitle)
            setInfoDialogTitle(null)
          }}
        />
      )}
      {editPosterTitle !== null && (
        <PosterEditorDialog
          open={!!editPosterTitle}
          onOpenChange={(open) => { if (!open) setEditPosterTitle(null) }}
          folderId={folderId}
          dirTitle={editPosterTitle}
          folderType={folderType}
        />
      )}
      </div>
    </PosterLoadingContext.Provider>
  )
}
