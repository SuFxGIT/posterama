"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronsUpDown, Star } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { PosterThumb } from "@/components/ui/poster-thumb"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

export type TemplateEntry = {
  id: string
  name: string
  description?: string
  error?: string
  /** Starred: listed first in the pickers. */
  favorite?: boolean
}

export function useTemplates() {
  return useQuery({
    queryKey: ["templates"],
    queryFn: () =>
      fetch("/api/templates")
        .then((r) => r.json() as Promise<{ templates: TemplateEntry[] }>)
        .then((d) => d.templates),
    staleTime: 5 * 60 * 1000,
  })
}

/** Stars or unstars a template; the template list updates at once and rolls back on failure. */
export function useToggleFavorite() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, favorite }: { id: string; favorite: boolean }) => {
      const r = await fetch("/api/template-favorites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ templateId: id, favorite }),
      })
      if (!r.ok) throw new Error("Could not save the favourite")
    },
    onMutate: async ({ id, favorite }) => {
      await qc.cancelQueries({ queryKey: ["templates"] })
      const prev = qc.getQueryData<TemplateEntry[]>(["templates"])
      qc.setQueryData<TemplateEntry[]>(["templates"], (list) => list?.map((t) => (t.id === id ? { ...t, favorite } : t)))
      return { prev }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(["templates"], ctx.prev)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["templates"] }),
  })
}

/** Star button for a template; clicking it never selects the row it sits in. */
export function FavoriteStar({ template, className }: { template: TemplateEntry; className?: string }) {
  const toggle = useToggleFavorite()
  const on = !!template.favorite
  return (
    <button
      type="button"
      aria-label={on ? `Remove ${template.name} from favourites` : `Add ${template.name} to favourites`}
      aria-pressed={on}
      title={on ? "Remove from favourites" : "Add to favourites"}
      className={cn(
        "shrink-0 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        on && "text-yellow-500 hover:text-yellow-600",
        className,
      )}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        toggle.mutate({ id: template.id, favorite: !on })
      }}
    >
      <Star className={cn("size-4", on && "fill-current")} />
    </button>
  )
}

/** Searchable template combobox with thumbnails. `""` means no template (only offered when allowNone). */
export function TemplatePicker({
  value,
  onChange,
  allowNone = false,
}: {
  value: string
  onChange: (id: string) => void
  allowNone?: boolean
}) {
  const [open, setOpen] = React.useState(false)
  const { data: templates = [], isLoading } = useTemplates()
  const selected = templates.find((t) => t.id === value)

  if (isLoading) return <Skeleton className="h-9 w-full" />

  function choose(id: string) {
    onChange(id)
    setOpen(false)
  }

  const favorites = templates.filter((t) => t.favorite)

  // A favourite shows twice (Favourites and All templates); the prefix keeps the two rows apart
  function row(t: TemplateEntry, prefix: string) {
    return (
      <CommandItem
        key={prefix + t.id}
        value={prefix + t.id}
        keywords={[t.name]}
        disabled={!!t.error}
        data-checked={value === t.id}
        onSelect={() => choose(t.id)}
      >
        <PosterThumb url={`/api/templates/${encodeURIComponent(t.id)}/thumb`} title={t.name} />
        <div className="flex flex-col min-w-0 flex-1">
          <span className="truncate">{t.name}</span>
          {(t.description || t.error) && (
            <span className={cn("text-xs truncate", t.error ? "text-destructive" : "text-muted-foreground")}>
              {t.error ?? t.description}
            </span>
          )}
          {t.id.startsWith("local/") ? (
            <Badge variant="default">Local</Badge>
          ) : (
            <Badge variant="secondary">{t.id.split("/").slice(1, 3).join("/")}</Badge>
          )}
        </div>
        <FavoriteStar template={t} />
      </CommandItem>
    )
  }

  return (
    // modal: the list is portaled outside the dialog it usually sits in, and the
    // dialog's scroll lock blocks touch scrolling there (the wheel was patched with
    // stopPropagation, touch was not). A modal popover takes over the lock and
    // lets its own list scroll.
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between">
          <span className="truncate">{selected?.name ?? (allowNone ? "No template" : "Choose a template")}</span>
          <ChevronsUpDown data-icon="inline-end" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search templates..." />
          <CommandList className="max-h-[min(16rem,var(--radix-popover-content-available-height))] overscroll-contain">
            <CommandEmpty>No templates found.</CommandEmpty>
            {allowNone && (
              <CommandGroup>
                <CommandItem value="No template" data-checked={value === ""} onSelect={() => choose("")}>
                  No template
                </CommandItem>
              </CommandGroup>
            )}
            {favorites.length > 0 && (
              <CommandGroup heading="Favourites">
                {favorites.map((t) => row(t, "fav:"))}
              </CommandGroup>
            )}
            <CommandGroup heading={favorites.length > 0 ? "All templates" : undefined}>
              {templates.map((t) => row(t, ""))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
