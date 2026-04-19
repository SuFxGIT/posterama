"use client"

import * as React from "react"
import { ImageOff } from "lucide-react"

export function PosterThumb({ url, title }: { url: string | null; title: string }) {
  const [errored, setErrored] = React.useState(false)

  if (url && !errored) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={title}
        className="h-20 w-[53px] shrink-0 rounded object-cover"
        onError={() => setErrored(true)}
      />
    )
  }

  return (
    <div className="flex h-20 w-[53px] shrink-0 items-center justify-center rounded bg-muted">
      <ImageOff className="size-4 text-muted-foreground" aria-hidden="true" />
    </div>
  )
}
