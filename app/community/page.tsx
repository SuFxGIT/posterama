"use client"

import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, ExternalLink, Eye, Info, LayoutTemplate, Loader2, Plus, RefreshCw, Search, Share2, Star, Users } from "lucide-react"
import { toast } from "sonner"
import { formatDistanceToNow } from "date-fns"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import type { CommunityRepo, CommunityTemplate } from "@/lib/community"
import { fetchRepos, addRepo, syncRepo, sameRepoUrl } from "@/lib/template-repos-client"
import {
  arrangeCommunityRepos, COMMUNITY_SHOWS, COMMUNITY_SORTS, type CommunityShow, type CommunitySort,
} from "@/lib/community-sort"

const STARTER_URL = "https://github.com/SuFxGIT/posterama-templates"
const GRID = "grid gap-4 grid-cols-[repeat(auto-fill,minmax(19rem,1fr))]"

async function fetchCommunity(refresh: boolean): Promise<CommunityRepo[]> {
  const res = await fetch(`/api/community${refresh ? "?refresh=1" : ""}`)
  const data = (await res.json()) as { repos?: CommunityRepo[]; error?: string }
  if (!res.ok) throw new Error(data.error ?? "Could not load community templates")
  return data.repos ?? []
}

function TemplateThumb({ template, size = "sm" }: { template: CommunityTemplate; size?: "sm" | "lg" }) {
  const [failed, setFailed] = React.useState(false)
  return (
    <figure className="flex min-w-0 flex-col gap-1" title={template.description ?? template.name}>
      <div className="flex aspect-[2/3] items-center justify-center overflow-hidden rounded-sm bg-muted">
        {template.thumbUrl && !failed ? (
          // eslint-disable-next-line @next/next/no-img-element -- remote GitHub thumbnail with onError fallback
          <img
            src={template.thumbUrl}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover"
            onError={() => setFailed(true)}
          />
        ) : (
          <LayoutTemplate className="size-6 text-muted-foreground" aria-hidden="true" />
        )}
      </div>
      <figcaption className={size === "lg" ? "flex flex-col gap-0.5" : "line-clamp-2 min-h-[2lh] text-xs leading-tight text-muted-foreground"}>
        {size === "lg" ? (
          <>
            <span className="truncate text-xs font-medium">{template.name}</span>
            {template.description && (
              <span className="line-clamp-2 text-xs text-muted-foreground">{template.description}</span>
            )}
          </>
        ) : (
          template.name
        )}
      </figcaption>
    </figure>
  )
}

function RepoStats({ repo }: { repo: CommunityRepo }) {
  return (
    <span className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground [&>span]:whitespace-nowrap">
      <span className="flex items-center gap-1">
        <Star className="size-3" aria-hidden="true" />
        {repo.stars}
      </span>
      <span aria-hidden="true">·</span>
      <span>{repo.templates.length} {repo.templates.length === 1 ? "template" : "templates"}</span>
      <span aria-hidden="true">·</span>
      <span>updated {formatDistanceToNow(Date.parse(repo.pushedAt), { addSuffix: true })}</span>
    </span>
  )
}

function RepoName({ repo }: { repo: CommunityRepo }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- GitHub avatar */}
      <img src={repo.avatarUrl} alt="" className="size-5 shrink-0 rounded-full" />
      <a href={repo.url} target="_blank" rel="noreferrer" className="truncate hover:underline">
        {repo.fullName}
      </a>
      <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      {repo.official && <Badge className="shrink-0">Official</Badge>}
    </span>
  )
}

function AddButton({ repo, added, adding, onAdd }: { repo: CommunityRepo; added: boolean; adding: boolean; onAdd: () => void }) {
  return added ? (
    <Button size="sm" variant="outline" disabled>
      <Check aria-hidden="true" />
      Added
    </Button>
  ) : (
    <Button size="sm" onClick={onAdd} disabled={adding} aria-label={`Add ${repo.fullName}`}>
      {adding ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
      Add
    </Button>
  )
}

const CARD_THUMBS = 4

function RepoCard({ repo, onPreview, ...add }: {
  repo: CommunityRepo; added: boolean; adding: boolean; onAdd: () => void; onPreview: () => void
}) {
  const thumbs = repo.templates.slice(0, CARD_THUMBS)
  const more = repo.templates.length - thumbs.length
  return (
    <Card className="gap-3">
      <CardHeader className="gap-1.5">
        <CardTitle className="min-w-0">
          <RepoName repo={repo} />
        </CardTitle>
        <CardDescription className="flex flex-col gap-1">
          <span className="line-clamp-2 min-h-[2lh]">{repo.description ?? "No description."}</span>
          <RepoStats repo={repo} />
        </CardDescription>
      </CardHeader>
      <CardContent className="flex-1">
        <button
          type="button"
          onClick={onPreview}
          className="grid w-full grid-cols-4 gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Preview all templates in ${repo.fullName}`}
        >
          {Array.from({ length: CARD_THUMBS }).map((_, i) =>
            thumbs[i] ? (
              <TemplateThumb key={thumbs[i].dir} template={thumbs[i]} />
            ) : (
              <div key={i} className="aspect-[2/3] rounded-sm bg-muted/40" aria-hidden="true" />
            ),
          )}
        </button>
      </CardContent>
      <CardFooter className="gap-2">
        <Button size="sm" variant="outline" onClick={onPreview}>
          <Eye aria-hidden="true" />
          Preview{more > 0 ? ` all ${repo.templates.length}` : ""}
        </Button>
        <span className="flex-1" />
        <AddButton repo={repo} {...add} />
      </CardFooter>
    </Card>
  )
}

function PreviewDialog({ repo, onOpenChange, ...add }: {
  repo: CommunityRepo | null; onOpenChange: (open: boolean) => void; added: boolean; adding: boolean; onAdd: () => void
}) {
  return (
    <Dialog open={repo != null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] flex flex-col p-0 gap-0">
        {repo && (
          <>
            <DialogHeader className="p-4 sm:p-5 pr-12 sm:pr-12 shrink-0 gap-1.5">
              <DialogTitle>
                <RepoName repo={repo} />
              </DialogTitle>
              <DialogDescription className="flex flex-col gap-1">
                {repo.description && <span>{repo.description}</span>}
                <RepoStats repo={repo} />
              </DialogDescription>
            </DialogHeader>
            <Separator />
            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
              <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-4">
                {repo.templates.map((t) => (
                  <TemplateThumb key={t.dir} template={t} size="lg" />
                ))}
              </div>
            </div>
            <Separator />
            <DialogFooter className="p-4 sm:p-5 shrink-0">
              <AddButton repo={repo} {...add} />
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

const STARTER_NEW_URL = "https://github.com/new?template_owner=SuFxGIT&template_name=posterama-templates"

function ShareBanner() {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 px-4 py-3">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-600/15 text-emerald-600 dark:text-emerald-400">
        <Share2 className="size-4" aria-hidden="true" />
      </div>
      <div className="flex min-w-48 flex-1 flex-col">
        <span className="text-sm font-medium">Share your own templates</span>
        <span className="text-xs text-muted-foreground">
          Start a repo from the starter pack and it shows up here for everyone.
        </span>
      </div>
      <div className="flex items-center gap-1">
        <Popover>
          <PopoverTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="How sharing works">
              <Info aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80">
            <PopoverHeader>
              <PopoverTitle>How sharing works</PopoverTitle>
              <PopoverDescription>The Community tab lists public GitHub repos. There is no sign-up.</PopoverDescription>
            </PopoverHeader>
            <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-4 text-xs">
              <li>
                <b>Create your repo</b> from the{" "}
                <a href={STARTER_URL} target="_blank" rel="noreferrer" className="underline">starter</a>{" "}
                (keep it public). It comes with an example template and a guide.
              </li>
              <li>Copy the Example folder, rename it, and edit its <span className="font-mono">template.yml</span>.</li>
              <li>Add a <span className="font-mono">thumb.png</span> so people can see it before adding.</li>
              <li>
                Give the repo the <span className="font-mono">posterama-templates</span> topic (the gear next to
                About). It appears here within an hour.
              </li>
            </ol>
            <a
              href={`${STARTER_URL}/blob/main/SHARING.md`}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex items-center gap-1 text-xs underline"
            >
              Full sharing guide
              <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          </PopoverContent>
        </Popover>
        <Button size="sm" asChild className="bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500">
          <a href={STARTER_NEW_URL} target="_blank" rel="noreferrer">
            <Plus aria-hidden="true" />
            Create from starter
          </a>
        </Button>
      </div>
    </div>
  )
}

export default function CommunityPage() {
  const qc = useQueryClient()
  const [search, setSearch] = React.useState("")
  const [refreshing, setRefreshing] = React.useState(false)
  const [addingUrl, setAddingUrl] = React.useState<string | null>(null)
  const [sort, setSort] = React.useState<CommunitySort>("featured")
  const [show, setShow] = React.useState<CommunityShow>("all")
  const [previewName, setPreviewName] = React.useState<string | null>(null)

  const community = useQuery({ queryKey: ["community"], queryFn: () => fetchCommunity(false), staleTime: 10 * 60 * 1000 })
  const { data: myRepos = [] } = useQuery({ queryKey: ["template-repos"], queryFn: fetchRepos })

  const repos = community.data ?? []
  const isAdded = (r: CommunityRepo) => myRepos.some((m) => sameRepoUrl(m.url, r.url))
  const filtering = search.trim() !== "" || show !== "all"
  const shown = arrangeCommunityRepos(repos, { query: search, sort, show, isAdded })
  const preview = repos.find((r) => r.fullName === previewName) ?? null

  async function refresh() {
    setRefreshing(true)
    try {
      qc.setQueryData(["community"], await fetchCommunity(true))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Refresh failed")
    } finally {
      setRefreshing(false)
    }
  }

  async function add(repo: CommunityRepo) {
    setAddingUrl(repo.url)
    try {
      const added = await addRepo({ url: repo.url, label: repo.fullName })
      void qc.invalidateQueries({ queryKey: ["template-repos"] })
      await syncRepo(added.id)
      toast.success(`${repo.fullName} added: ${repo.templates.length} ${repo.templates.length === 1 ? "template" : "templates"}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add the repository")
    } finally {
      void qc.invalidateQueries({ queryKey: ["template-repos"] })
      void qc.invalidateQueries({ queryKey: ["templates"] })
      setAddingUrl(null)
    }
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium flex-1">Community</h1>
        <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={refreshing || community.isLoading}>
          <RefreshCw className={refreshing ? "animate-spin" : undefined} aria-hidden="true" />
          Refresh
        </Button>
      </header>

      <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b shrink-0">
        <div className="relative flex-1 min-w-40">
          <Search
            className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search repos and templates…"
            className="pl-8"
            aria-label="Search community templates"
          />
        </div>
        <Select value={sort} onValueChange={(v) => setSort(v as CommunitySort)}>
          <SelectTrigger size="sm" className="w-44" aria-label="Sort">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(COMMUNITY_SORTS).map(([v, label]) => (
              <SelectItem key={v} value={v}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={show} onValueChange={(v) => setShow(v as CommunityShow)}>
          <SelectTrigger size="sm" className="w-32" aria-label="Show">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(COMMUNITY_SHOWS).map(([v, label]) => (
              <SelectItem key={v} value={v}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground min-w-[5rem] text-right tabular-nums">
          {repos.length > 0 ? `${shown.length} of ${repos.length}` : ""}
        </span>
      </div>

      <main id="main-content" className="flex flex-1 flex-col gap-4 p-6">
        <ShareBanner />

        {community.isLoading ? (
          <div className={GRID}>
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-80" />
            ))}
          </div>
        ) : community.isError ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Users aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>Couldn&apos;t load community templates</EmptyTitle>
              <EmptyDescription>{community.error.message}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" onClick={() => void community.refetch()}>
                <RefreshCw aria-hidden="true" />
                Try again
              </Button>
            </EmptyContent>
          </Empty>
        ) : shown.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Users aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{filtering ? "Nothing matches" : "No shared templates yet"}</EmptyTitle>
              <EmptyDescription>
                {filtering ? "Try a different search or filter." : "Be the first: start from the starter repo and add a template."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className={GRID}>
            {shown.map((repo) => (
              <RepoCard
                key={repo.fullName}
                repo={repo}
                added={isAdded(repo)}
                adding={addingUrl === repo.url}
                onAdd={() => void add(repo)}
                onPreview={() => setPreviewName(repo.fullName)}
              />
            ))}
          </div>
        )}
        <PreviewDialog
          repo={preview}
          onOpenChange={(open) => !open && setPreviewName(null)}
          added={preview ? isAdded(preview) : false}
          adding={preview != null && addingUrl === preview.url}
          onAdd={() => preview && void add(preview)}
        />
      </main>
    </div>
  )
}
