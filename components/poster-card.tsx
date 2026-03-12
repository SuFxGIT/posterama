"use client"

import * as React from "react"
import { ImageOff } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

type ImgState = "loading" | "loaded" | "error" | "missing"

type PosterCardProps = {
  title: string
  thumbUrl: string
  cardWidth: number
  hasPoster: boolean
}

const YEAR_RE = /\((\d{4})\)$/

function parsePosterTitle(title: string): { displayTitle: string; year: string | null } {
  const match = YEAR_RE.exec(title)
  if (!match) return { displayTitle: title, year: null }
  return { displayTitle: title.slice(0, -match[0].length).trimEnd(), year: match[1] }
}

export function PosterCard({ title, thumbUrl, cardWidth, hasPoster }: PosterCardProps) {
  const [imgState, setImgState] = React.useState<ImgState>(hasPoster ? "loading" : "missing")
  const imgHeight = Math.round(cardWidth * 1.5)
  const { displayTitle, year } = parsePosterTitle(title)

  return (
    <div style={{ width: cardWidth }} className="flex flex-col shrink-0">
      {/* Poster image */}
      <div
        style={{ height: imgHeight }}
        className="relative overflow-hidden rounded-lg"
      >
        {(imgState === "loading" || imgState === "loaded") && (
          <img
            src={thumbUrl}
            alt={title}
            loading="lazy"
            className={cn(
              "absolute inset-0 size-full object-cover transition-opacity duration-200",
              imgState === "loaded" ? "opacity-100" : "opacity-0"
            )}
            onLoad={() => setImgState("loaded")}
            onError={() => setImgState("error")}
          />
        )}

        {imgState === "loading" && (
          <Skeleton className="absolute inset-0 size-full" />
        )}

        {(imgState === "error" || imgState === "missing") && (
          <div className="absolute inset-0 flex items-center justify-center bg-muted">
            <ImageOff className="size-5 text-muted-foreground" aria-hidden="true" />
          </div>
        )}
      </div>

      {/* Metadata */}
      <div className="mt-2 flex flex-col gap-1">
        <p className="truncate text-sm leading-5 font-medium" title={displayTitle}>
          {displayTitle}
        </p>
        {year ? (
          <Badge variant="secondary">{year}</Badge>
        ) : (
          <Badge variant="outline">Collection</Badge>
        )}
      </div>
    </div>
  )
}
