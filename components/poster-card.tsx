"use client"

import * as React from "react"
import { ImageOff, Link, MoreHorizontal, Pencil, Trash2, Unlink } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

// How long the card must be mounted before we start fetching the image.
// The virtualizer unmounts items that scroll out of the overscan range — if the
// user scrolls past before this fires, cleanup cancels the timer and no request
// is made. 150 ms is enough to skip fast-scrolled items without noticeable delay
// when browsing normally.
const LOAD_DELAY_MS = 150

// "waiting" = mounted but debounce not yet fired (no request made)
// "loading" = request in flight
// "loaded"  = image displayed
// "error"   = request failed
// "missing" = no poster file on disk (hasPoster=false)
type ImgState = "waiting" | "loading" | "loaded" | "error" | "missing"

type PosterCardProps = {
  title: string
  thumbUrl: string
  cardWidth: number
  hasPoster: boolean
  onDeleteFolder?: () => void
  onEditPoster?: () => void
  isMatchEligible?: boolean  // false or undefined → no indicator shown
  isMatched?: boolean        // true → Link icon; false → Unlink icon
  onMatchClick?: () => void  // opens match dialog
}

const YEAR_RE = /\((\d{4})\)$/

function parsePosterTitle(title: string): { displayTitle: string; year: string | null } {
  const match = YEAR_RE.exec(title)
  if (!match) return { displayTitle: title, year: null }
  return { displayTitle: title.slice(0, -match[0].length).trimEnd(), year: match[1] }
}

export function PosterCard({
  title, thumbUrl, cardWidth, hasPoster,
  onDeleteFolder, onEditPoster,
  isMatchEligible, isMatched, onMatchClick,
}: PosterCardProps) {
  const [imgState, setImgState] = React.useState<ImgState>(hasPoster ? "waiting" : "missing")
  const [menuOpen, setMenuOpen] = React.useState(false)
  const imgHeight = Math.round(cardWidth * 1.5)
  const { displayTitle, year } = parsePosterTitle(title)

  React.useEffect(() => {
    if (!hasPoster) return
    const timer = setTimeout(() => setImgState("loading"), LOAD_DELAY_MS)
    return () => clearTimeout(timer)
  }, [hasPoster])

  return (
    <div style={{ width: cardWidth }} className="group flex flex-col shrink-0">
      {/* Poster image */}
      <div
        style={{ height: imgHeight }}
        className="relative overflow-hidden rounded-none"
      >
        {(imgState === "loading" || imgState === "loaded") && (
          // Virtualiser controls exact px dimensions; next/image would
          // conflict with our custom load-delay + error-state logic.
          // eslint-disable-next-line @next/next/no-img-element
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

        {(imgState === "waiting" || imgState === "loading") && (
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
        <div className="flex items-center gap-1">
          {year ? (
            <Badge variant="secondary">{year}</Badge>
          ) : (
            <Badge variant="outline">Collection</Badge>
          )}
          {isMatchEligible && (
            <button
              type="button"
              onClick={onMatchClick}
              className={cn(
                "flex size-5 items-center justify-center rounded transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isMatched ? "text-foreground" : "text-muted-foreground"
              )}
              aria-label={isMatched ? "Matched — click to manage" : "Not matched — click to match"}
            >
              {isMatched ? <Link className="size-3.5" /> : <Unlink className="size-3.5" />}
            </button>
          )}
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "ml-auto size-6 transition-opacity",
                  menuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                )}
                aria-label="Poster options"
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem disabled onSelect={onEditPoster}>
                  <Pencil />
                  Edit Poster
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem variant="destructive" onSelect={onDeleteFolder}>
                  <Trash2 />
                  Delete Folder
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  )
}
