"use client"

import * as React from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { useQuery } from "@tanstack/react-query"
import { ImageOff } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { PosterCard } from "@/components/poster-card"
import { PosterToolbar } from "@/components/poster-toolbar"
import { usePosterFilters } from "@/hooks/use-poster-filters"
import type { PosterItem } from "@/lib/posters"
import { CARD_GAP, CARD_META_HEIGHT, GRID_PADDING, CARD_SIZE_MIN_WIDTH } from "@/lib/posters"
import type { CardSize } from "@/lib/posters"

type PosterGridProps = {
  folderId: string
}

async function fetchPosters(folderId: string, signal: AbortSignal): Promise<PosterItem[]> {
  const res = await fetch(`/api/asset-folders/${folderId}/posters`, { signal })
  if (!res.ok) throw new Error("Failed to load posters")
  return res.json() as Promise<PosterItem[]>
}

export function PosterGrid({ folderId }: PosterGridProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const [containerWidth, setContainerWidth] = React.useState(0)
  const [cardSize, setCardSize] = React.useState<CardSize>("sm")

  const { data: posters = [], isLoading, isError } = useQuery({
    queryKey: ["posters", folderId],
    queryFn: ({ signal }) => fetchPosters(folderId, signal),
    staleTime: 5 * 60 * 1000,
  })

  const {
    searchQuery, setSearchQuery,
    sortKey, setSortKey,
    posterFilter, setPosterFilter,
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
    <div className="flex h-full flex-col">
      <PosterToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        sortKey={sortKey}
        onSortChange={setSortKey}
        posterFilter={posterFilter}
        onFilterChange={setPosterFilter}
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
          <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
            <ImageOff className="size-10 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">No posters found in this folder.</p>
          </div>
        ) : displayPosters.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
            <ImageOff className="size-10 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">No posters match your search.</p>
          </div>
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
                    title={poster.title}
                    thumbUrl={poster.thumbUrl}
                    cardWidth={cardWidth}
                    hasPoster={poster.hasPoster}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}


