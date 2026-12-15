import { cn } from "@/lib/utils"

/**
 * The Posterama mark (public/icon.png) as SVG: a disc in the current text colour with the
 * triangle cut out, so it reads on both the light and the dark sidebar.
 */
export function PosteramaLogo({ className }: { className?: string }) {
  return (
    // Wrapped so parents that size direct svg children (sidebar buttons) do not shrink it
    <span className={cn("inline-flex size-8 shrink-0", className)} aria-hidden="true">
      <svg viewBox="0 0 512 512" className="size-full!" focusable="false">
        <path fill="currentColor" fillRule="evenodd" d="M256 0a256 256 0 1 1 0 512A256 256 0 0 1 256 0ZM258 125 132 347h253Z" />
      </svg>
    </span>
  )
}
