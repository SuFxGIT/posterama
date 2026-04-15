"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { ChevronDown, ImageOff } from "lucide-react"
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
import { Spinner } from "@/components/ui/spinner"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel"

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
  seasons: { seasonNumber: number; hasPoster: boolean }[]
}

type PosterInfoDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  folderId: string
  dirTitle: string
  isMatched: boolean
  onMatchClick: () => void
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
}: PosterInfoDialogProps) {
  const encodedTitle = encodeURIComponent(dirTitle)
  const thumbUrl = `/api/asset-folders/${folderId}/thumb/${encodedTitle}`

  const { data, isLoading, isError } = useQuery<PosterInfoResponse>({
    queryKey: ["poster-info", folderId, dirTitle],
    queryFn: async () => {
      const res = await fetch(`/api/asset-folders/${folderId}/posters/${encodedTitle}/info`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<PosterInfoResponse>
    },
    enabled: open,
  })

  const isMatchedResolved = data ? data.match !== null : isMatched
  const matchLabel = isMatchedResolved ? "Fix Match" : "Match"

  const missingSeasons = data?.seasons.filter((s) => !s.hasPoster) ?? []
  const hasSeasons = (data?.seasons.length ?? 0) > 0
  const presentCount = data?.seasons.filter((s) => s.hasPoster).length ?? 0
  const totalCount = data?.seasons.length ?? 0
  const allPresent = hasSeasons && missingSeasons.length === 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl flex flex-col max-h-[90vh] p-0 gap-0" showCloseButton>

        {/* Header */}
        <DialogHeader className="flex flex-row gap-4 items-start p-6 shrink-0">
          {/* Poster thumbnail */}
          <div className="w-24 h-36 shrink-0 overflow-hidden rounded-sm bg-muted flex items-center justify-center">
            <PosterImage src={thumbUrl} alt={dirTitle} />
          </div>

          {/* Title / badges / subtitle */}
          <div className="flex-1 min-w-0 pt-0.5">
            <div className="flex items-start gap-2">
              <DialogTitle className="flex-1 leading-snug">
                {data?.media?.title ?? data?.dirTitle ?? dirTitle}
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
              </div>
            </div>
            <DialogDescription className="mt-0.5 truncate text-xs">
              {data ? `${data.folderPath}/${data.dirTitle}` : `…/${dirTitle}`}
            </DialogDescription>
          </div>
        </DialogHeader>

        <Separator className="shrink-0" />

        {/* Scrollable metadata body */}
        <div className="flex-1 overflow-y-auto min-h-0 p-6">
          {isLoading && (
            <div className="flex items-center justify-center py-12">
              <Spinner />
            </div>
          )}

          {isError && (
            <p className="text-sm text-muted-foreground text-center py-8">
              Failed to load info.
            </p>
          )}

          {data && !data.match && (
            <p className="text-sm text-muted-foreground mb-4">No TMDB match</p>
          )}

          {data?.media && (
            <>
              {/* Genre badges */}
              {data.media.genres.length > 0 && (
                <div className="flex flex-wrap gap-1 mb-4">
                  {data.media.genres.map((g) => (
                    <Badge key={g.id} variant="outline">{g.name}</Badge>
                  ))}
                </div>
              )}

              {/* Key/value grid */}
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs mb-4">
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

        {/* Season section — always visible (shrink-0), TV only */}
        {hasSeasons && (
          <>
            <Separator className="shrink-0" />
            <div className="shrink-0 p-6 pt-4">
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
                    <PopoverContent className="w-auto text-xs p-3">
                      <p className="font-medium mb-1">Missing:</p>
                      <p className="text-muted-foreground">
                        {missingSeasons.map((s) => `Season ${s.seasonNumber}`).join(" · ")}
                      </p>
                    </PopoverContent>
                  </Popover>
                )}
              </div>
              <Carousel opts={{ align: "start" }}>
                <CarouselContent className="-ml-2">
                  {data?.seasons.map((s) => (
                    <CarouselItem key={s.seasonNumber} className="pl-2 basis-1/5">
                      <div className="flex flex-col gap-1">
                        <div className="w-full aspect-[2/3] overflow-hidden rounded-sm bg-muted flex items-center justify-center">
                          {s.hasPoster ? (
                            <SeasonThumb
                              src={`/api/asset-folders/${folderId}/thumb/${encodedTitle}/season/${s.seasonNumber}`}
                            />
                          ) : (
                            <ImageOff className="size-4 text-muted-foreground" />
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground text-center">S{s.seasonNumber}</p>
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

        <Separator className="shrink-0" />

        {/* Footer */}
        <DialogFooter className="shrink-0 p-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={onMatchClick}>{matchLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PosterImage({ src, alt }: { src: string; alt: string }) {
  const [errored, setErrored] = React.useState(false)
  if (errored) {
    return <ImageOff className="size-5 text-muted-foreground" />
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className="size-full object-cover"
      onError={() => setErrored(true)}
    />
  )
}

function SeasonThumb({ src }: { src: string }) {
  const [errored, setErrored] = React.useState(false)
  if (errored) {
    return <ImageOff className="size-4 text-muted-foreground" />
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      className="size-full object-cover"
      onError={() => setErrored(true)}
    />
  )
}
