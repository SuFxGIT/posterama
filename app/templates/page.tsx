"use client"

import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { LayoutTemplate, MoreHorizontal, Search, ArrowUpAZ, ArrowDownAZ, X, ChevronDown } from "lucide-react"
import { toast } from "sonner"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface TemplateEntry {
  id: string
  name: string
  description?: string
  stepCount?: number
  version?: string
  author?: string
  error?: string
}

type FilterValue = "all" | "local" | "repos"
type SortValue = "asc" | "desc"

const SORT_OPTIONS: { value: SortValue; icon: React.ElementType; label: string }[] = [
  { value: "asc", icon: ArrowUpAZ, label: "A → Z" },
  { value: "desc", icon: ArrowDownAZ, label: "Z → A" },
]

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

async function fetchTemplates(): Promise<TemplateEntry[]> {
  const res = await fetch("/api/templates")
  if (!res.ok) throw new Error("Failed to load templates")
  const data = (await res.json()) as { templates: TemplateEntry[] }
  return data.templates
}

async function deleteTemplate(id: string): Promise<void> {
  const res = await fetch(`/api/templates/${encodeURIComponent(id)}`, { method: "DELETE" })
  if (!res.ok && res.status !== 404) throw new Error("Failed to delete template")
}

async function copyToLocal(id: string): Promise<string> {
  const res = await fetch(`/api/templates/${encodeURIComponent(id)}/copy-to-local`, { method: "POST" })
  if (!res.ok) {
    const data = (await res.json()) as { error?: string }
    throw new Error(data.error ?? "Failed to copy template")
  }
  const data = (await res.json()) as { localId: string }
  return data.localId
}

// ---------------------------------------------------------------------------
// Template Card
// ---------------------------------------------------------------------------

interface TemplateCardProps {
  template: TemplateEntry
  onDelete: (id: string) => void
  onCopy: (id: string) => void
}

function TemplateCard({ template, onDelete, onCopy }: TemplateCardProps) {
  const [imgError, setImgError] = React.useState(false)
  const isLocal = template.id.startsWith("local/")
  const repoDir = isLocal ? null : (template.id.split("/").slice(1, 3).join("/") || null)

  return (
    <div
      className={cn("relative rounded-lg border overflow-hidden flex", template.error && "opacity-60")}
      style={{ aspectRatio: "3/2" }}
    >
      {/* Thumbnail — left 40% */}
      <div className="w-[40%] shrink-0 bg-muted flex items-center justify-center overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {imgError ? (
          <LayoutTemplate className="size-10 text-muted-foreground" aria-hidden="true" />
        ) : (
          <img
            src={`/api/templates/${encodeURIComponent(template.id)}/thumb`}
            alt=""
            className="w-full h-full object-cover object-center"
            onError={() => setImgError(true)}
          />
        )}
      </div>

      {/* Metadata — right 60% */}
      <div className="flex flex-col gap-1 p-3 min-w-0 flex-1">
        <p className="font-semibold text-sm leading-tight line-clamp-1">{template.name}</p>

        {template.error ? (
          <div className="flex items-start gap-1.5">
            <Badge variant="outline" className="text-amber-500 border-amber-500/50 shrink-0 text-xs">
              Invalid
            </Badge>
            <p className="text-xs text-muted-foreground line-clamp-2">{template.error}</p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground line-clamp-2 min-h-[2.5em]">
            {template.description ?? ""}
          </p>
        )}

          <div className="mt-auto flex flex-col gap-1">
          {/* Source badge */}
          {isLocal ? (
            <Badge variant="default" className="text-xs">Local</Badge>
          ) : repoDir ? (
            <Badge variant="secondary" className="text-xs">{repoDir}</Badge>
          ) : null}

          {/* ID badge */}
          <p className="text-xs font-mono text-muted-foreground truncate">{template.id}</p>

          {/* Version · Author */}
          <p className="text-xs text-muted-foreground">
            Version: {template.version ?? "—"}&nbsp;·&nbsp;Author: {template.author ?? "—"}
          </p>

          {/* Step count */}
          {template.stepCount !== undefined && (
            <p className="text-xs text-muted-foreground">{template.stepCount} steps</p>
          )}
        </div>
      </div>

      {/* Dropdown trigger */}
      <div className="absolute top-2 right-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-7" aria-label="Template actions">
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuGroup>
              {isLocal ? (
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => onDelete(template.id)}
                >
                  Delete
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => onCopy(template.id)}>
                  Copy to Local
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

function TemplateCardSkeleton() {
  return (
    <div className="rounded-lg border flex overflow-hidden" style={{ aspectRatio: "3/2" }}>
      <Skeleton className="w-[40%] rounded-none" />
      <div className="flex flex-col gap-2 p-3 flex-1">
        <Skeleton className="h-3 w-3/4" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-1/2 mt-auto" />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Empty state messages per filter
// ---------------------------------------------------------------------------

const EMPTY_MESSAGES: Record<FilterValue, { title: string; description: string }> = {
  all: {
    title: "No templates found",
    description:
      "Add a repository and sync it, or drop template folders into /config/templates/local/.",
  },
  local: {
    title: "No local templates",
    description: "Copy a template from a repository to get started.",
  },
  repos: {
    title: "No repository templates",
    description: "Add a repository and sync it to see templates here.",
  },
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function TemplatesPage() {
  const queryClient = useQueryClient()
  const [filter, setFilter] = React.useState<FilterValue>("all")
  const [search, setSearch] = React.useState("")
  const [sort, setSort] = React.useState<SortValue>("asc")
  const [deleteTarget, setDeleteTarget] = React.useState<string | null>(null)

  const { data: templates = [], isLoading } = useQuery({
    queryKey: ["templates"],
    queryFn: fetchTemplates,
    staleTime: 30_000,
  })

  const deleteMutation = useMutation({
    mutationFn: deleteTemplate,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["templates"] })
      toast.success("Template deleted")
      setDeleteTarget(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const copyMutation = useMutation({
    mutationFn: copyToLocal,
    onSuccess: (localId) => {
      void queryClient.invalidateQueries({ queryKey: ["templates"] })
      toast.success(`Copied to local as ${localId}`)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const filtered = templates
    .filter((t) => {
      if (filter === "local") return t.id.startsWith("local/")
      if (filter === "repos") return t.id.startsWith("repos/")
      return true
    })
    .filter((t) => search === "" || t.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => sort === "asc" ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name))

  const isFiltered = filter !== "all" || search !== ""
  const activeSort = SORT_OPTIONS.find((o) => o.value === sort)!
  const ActiveSortIcon = activeSort.icon
  const emptyMsg = search
    ? { title: "No templates match", description: "Try a different search term or clear the filters." }
    : EMPTY_MESSAGES[filter]

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium">Templates</h1>
      </header>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b shrink-0">
        <div className="relative flex-1 min-w-40">
          <Search
            className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search…"
            className="pl-8"
            aria-label="Search templates"
          />
        </div>

        <Separator orientation="vertical" className="h-6" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <ActiveSortIcon data-icon="inline-start" />
              {activeSort.label}
              <ChevronDown data-icon="inline-end" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuRadioGroup
              value={sort}
              onValueChange={(v) => setSort(v as SortValue)}
            >
              {SORT_OPTIONS.map(({ value, icon: Icon, label }) => (
                <DropdownMenuRadioItem key={value} value={value}>
                  <Icon />
                  {label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <Separator orientation="vertical" className="h-6" />

        <ToggleGroup
          type="single"
          variant="outline"
          value={filter}
          onValueChange={(v) => v && setFilter(v as FilterValue)}
          aria-label="Filter by source"
        >
          <ToggleGroupItem value="all">All</ToggleGroupItem>
          <ToggleGroupItem value="local">Local</ToggleGroupItem>
          <ToggleGroupItem value="repos">From Repos</ToggleGroupItem>
        </ToggleGroup>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => { setFilter("all"); setSearch("") }}
          disabled={!isFiltered}
          aria-label="Clear all filters"
          className={cn(!isFiltered && "invisible pointer-events-none")}
        >
          <X data-icon="inline-start" />
          Clear
        </Button>

        <span className="text-xs text-muted-foreground min-w-[7rem] text-right tabular-nums">
          {templates.length > 0 ? `${filtered.length} of ${templates.length}` : ""}
        </span>
      </div>

      <main id="main-content" className="flex flex-1 flex-col p-6">
        {/* Grid */}
        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <TemplateCardSkeleton key={i} />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <LayoutTemplate aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{emptyMsg.title}</EmptyTitle>
              <EmptyDescription>{emptyMsg.description}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filtered.map((t) => (
              <TemplateCard
                key={t.id}
                template={t}
                onDelete={(id) => setDeleteTarget(id)}
                onCopy={(id) => copyMutation.mutate(id)}
              />
            ))}
          </div>
        )}
      </main>

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete template?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove the template directory from{" "}
              <code>/config/templates/local/</code>. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
