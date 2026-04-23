"use client"

import * as React from "react"
import { ImageOff, Info, Library, Link, MoreHorizontal, Pencil, RefreshCw, Trash2, Unlink } from "lucide-react"
import { SiPlex, SiThemoviedatabase } from "react-icons/si"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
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
import { YEAR_BADGE_MIN_WIDTH } from "@/lib/posters"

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
  dirTitle: string       // used for: img alt, delete, match dialog key — never rendered
  displayTitle: string   // rendered in the <p> title element
  year: number | null
  isCollection: boolean
  matchSource?: "plex" | "tmdb-id" | "imdb-id" | "search" | "manual" | null  // regular posters
  plexMatched?: boolean   // collections only
  tmdbMatched?: boolean   // collections only
  thumbUrl: string
  cardWidth: number
  hasPoster: boolean
  isRefreshing?: boolean
  numberOfSeasons?: number | null
  seasonPosterCount?: number | null
  onDeleteFolder?: () => void
  onEditPoster?: () => void
  isMatchEligible?: boolean
  onInfoClick?: () => void
  onMatchClick?: () => void
  onCollectionMatchClick?: () => void
  onRefreshData?: () => void
}

export function PosterCard({
  dirTitle, displayTitle, year,
  isCollection, matchSource, plexMatched, tmdbMatched,
  thumbUrl, cardWidth, hasPoster, isRefreshing,
  numberOfSeasons, seasonPosterCount,
  onDeleteFolder, onEditPoster,
  isMatchEligible, onInfoClick, onMatchClick, onCollectionMatchClick,
  onRefreshData,
}: PosterCardProps) {
  // Derived for dropdown menu labels only
  const isMatched = isCollection
    ? (plexMatched ?? false) || (tmdbMatched ?? false)
    : matchSource != null
  const [imgState, setImgState] = React.useState<ImgState>(hasPoster ? "waiting" : "missing")
  const [menuOpen, setMenuOpen] = React.useState(false)
  const imgHeight = Math.round(cardWidth * 1.5)

  React.useEffect(() => {
    if (!hasPoster) return
    const timer = setTimeout(() => setImgState("loading"), LOAD_DELAY_MS)
    return () => clearTimeout(timer)
  }, [hasPoster])

  if (isRefreshing) {
    return (
      <div>
        <Skeleton className="rounded-none" style={{ height: imgHeight }} />
        <div className="mt-2 flex flex-col gap-1">
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-6 w-1/2" />
        </div>
      </div>
    )
  }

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
            alt={dirTitle}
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
          {isCollection && <Badge variant="outline">Collection</Badge>}
          {!isCollection && year && cardWidth >= YEAR_BADGE_MIN_WIDTH && <Badge variant="secondary">{year}</Badge>}
          {!isCollection && numberOfSeasons != null && numberOfSeasons > 0 && seasonPosterCount !== null && (
            <Badge variant="secondary">{seasonPosterCount} / {numberOfSeasons}</Badge>
          )}
          {isCollection ? (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="flex shrink-0 items-center">
                    {tmdbMatched
                      ? <SiThemoviedatabase className="size-3.5 text-[var(--brand-tmdb)]" aria-hidden="true" />
                      : <Unlink className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    }
                  </span>
                </TooltipTrigger>
                <TooltipContent>{tmdbMatched ? "Matched via TMDB" : "No TMDB match"}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="flex shrink-0 items-center">
                    {plexMatched
                      ? <SiPlex className="size-3.5 text-[var(--brand-plex)]" aria-hidden="true" />
                      : <Unlink className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    }
                  </span>
                </TooltipTrigger>
                <TooltipContent>{plexMatched ? "Matched via Plex" : "No Plex match"}</TooltipContent>
              </Tooltip>
            </>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="flex shrink-0 items-center">
                  {matchSource == null
                    ? <Unlink className="size-3.5 text-destructive" aria-hidden="true" />
                    : matchSource === "plex"
                      ? <SiPlex className="size-3.5 text-[var(--brand-plex)]" aria-hidden="true" />
                      : <SiThemoviedatabase className="size-3.5 text-[var(--brand-tmdb)]" aria-hidden="true" />
                  }
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {matchSource == null
                  ? "Unmatched"
                  : matchSource === "plex"
                    ? "Matched via Plex"
                    : "Matched via TMDB"
                }
              </TooltipContent>
            </Tooltip>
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
                {onInfoClick && (
                  <DropdownMenuItem onSelect={onInfoClick}>
                    <Info />
                    Info
                  </DropdownMenuItem>
                )}
                {onEditPoster && (
                  <DropdownMenuItem onSelect={onEditPoster}>
                    <Pencil />
                    Edit Poster
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={onRefreshData}>
                  <RefreshCw />
                  Refresh Data
                </DropdownMenuItem>
                {isCollection ? (
                  <DropdownMenuItem onSelect={onCollectionMatchClick}>
                    <Library />
                    {isMatched ? "Fix Match" : "Match Collection"}
                  </DropdownMenuItem>
                ) : (
                  isMatchEligible && (
                    <DropdownMenuItem onSelect={onMatchClick}>
                      <Link />
                      {isMatched ? "Fix Match" : "Match"}
                    </DropdownMenuItem>
                  )
                )}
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
