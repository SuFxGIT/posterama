"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { ChevronsUpDown } from "lucide-react"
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
            <CommandGroup>
              {allowNone && (
                <CommandItem value="No template" data-checked={value === ""} onSelect={() => choose("")}>
                  No template
                </CommandItem>
              )}
              {templates.map((t) => (
                <CommandItem
                  key={t.id}
                  value={t.id}
                  keywords={[t.name]}
                  disabled={!!t.error}
                  data-checked={value === t.id}
                  onSelect={() => choose(t.id)}
                >
                  <PosterThumb url={`/api/templates/${encodeURIComponent(t.id)}/thumb`} title={t.name} />
                  <div className="flex flex-col min-w-0">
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
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
