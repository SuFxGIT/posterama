"use client"

import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, ExternalLink, LayoutTemplate, Loader2, Plus, RefreshCw, Search, Star, Users } from "lucide-react"
import { toast } from "sonner"
import { formatDistanceToNow } from "date-fns"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area"
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import type { CommunityRepo, CommunityTemplate } from "@/lib/community"
import { fetchRepos, addRepo, syncRepo, sameRepoUrl } from "@/lib/template-repos-client"

const STARTER_URL = "https://github.com/SuFxGIT/posterama-templates"

async function fetchCommunity(refresh: boolean): Promise<CommunityRepo[]> {
  const res = await fetch(`/api/community${refresh ? "?refresh=1" : ""}`)
  const data = (await res.json()) as { repos?: CommunityRepo[]; error?: string }
  if (!res.ok) throw new Error(data.error ?? "Could not load community templates")
  return data.repos ?? []
}

function TemplateThumb({ template }: { template: CommunityTemplate }) {
  const [failed, setFailed] = React.useState(false)
  return (
    <figure className="flex w-24 shrink-0 flex-col gap-1" title={template.description ?? template.name}>
      <div className="flex aspect-[2/3] items-center justify-center overflow-hidden bg-muted">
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
      <figcaption className="truncate text-xs">{template.name}</figcaption>
    </figure>
  )
}

function RepoCard({ repo, added, adding, onAdd }: { repo: CommunityRepo; added: boolean; adding: boolean; onAdd: () => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- GitHub avatar */}
          <img src={repo.avatarUrl} alt="" className="size-5 shrink-0 rounded-full" />
          <a href={repo.url} target="_blank" rel="noreferrer" className="truncate hover:underline">
            {repo.fullName}
          </a>
          <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          {repo.official && <Badge>Official</Badge>}
        </CardTitle>
        <CardDescription className="flex flex-col gap-1">
          {repo.description && <span className="line-clamp-2">{repo.description}</span>}
          <span className="flex flex-wrap items-center gap-x-1 text-xs [&>span]:whitespace-nowrap">
            <span className="flex items-center gap-1">
              <Star className="size-3" aria-hidden="true" />
              {repo.stars}
            </span>
            <span aria-hidden="true">·</span>
            <span>{repo.templates.length} {repo.templates.length === 1 ? "template" : "templates"}</span>
            <span aria-hidden="true">·</span>
            <span>updated {formatDistanceToNow(Date.parse(repo.pushedAt), { addSuffix: true })}</span>
          </span>
        </CardDescription>
        <CardAction>
          {added ? (
            <Button size="sm" variant="outline" disabled>
              <Check aria-hidden="true" />
              Added
            </Button>
          ) : (
            <Button size="sm" onClick={onAdd} disabled={adding} aria-label={`Add ${repo.fullName}`}>
              {adding ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
              Add
            </Button>
          )}
        </CardAction>
      </CardHeader>
      <Separator />
      <CardContent>
        <ScrollArea className="w-full">
          <div className="flex gap-3 pb-3">
            {repo.templates.map((t) => (
              <TemplateThumb key={t.dir} template={t} />
            ))}
          </div>
          <ScrollBar orientation="horizontal" />
        </ScrollArea>
      </CardContent>
    </Card>
  )
}

export default function CommunityPage() {
  const qc = useQueryClient()
  const [search, setSearch] = React.useState("")
  const [refreshing, setRefreshing] = React.useState(false)
  const [addingUrl, setAddingUrl] = React.useState<string | null>(null)

  const community = useQuery({ queryKey: ["community"], queryFn: () => fetchCommunity(false), staleTime: 10 * 60 * 1000 })
  const { data: myRepos = [] } = useQuery({ queryKey: ["template-repos"], queryFn: fetchRepos })

  const repos = community.data ?? []
  const q = search.trim().toLowerCase()
  const shown = q
    ? repos.filter((r) =>
        [r.fullName, r.description ?? "", ...r.templates.map((t) => t.name)].some((s) => s.toLowerCase().includes(q)))
    : repos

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
        <span className="text-xs text-muted-foreground min-w-[7rem] text-right tabular-nums">
          {repos.length > 0 ? `${shown.length} of ${repos.length}` : ""}
        </span>
      </div>

      <main id="main-content" className="flex flex-1 flex-col gap-4 p-6">
        <p className="text-xs text-muted-foreground max-w-3xl">
          Template repositories people share on GitHub. To share yours, fork the{" "}
          <a href={STARTER_URL} target="_blank" rel="noreferrer" className="underline">
            starter repo
          </a>
          , add your templates and push. Forks show up here once they have changes, and any repo with
          the <span className="font-mono">posterama-templates</span> topic does too.
        </p>

        {community.isLoading ? (
          <div className="flex flex-col gap-4 max-w-4xl">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-56" />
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
              <EmptyTitle>{q ? "Nothing matches" : "No shared templates yet"}</EmptyTitle>
              <EmptyDescription>
                {q ? "Try a different search." : "Be the first: fork the starter repo and add a template."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="flex flex-col gap-4 max-w-4xl">
            {shown.map((repo) => (
              <RepoCard
                key={repo.fullName}
                repo={repo}
                added={myRepos.some((r) => sameRepoUrl(r.url, repo.url))}
                adding={addingUrl === repo.url}
                onAdd={() => void add(repo)}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  )
}
