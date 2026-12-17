"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { AlertCircle, CheckCircle2, ChevronDown, Database, ImageOff, Loader2, XCircle } from "lucide-react"
import { formatDistanceToNow } from "date-fns"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel"
import { useDialogAutoRefresh } from "@/hooks/use-dialog-auto-refresh"
import { ScrollArea } from "@/components/ui/scroll-area"

type PosterInfoResponse = {
  dirTitle: string
  folderLabel: string
  folderPath: string
  match: {
    tmdbId: number
    mediaType: "movie" | "tv"
    matchSource: string | null
    matchedAt: number
  } | null
  media: {
    title: string
    originalTitle: string | null
    year: number | null
    overview: string | null
    tagline: string | null
    genres: { id: number; name: string }[]
    runtime: number | null
    voteAverage: number | null
    imdbId: string | null
    certification: string | null
    status: string | null
    originalLanguage: string | null
    numberOfSeasons: number | null
    numberOfEpisodes: number | null
    firstAirDate: string | null
    lastAirDate: string | null
    inProduction: boolean | null
    networks: { id: number; name: string }[]
  } | null
  seasons: { seasonNumber: number; name: string | null; hasPoster: boolean }[]
  syncedAt: number | null
  collection: {
    id: string
    tmdbId: number | null
    name: string | null
    overview: string | null
    members: { title: string; year: number | null; inPlex: boolean }[]
  } | null
}

type PosterInfoDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  folderId: string
  dirTitle: string
  isMatched: boolean
  /** Movie/TV match dialog; omit for collections (Plex links them automatically). */
  onMatchClick?: () => void
  /** The grid's versioned thumb URL, so a changed poster is never served from the browser cache. */
  thumbSrc?: string
}

function MetaRow({ label, value }: { label: string; value: React.ReactNode }) {
  if (value === null || value === undefined || value === "") return null
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </>
  )
}

export function PosterInfoDialog({
  open,
  onOpenChange,
  folderId,
  dirTitle,
  isMatched,
  onMatchClick,
  thumbSrc,
}: PosterInfoDialogProps) {
  const encodedTitle = encodeURIComponent(dirTitle)
  const thumbUrl = thumbSrc ?? `/api/asset-folders/${folderId}/thumb/${encodedTitle}`

  const { isRefreshing, isError: isRefreshError, retry } =
    useDialogAutoRefresh(folderId, dirTitle, open)

  const { data, isLoading, isError, dataUpdatedAt } = useQuery<PosterInfoResponse>({
    queryKey: ["poster-info", folderId, dirTitle],
    queryFn: async () => {
      const res = await fetch(`/api/asset-folders/${folderId}/posters/${encodedTitle}/info`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<PosterInfoResponse>
    },
    enabled: open,
    staleTime: Infinity,
  })

  const showSkeleton = isLoading

  // A collection is matched once it is linked to a TMDB collection.
  const isMatchedResolved = data ? data.match !== null || data.collection?.tmdbId != null : isMatched
  const matchLabel = isMatchedResolved ? "Fix Match" : data?.collection ? "Match Collection" : "Match"

  const missingSeasons = data?.seasons.filter((s) => !s.hasPoster) ?? []
  const hasSeasons = (data?.seasons.length ?? 0) > 0
  const presentCount = data?.seasons.filter((s) => s.hasPoster).length ?? 0
  const totalCount = data?.seasons.length ?? 0
  const allPresent = hasSeasons && missingSeasons.length === 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="sm:max-w-3xl flex flex-col max-h-[90vh] p-0 gap-0">

        {/* Header — text only, no poster */}
        <DialogHeader className="p-4 sm:p-5 shrink-0">
          <div className="flex items-start gap-2">
            <DialogTitle className="flex-1 leading-snug text-balance">
              {data?.media?.title ?? data?.collection?.name ?? data?.dirTitle ?? dirTitle}
              {data?.media?.year ? (
                <span className="text-muted-foreground font-normal ml-1.5">
                  {data.media.year}
                </span>
              ) : null}
            </DialogTitle>
            <div className="flex items-center gap-1 shrink-0">
              {data?.folderLabel && <Badge variant="outline">{data.folderLabel}</Badge>}
              {data?.match?.mediaType && (
                <Badge variant="secondary">
                  {data.match.mediaType === "tv" ? "TV" : "Movie"}
                </Badge>
              )}
              {isRefreshing
                ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                : isRefreshError
                  ? <AlertCircle className="size-3.5 text-destructive" />
                  : <Database className="size-3.5 text-muted-foreground" />}
            </div>
          </div>
          <DialogDescription className="mt-0.5 truncate text-xs">
            {data ? `${data.folderPath}/${data.dirTitle}` : `…/${dirTitle}`}
          </DialogDescription>
        </DialogHeader>

        <Separator className="shrink-0" />

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto min-h-0 p-4 sm:p-6 overscroll-contain">
          {showSkeleton && (
            <div className="flex gap-4 sm:gap-5">
              <Skeleton className="w-28 sm:w-36 aspect-[2/3] rounded-sm shrink-0" />
              <div className="flex-1 min-w-0 flex flex-col gap-2">
                <div className="flex gap-1">
                  <Skeleton className="h-5 w-16" />
                  <Skeleton className="h-5 w-20" />
                </div>
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-2/3" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-12 w-full mt-1" />
              </div>
            </div>
          )}

          {isRefreshError && !isRefreshing && !data && (
            <p className="text-sm text-muted-foreground text-center py-8">
              Refresh failed.{" "}
              <Button variant="link" size="sm" className="h-auto p-0" onClick={retry}>
                Retry
              </Button>
            </p>
          )}

          {isError && (
            <p className="text-sm text-muted-foreground text-center py-8">
              Failed to load info.
            </p>
          )}

          {/* Poster + metadata side by side */}
          {data && (
            <div className="flex gap-4 sm:gap-5 mb-4">
              {/* Poster — width-constrained, height flows from natural image ratio */}
              <div className="w-28 sm:w-36 shrink-0">
                <PosterImage src={thumbUrl} alt={dirTitle} />
              </div>

              {/* Metadata column */}
              <div className="flex-1 min-w-0">
                {!data.match && !data.collection && (
                  <p className="text-sm text-muted-foreground mb-3">No TMDB match</p>
                )}
                {data.collection && data.collection.tmdbId == null && (
                  <p className="text-sm text-muted-foreground mb-3">No TMDB collection match</p>
                )}

                {data.media && (
                  <>
                    {/* Genre badges */}
                    {data.media.genres.length > 0 && (
                      <div className="flex flex-wrap gap-1 mb-3">
                        {data.media.genres.map((g) => (
                          <Badge key={g.id} variant="outline">{g.name}</Badge>
                        ))}
                      </div>
                    )}

                    {/* Key/value grid */}
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs mb-3">
                      <MetaRow label="Rating" value={data.media.voteAverage ? `${data.media.voteAverage.toFixed(1)} / 10` : null} />
                      <MetaRow label="Runtime" value={data.media.runtime ? `${data.media.runtime} min` : null} />
                      <MetaRow label="Status" value={data.media.status} />
                      <MetaRow label="Language" value={data.media.originalLanguage} />
                      <MetaRow label="Certification" value={data.media.certification} />
                      <MetaRow label="IMDB" value={data.media.imdbId} />
                      <MetaRow label="TMDB ID" value={data.match?.tmdbId} />
                      <MetaRow label="Matched via" value={data.match?.matchSource} />
                      {data.media.firstAirDate && (
                        <MetaRow label="First air" value={data.media.firstAirDate} />
                      )}
                      {data.media.lastAirDate && (
                        <MetaRow label="Last air" value={data.media.lastAirDate} />
                      )}
                      {data.media.inProduction !== null && (
                        <MetaRow label="In production" value={data.media.inProduction ? "Yes" : "No"} />
                      )}
                      {data.media.networks && data.media.networks.length > 0 && (
                        <MetaRow label="Networks" value={data.media.networks.map((n) => n.name).join(", ")} />
                      )}
                      {data.media.numberOfSeasons !== null && (
                        <MetaRow
                          label="Seasons"
                          value={`${data.media.numberOfSeasons}${data.media.numberOfEpisodes !== null ? ` (${data.media.numberOfEpisodes} eps)` : ""}`}
                        />
                      )}
                    </dl>

                    {/* Overview */}
                    {data.media.overview && (
                      <p className="text-xs leading-relaxed mb-2">{data.media.overview}</p>
                    )}

                    {/* Tagline */}
                    {data.media.tagline && (
                      <p className="text-xs text-muted-foreground italic">{data.media.tagline}</p>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {!data?.media && data?.collection?.overview && (
            <p className="text-xs leading-relaxed mb-2">{data.collection.overview}</p>
          )}

          {/* Season carousel — inside scroll area, TV only */}
          {hasSeasons && (
            <>
              <Separator className="my-4" />
              <div>
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-medium">Season Posters</p>
                  {allPresent ? (
                    <span className="text-xs text-muted-foreground">
                      {presentCount} / {totalCount} seasons
                    </span>
                  ) : (
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button variant="ghost" size="sm" className="h-6 text-xs px-2">
                          {presentCount} / {totalCount} seasons <ChevronDown className="inline size-3 ml-0.5" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-48 p-3">
                        <p className="text-xs font-medium mb-2">Season Posters</p>
                        <ul className="flex flex-col gap-1">
                          {data?.seasons.map((s) => (
                            <li key={s.seasonNumber} className="flex items-center gap-2 text-xs">
                              {s.hasPoster
                                ? <CheckCircle2 className="size-3.5 text-green-500 shrink-0" />
                                : <XCircle className="size-3.5 text-destructive shrink-0" />}
                              <span className={s.hasPoster ? "" : "text-muted-foreground"}>
                                {s.name ?? `Season ${s.seasonNumber}`}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </PopoverContent>
                    </Popover>
                  )}
                </div>
                <Carousel opts={{ align: "start" }}>
                  <CarouselContent className="-ml-2">
                    {data?.seasons.map((s) => (
                      <CarouselItem key={s.seasonNumber} className="pl-2 basis-1/4 sm:basis-1/5">
                        <div className="flex flex-col gap-1">
                          <div className="relative w-full aspect-[2/3] overflow-hidden rounded-sm bg-muted">
                            {s.hasPoster ? (
                              <SeasonThumb
                                src={`/api/asset-folders/${folderId}/thumb/${encodedTitle}/season/${s.seasonNumber}?v=${dataUpdatedAt}`}
                              />
                            ) : (
                              <div className="absolute inset-0 flex items-center justify-center">
                                <ImageOff className="size-4 text-muted-foreground" />
                              </div>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground text-center truncate" title={s.name ?? `Season ${s.seasonNumber}`}>
                            {s.name ?? `S${s.seasonNumber}`}
                          </p>
                        </div>
                      </CarouselItem>
                    ))}
                  </CarouselContent>
                  <CarouselPrevious className="-left-3" />
                  <CarouselNext className="-right-3" />
                </Carousel>
              </div>
            </>
          )}

          {(data?.collection?.members.length ?? 0) > 0 && (
            <>
              <Separator className="my-4" />
              <div>
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-medium">Collection Members</p>
                  <span className="text-xs text-muted-foreground">
                    {data!.collection!.tmdbId != null
                      ? `${data!.collection!.members.filter((m) => m.inPlex).length} / ${data!.collection!.members.length} in Plex`
                      : `${data!.collection!.members.length} in Plex`}
                  </span>
                </div>
                <ScrollArea className="max-h-64">
                  <ul className="flex flex-col gap-1">
                    {data!.collection!.members.map((m) => (
                      <li key={m.title} className="flex items-center gap-2 text-xs">
                        {m.inPlex
                          ? <CheckCircle2 className="size-3.5 text-green-500 shrink-0" />
                          : <XCircle className="size-3.5 text-destructive shrink-0" />}
                        <span className={m.inPlex ? "" : "text-muted-foreground"}>
                          {m.title}{m.year ? ` (${m.year})` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </ScrollArea>
              </div>
            </>
          )}
        </div>

        <Separator className="shrink-0" />

        {/* Footer */}
        <DialogFooter className="shrink-0 p-4 sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {data?.syncedAt != null
              ? `Synced ${formatDistanceToNow(new Date(data.syncedAt), { addSuffix: true })}`
              : ""}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            {onMatchClick && <Button onClick={onMatchClick}>{matchLabel}</Button>}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PosterImage({ src, alt }: { src: string; alt: string }) {
  const [errored, setErrored] = React.useState(false)
  if (errored) {
    return (
      <div className="w-full aspect-[2/3] rounded-sm bg-muted flex items-center justify-center">
        <ImageOff className="size-5 text-muted-foreground" />
      </div>
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className="w-full h-auto block rounded-sm"
      onError={() => setErrored(true)}
    />
  )
}

function SeasonThumb({ src }: { src: string }) {
  const [errored, setErrored] = React.useState(false)
  if (errored) {
    return (
      <div className="absolute inset-0 flex items-center justify-center">
        <ImageOff className="size-4 text-muted-foreground" />
      </div>
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      className="absolute inset-0 size-full object-cover"
      onError={() => setErrored(true)}
    />
  )
}
