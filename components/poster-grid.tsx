"use client"

import * as React from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { useQuery } from "@tanstack/react-query"
import { ImageOff } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { PosterCard } from "@/components/poster-card"
import type { PosterItem } from "@/lib/posters"
import { CARD_GAP, CARD_META_HEIGHT, GRID_PADDING, MIN_CARD_WIDTH } from "@/lib/posters"

type PosterGridProps = {
  folderId: string
}

async function fetchPosters(folderId: string): Promise<PosterItem[]> {
  const res = await fetch(`/api/asset-folders/${folderId}/posters`)
  if (!res.ok) throw new Error("Failed to load posters")
  return res.json() as Promise<PosterItem[]>
}

export function PosterGrid({ folderId }: PosterGridProps) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const [containerWidth, setContainerWidth] = React.useState(0)

  const { data: posters = [], isLoading, isError } = useQuery({
    queryKey: ["posters", folderId],
    queryFn: () => fetchPosters(folderId),
    staleTime: 5 * 60 * 1000,
  })

  // Measure container width — fires on sidebar toggle and window resize
  React.useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      setContainerWidth(entry.contentRect.width)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Column and card dimensions
  const available = containerWidth - GRID_PADDING * 2
  const colCount = containerWidth > 0
    ? Math.max(2, Math.floor((available + CARD_GAP) / (MIN_CARD_WIDTH + CARD_GAP)))
    : 4
  const cardWidth = containerWidth > 0
    ? Math.floor((available - CARD_GAP * (colCount - 1)) / colCount)
    : MIN_CARD_WIDTH
  const cardHeight = Math.round(cardWidth * 1.5) + CARD_META_HEIGHT

  const virtualizer = useVirtualizer({
    count: posters.length,
    lanes: colCount,
    getScrollElement: () => containerRef.current,
    estimateSize: () => cardHeight,
    gap: CARD_GAP,
    paddingStart: GRID_PADDING,
    paddingEnd: GRID_PADDING,
    overscan: 3,
    useFlushSync: false,
  })

  if (isLoading || containerWidth === 0) {
    const skeletonCols = containerWidth > 0 ? colCount : 4
    const skeletonCardW = containerWidth > 0 ? cardWidth : MIN_CARD_WIDTH
    const skeletonCardH = Math.round(skeletonCardW * 1.5) + CARD_META_HEIGHT
    return (
      <div ref={containerRef} className="flex-1 overflow-y-auto p-4">
        <div className="flex flex-wrap" style={{ gap: CARD_GAP }}>
          {Array.from({ length: skeletonCols * 2 }).map((_, i) => (
            <Skeleton
              key={i}
              className="shrink-0 rounded-lg"
              style={{ width: skeletonCardW, height: skeletonCardH }}
            />
          ))}
        </div>
      </div>
    )
  }

  if (isError) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        Failed to load posters.
      </div>
    )
  }

  if (posters.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <ImageOff className="size-10 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm text-muted-foreground">No posters found in this folder.</p>
      </div>
    )
  }

  return (
    <div ref={containerRef} className="flex-1 overflow-y-auto">
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map((item) => {
          const poster = posters[item.index]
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
              <PosterCard title={poster.title} thumbUrl={poster.thumbUrl} cardWidth={cardWidth} hasPoster={poster.hasPoster} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
