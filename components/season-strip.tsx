"use client"

import * as React from "react"
import { ImageOff, Plus } from "lucide-react"
import { cn } from "@/lib/utils"

export type SeasonStripItem =
  { type: "season"; seasonNumber: number; name: string | null; hasPoster: boolean; tmdbVerified: boolean }

const short = (n: number) => (n === 0 ? "Specials" : `S${n}`)
const long = (n: number) => (n === 0 ? "Specials" : `Season ${n}`)

/** What the strip's heading says is being edited. */
export function editingLabel(items: SeasonStripItem[], selected: number | null): string {
  if (selected === null) return "Show poster"
  const item = items.find((i) => i.seasonNumber === selected)
  const name = item?.type === "season" ? item.name : null
  const base = long(selected)
  const withName = name && name !== base ? `${base} · ${name}` : base
  return item?.type === "season" && item.hasPoster ? withName : `${withName} (new poster)`
}

/**
 * Picks what the editor works on: the show's poster or one season's. Each tile shows the
 * poster that's there now; dashed tiles are seasons without one (click to add it).
 */
export function SeasonStrip({
  items,
  selected,
  onSelect,
  showThumbSrc,
  seasonThumbSrc,
}: {
  items: SeasonStripItem[]
  selected: number | null
  onSelect: (seasonNumber: number | null) => void
  showThumbSrc: string
  seasonThumbSrc: (seasonNumber: number) => string
}) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <p className="text-xs text-muted-foreground">
        Editing <span className="font-medium text-foreground">{editingLabel(items, selected)}</span>
      </p>
      {/* Padding inside the scroller (cancelled by the negative margin) so the
          selected tile's ring isn't clipped by overflow-x-auto */}
      <div role="radiogroup" aria-label="Poster to edit" className="-m-1 flex gap-2 overflow-x-auto p-1 pb-1.5">
        <Tile label="Show" title="Show poster" selected={selected === null} onClick={() => onSelect(null)}>
          <Thumb src={showThumbSrc} />
        </Tile>
        {items.map((s) => {
          const has = s.type === "season" && s.hasPoster
          const name = s.type === "season" && s.name && s.name !== long(s.seasonNumber) ? ` · ${s.name}` : ""
          const title = has
            ? `${long(s.seasonNumber)}${name}`
            : `${long(s.seasonNumber)}${name}: no poster yet, click to make one`
          return (
            <Tile
              key={s.seasonNumber}
              label={short(s.seasonNumber)}
              title={s.type === "season" && !s.tmdbVerified ? `${title} (not on TMDB)` : title}
              selected={selected === s.seasonNumber}
              dashed={!has}
              tag={s.type === "season" && !s.tmdbVerified ? "Not on TMDB" : undefined}
              onClick={() => onSelect(s.seasonNumber)}
            >
              {has ? (
                <Thumb src={seasonThumbSrc(s.seasonNumber)} />
              ) : (
                <Plus className="size-4 text-muted-foreground" aria-hidden="true" />
              )}
            </Tile>
          )
        })}
      </div>
    </div>
  )
}

function Tile({
  label,
  title,
  selected,
  dashed = false,
  tag,
  onClick,
  children,
}: {
  label: string
  title: string
  selected: boolean
  dashed?: boolean
  /** Small note over the thumbnail, e.g. a season file TMDB doesn't list. */
  tag?: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={title}
      title={title}
      onClick={onClick}
      className="group flex w-12 shrink-0 flex-col items-center gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        className={cn(
          "relative flex aspect-[2/3] w-full items-center justify-center overflow-hidden rounded-sm bg-muted transition",
          dashed && "border border-dashed border-muted-foreground/40 bg-transparent",
          selected ? "ring-2 ring-primary ring-offset-1 ring-offset-background" : "opacity-80 group-hover:opacity-100",
        )}
      >
        {children}
        {tag && (
          <span className="absolute inset-x-0 bottom-0 bg-black/75 px-0.5 py-px text-center text-[8px] font-medium leading-tight text-amber-300">
            {tag}
          </span>
        )}
      </span>
      <span className={cn("text-[11px] leading-none truncate max-w-full", selected ? "font-medium text-foreground" : "text-muted-foreground")}>
        {label}
      </span>
    </button>
  )
}

function Thumb({ src }: { src: string }) {
  const [errored, setErrored] = React.useState(false)
  if (errored) return <ImageOff className="size-3.5 text-muted-foreground" aria-hidden="true" />
  return (
    // Thumbnail served by the API; next/image adds nothing here.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" onError={() => setErrored(true)} />
  )
}
