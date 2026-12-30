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
import { PosterToolbar } from "@/components/poster-toolbar"
import { BulkApplyDialog, type BulkItem } from "@/components/bulk-apply-dialog"
import { Button } from "@/components/ui/button"
import { usePosterFilters } from "@/hooks/use-poster-filters"
import { usePersistentState, readStored, writeStored } from "@/hooks/use-persistent-state"
import { PosterLoadingContext } from "@/components/poster-loading-context"
import type { PosterItem } from "@/lib/posters"
import { CARD_GAP, CARD_META_HEIGHT, GRID_PADDING, CARD_SIZE_MIN_WIDTH } from "@/lib/posters"
import type { CardSize } from "@/lib/posters"

const isCardSize = (v: unknown): v is CardSize => v === "sm" || v === "md" || v === "lg"

/** True when a key press should go to a text field or an open dialog, not the grid. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
}

type PosterGridProps = {
  folderId: string
  folderType: "movie" | "tv" | "collection"
}

async function fetchPosters(folderId: string, signal: AbortSignal): Promise<PosterItem[]> {
  const res = await fetch(`/api/asset-folders/${folderId}/posters`, { signal })
  if (!res.ok) throw new Error("Failed to load posters")
  return (await res.json()) as PosterItem[]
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
  seasonCount?: number | null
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
  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const [containerWidth, setContainerWidth] = React.useState(0)
  const [cardSize, setCardSize] = usePersistentState<CardSize>("local", "posterama:card-size", "sm", isCardSize)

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

  const [infoDialogTitle, setInfoDialogTitle] = React.useState<string | null>(null)
  const [editPosterTitle, setEditPosterTitle] = React.useState<string | null>(null)
  const [matchDialogTitle, setMatchDialogTitle] = React.useState<string | null>(null)
  const [collectionMatchTitle, setCollectionMatchTitle] = React.useState<string | null>(null)
  const [selecting, setSelecting] = React.useState(false)
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set<string>())
  const [bulk, setBulk] = React.useState<{ heading: string; scope?: string; items: BulkItem[] } | null>(null)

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

  const restoreMutation = useMutation({
    mutationFn: async (title: string) => {
      const res = await fetch(
        `/api/asset-folders/${folderId}/posters/${encodeURIComponent(title)}/restore`,
        { method: "POST" }
      )
      if (!res.ok) throw new Error("Restore failed")
      return title
    },
    onSuccess: (title) => {
      void refreshCard(title)
      toast.success("Original poster restored")
    },
    onError: () => toast.error("Restore failed"),
  })

  function toBulkItems(dirTitles: string[]): BulkItem[] {
    const byDir = new Map(posters.map((p) => [p.dirTitle, p]))
    return dirTitles
      .filter((d) => byDir.has(d))
      .map((d) => ({ dirTitle: d, displayTitle: byDir.get(d)!.displayTitle }))
  }

  async function applyToCollection(collectionTitle: string) {
    try {
      const res = await fetch(
        `/api/asset-folders/${folderId}/collections/members?title=${encodeURIComponent(collectionTitle)}`
      )
      if (!res.ok) throw new Error()
      const { dirTitles } = (await res.json()) as { dirTitles: string[] }
      // Only the titles inside the collection; the collection's own poster is left alone
      const items = toBulkItems(dirTitles.filter((d) => d !== collectionTitle))
      if (items.length === 0) {
        toast.info(`None of ${collectionTitle}'s titles are in this folder`)
        return
      }
      setBulk({ heading: `${collectionTitle} titles`, scope: collectionTitle, items })
    } catch {
      toast.error("Could not load the collection's members")
    }
  }

  function toggleSelected(dirTitle: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(dirTitle)) next.delete(dirTitle)
      else next.add(dirTitle)
      return next
    })
  }

  function stopSelecting() {
    setSelecting(false)
    setSelected(new Set<string>())
  }

  const {
    searchQuery, setSearchQuery,
    sortKey, setSortKey,
    matchFilter, setMatchFilter,
    typeFilter, setTypeFilter,
    posterFilter, setPosterFilter,
    hideInCollections, setHideInCollections,
    clearFilters,
    isFiltered,
    displayPosters,
  } = usePosterFilters(posters, folderId)

  // "/" focuses search, unless the user is typing somewhere or a dialog is open.
  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return
      if (isTypingTarget(e.target) || document.querySelector("[role=dialog], [role=alertdialog]")) return
      e.preventDefault()
      searchInputRef.current?.focus()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [])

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

  // Scroll position per folder (sessionStorage): saved while scrolling, restored
  // once the grid has laid out with real data.
  const scrollKey = `posterama:scroll:${folderId}`
  const gridReady = !isLoading && !isError && containerWidth > 0 && displayPosters.length > 0
  const scrollRestored = React.useRef(false)

  React.useEffect(() => {
    if (!gridReady || scrollRestored.current) return
    scrollRestored.current = true
    const saved = readStored<number>("session", scrollKey)
    if (typeof saved === "number" && saved > 0) virtualizer.scrollToOffset(saved)
  }, [gridReady, scrollKey, virtualizer])

  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const onScroll = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        // Ignore scroll events before restore, or the initial top-of-page
        // position would overwrite the saved one.
        if (scrollRestored.current) writeStored("session", scrollKey, el.scrollTop)
      }, 150)
    }
    el.addEventListener("scroll", onScroll, { passive: true })
    return () => { el.removeEventListener("scroll", onScroll); clearTimeout(timer) }
  }, [scrollKey])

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
        hideInCollections={hideInCollections}
        onHideInCollectionsChange={setHideInCollections}
        isFiltered={isFiltered}
        onClearFilters={clearFilters}
        cardSize={cardSize}
        onSizeChange={setCardSize}
        total={posters.length}
        displayed={displayPosters.length}
        disabled={isLoading || isError || posters.length === 0}
        searchInputRef={searchInputRef}
        selecting={selecting}
        onToggleSelecting={() => (selecting ? stopSelecting() : setSelecting(true))}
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
                    // Virtualised slots are reused as the list filters; keying by title
                    // resets the card's image state so it never shows another title's state
                    key={poster.dirTitle}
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
                    // Specials count as a season, as in Assetory: "2 / 2" for Specials + Season 1
                    numberOfSeasons={matches[poster.dirTitle]?.seasonCount ?? matches[poster.dirTitle]?.numberOfSeasons ?? null}
                    seasonPosterCount={matches[poster.dirTitle]?.seasonPosterCount ?? null}
                    isMatchEligible={!poster.isCollection && (poster.isMatched || parseDirectoryTitle(poster.dirTitle).strategy !== "none")}
                    onInfoClick={() => setInfoDialogTitle(poster.dirTitle)}
                    onMatchClick={() => setMatchDialogTitle(poster.dirTitle)}
                    onCollectionMatchClick={() => setCollectionMatchTitle(poster.dirTitle)}
                    onRefreshData={() => refreshMutation.mutate({ title: poster.dirTitle })}
                    onEditPoster={() => setEditPosterTitle(poster.dirTitle)}
                    onApplyToCollection={poster.isCollection ? () => void applyToCollection(poster.dirTitle) : undefined}
                    onRestoreOriginal={poster.hasOriginal ? () => restoreMutation.mutate(poster.dirTitle) : undefined}
                    selectable={selecting}
                    selected={selected.has(poster.dirTitle)}
                    onToggleSelect={() => toggleSelected(poster.dirTitle)}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>
      {selecting && (
        <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-t shrink-0">
          <span className="text-xs text-muted-foreground tabular-nums">{selected.size} selected</span>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set(displayPosters.map((p) => p.dirTitle)))}>
            Select All Shown
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set<string>())} disabled={selected.size === 0}>
            Clear Selection
          </Button>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={stopSelecting}>
              Done
            </Button>
            <Button
              size="sm"
              disabled={selected.size === 0}
              onClick={() => setBulk({
                heading: `${selected.size} selected`,
                items: toBulkItems(displayPosters.map((p) => p.dirTitle).filter((d) => selected.has(d))),
              })}
            >
              Apply Template…
            </Button>
          </div>
        </div>
      )}
      {bulk && (
        <BulkApplyDialog
          open
          onOpenChange={(open) => { if (!open) setBulk(null) }}
          folderId={folderId}
          heading={bulk.heading}
          scope={bulk.scope}
          items={bulk.items}
          hasSeasons={folderType === "tv"}
        />
      )}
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
          isMatched={matches[infoDialogTitle] !== undefined || collectionMatches[infoDialogTitle]?.tmdbId != null}
          thumbSrc={posters.find((p) => p.dirTitle === infoDialogTitle)?.thumbUrl}
          onMatchClick={() => {
            if (posters.find((p) => p.dirTitle === infoDialogTitle)?.isCollection) setCollectionMatchTitle(infoDialogTitle)
            else setMatchDialogTitle(infoDialogTitle)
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
