"use client"

import * as React from "react"
import { ImageOff, Info, Layers, Library, Link, Pencil, RefreshCw, Undo2, Unlink } from "lucide-react"
import { SiPlex, SiThemoviedatabase } from "react-icons/si"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { YEAR_BADGE_MIN_WIDTH } from "@/lib/posters"

// How long the card must be mounted before we start fetching the image.
// The virtualizer unmounts items that scroll out of the overscan range — if the
// user scrolls past before this fires, cleanup cancels the timer and no request
// is made. 150 ms is enough to skip fast-scrolled items without noticeable delay
// when browsing normally.
const LOAD_DELAY_MS = 150

// Small buttons in the poster's top corners: shown on hover, and always on
// touch screens (no hover there).
const HOVER_BUTTON_CLASS =
  "absolute top-1.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"

// "waiting" = mounted but debounce not yet fired (no request made)
// "loading" = request in flight
// "loaded"  = image displayed
// "error"   = request failed
// "missing" = no poster file on disk (hasPoster=false)
type ImgState = "waiting" | "loading" | "loaded" | "error" | "missing"

type PosterCardProps = {
  dirTitle: string       // used for: img alt, match dialog key — never rendered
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
  onEditPoster?: () => void
  isMatchEligible?: boolean
  onInfoClick?: () => void
  onMatchClick?: () => void
  onCollectionMatchClick?: () => void
  onRefreshData?: () => void
  onApplyToCollection?: () => void   // collections only
  onRestoreOriginal?: () => void     // only when Posterama kept an original
  // Selection mode: clicking the poster toggles selection instead of opening the editor
  selectable?: boolean
  selected?: boolean
  onToggleSelect?: () => void
}

export function PosterCard({
  dirTitle, displayTitle, year,
  isCollection, matchSource, plexMatched, tmdbMatched,
  thumbUrl, cardWidth, hasPoster, isRefreshing,
  numberOfSeasons, seasonPosterCount,
  onEditPoster,
  isMatchEligible, onInfoClick, onMatchClick, onCollectionMatchClick,
  onRefreshData, onApplyToCollection, onRestoreOriginal,
  selectable = false, selected = false, onToggleSelect,
}: PosterCardProps) {
  // Derived for context menu labels only
  const isMatched = isCollection
    ? (plexMatched ?? false) || (tmdbMatched ?? false)
    : matchSource != null
  const [imgState, setImgState] = React.useState<ImgState>(hasPoster ? "waiting" : "missing")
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
      {/* Poster image — click opens the editor, right-click opens the action menu */}
      <ContextMenu>
      <ContextMenuTrigger asChild>
      <div
        style={{ height: imgHeight }}
        className={cn(
          "relative overflow-hidden rounded-none",
          (selectable || onEditPoster) && "cursor-pointer",
          selected && "ring-2 ring-primary ring-inset",
        )}
        onClick={(e) => {
          if (!selectable) return onEditPoster?.()
          // The second click of a double-click would undo the first
          if (e.detail > 1) return
          onToggleSelect?.()
        }}
      >
        {(imgState === "loading" || imgState === "loaded") && (
          // Virtualiser controls exact px dimensions; next/image would
          // conflict with our custom load-delay + error-state logic.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumbUrl}
            // A native image drag would swallow a click that moved a few pixels
            draggable={false}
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

        {selectable && (
          <Checkbox
            checked={selected}
            onClick={(e) => e.stopPropagation()}
            onCheckedChange={() => onToggleSelect?.()}
            className="absolute top-1.5 left-1.5 bg-background shadow-sm"
            aria-label={`Select ${displayTitle}`}
          />
        )}
        {!selectable && onEditPoster && (
          <Button
            variant="secondary"
            size="icon-xs"
            className={HOVER_BUTTON_CLASS + " left-1.5"}
            onClick={(e) => { e.stopPropagation(); onEditPoster() }}
            aria-label="Edit poster"
            title="Edit poster"
          >
            <Pencil />
          </Button>
        )}
        {!selectable && onInfoClick && (
          <Button
            variant="secondary"
            size="icon-xs"
            className={HOVER_BUTTON_CLASS + " right-1.5"}
            onClick={(e) => { e.stopPropagation(); onInfoClick() }}
            aria-label="Info"
            title="Info"
          >
            <Info />
          </Button>
        )}
      </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuGroup>
          {onEditPoster && (
            <ContextMenuItem onSelect={onEditPoster}>
              <Pencil />
              Edit Poster
            </ContextMenuItem>
          )}
          {onInfoClick && (
            <ContextMenuItem onSelect={onInfoClick}>
              <Info />
              Info
            </ContextMenuItem>
          )}
          {onRefreshData && (
            <ContextMenuItem onSelect={onRefreshData}>
              <RefreshCw />
              Refresh Data
            </ContextMenuItem>
          )}
          {onApplyToCollection && (
            <ContextMenuItem onSelect={onApplyToCollection}>
              <Layers />
              Apply Template to Titles in Collection…
            </ContextMenuItem>
          )}
          {onRestoreOriginal && (
            <ContextMenuItem onSelect={onRestoreOriginal}>
              <Undo2 />
              Restore Original Poster
            </ContextMenuItem>
          )}
          {isCollection ? (
            onCollectionMatchClick && (
              <ContextMenuItem onSelect={onCollectionMatchClick}>
                <Library />
                {isMatched ? "Fix Match" : "Match Collection"}
              </ContextMenuItem>
            )
          ) : (
            isMatchEligible && onMatchClick && (
              <ContextMenuItem onSelect={onMatchClick}>
                <Link />
                {isMatched ? "Fix Match" : "Match"}
              </ContextMenuItem>
            )
          )}
        </ContextMenuGroup>
      </ContextMenuContent>
      </ContextMenu>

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
            // Collections are matched against Plex; a TMDB collection link is a
            // bonus (extra artwork in the editor), so only show it when present.
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="flex shrink-0 items-center">
                    {plexMatched
                      ? <SiPlex className="size-3.5 text-[var(--brand-plex)]" aria-hidden="true" />
                      : <Unlink className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    }
                  </span>
                </TooltipTrigger>
                <TooltipContent>{plexMatched ? "Plex collection" : "Not found in Plex"}</TooltipContent>
              </Tooltip>
              {tmdbMatched && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="flex shrink-0 items-center">
                      <SiThemoviedatabase className="size-3.5 text-[var(--brand-tmdb)]" aria-hidden="true" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>TMDB collection linked</TooltipContent>
                </Tooltip>
              )}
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
        </div>
      </div>
    </div>
  )
}
