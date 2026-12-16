"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ImageOff, RefreshCw, Search } from "lucide-react"
import { toast } from "sonner"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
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
import { cn } from "@/lib/utils"

type Reason = "misplaced" | "duplicate" | "empty" | "not-in-plex" | "unmatched"

type Candidate = {
  folderId: string
  lib: string
  folder: string
  reason: Reason
  files: number
  bytes: number
  posterFolder: string | null
  detail: string
  mergeFrom?: string
}

type TrashInfo = { available: boolean; path: string; retentionDays: number }

type CandidatesResponse = {
  items: Candidate[]
  counts: Partial<Record<Reason, number>>
  folders: { id: string; label: string; lib: string }[]
  errors: { folderId: string; label: string; error: string }[]
  trash: TrashInfo
}

type TrashItem = { batch: string; lib: string; folder: string; files: number; bytes: number; deletedOn: string; expiresOn: string }

const REASONS: { reason: Reason; label: string; hint: string }[] = [
  { reason: "misplaced", label: "Misplaced", hint: "The posters are in a folder Kometa doesn't read. Merging moves them into the one it does." },
  { reason: "duplicate", label: "Duplicate", hint: "Has posters, but it's the same title as the folder Plex uses, spelled differently. Kometa only reads that one." },
  { reason: "empty", label: "Empty", hint: "No files at all" },
  { reason: "not-in-plex", label: "Not in Plex", hint: "Has posters; no Plex title matches it" },
  { reason: "unmatched", label: "Unmatched", hint: "Has posters, no year: may be Kometa collection art" },
]
const reasonLabel = (r: Reason) => REASONS.find((x) => x.reason === r)?.label ?? r

const key = (c: { lib: string; folder: string }) => `${c.lib}/${c.folder}`
const tkey = (t: TrashItem) => `${t.batch}/${t.lib}/${t.folder}`

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

/** "2026-12-17" -> "Dec 17, 2026", as a calendar date (no timezone shift). */
/** "2026-12-17_015527" -> "01:55": batches are named when they're made, in server time. */
function batchTime(batch: string): string {
  const m = /_(\d{2})(\d{2})\d{2}$/.exec(batch)
  return m ? `${m[1]}:${m[2]}` : ""
}

function dateLabel(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
}

async function json<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
  return body
}

async function post<T>(url: string, items: unknown[]): Promise<T> {
  return json<T>(await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) }))
}

function Thumb({ c }: { c: Candidate }) {
  const [errored, setErrored] = React.useState(false)
  if (c.posterFolder && !errored) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`/api/asset-folders/${c.folderId}/thumb/${encodeURIComponent(c.posterFolder)}`}
        alt=""
        loading="lazy"
        className="h-15 w-10 shrink-0 rounded-sm object-cover bg-muted"
        onError={() => setErrored(true)}
      />
    )
  }
  return (
    <div className="flex h-15 w-10 shrink-0 items-center justify-center rounded-sm bg-muted">
      <ImageOff className="size-3.5 text-muted-foreground" aria-hidden="true" />
    </div>
  )
}

function ReviewTab() {
  const qc = useQueryClient()
  const [fresh, setFresh] = React.useState(0)
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ["housekeeping", fresh],
    queryFn: async () => json<CandidatesResponse>(await fetch(`/api/housekeeping${fresh ? "?fresh=1" : ""}`)),
  })
  const [shown, setShown] = React.useState<Set<Reason>>(() => new Set(REASONS.map((r) => r.reason)))
  const [search, setSearch] = React.useState("")
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const seeded = React.useRef(false)
  const [confirm, setConfirm] = React.useState<null | "merge" | "trash">(null)

  const items = React.useMemo(() => data?.items ?? [], [data])

  // Empty and misplaced start ticked; anything holding posters is your call.
  React.useEffect(() => {
    if (!data) return
    const keys = new Set(items.map(key))
    setSelected((prev) => {
      const next = new Set([...prev].filter((k) => keys.has(k)))
      if (!seeded.current) {
        for (const c of items) if (c.reason === "empty" || c.reason === "misplaced") next.add(key(c))
      }
      return next
    })
    seeded.current = true
  }, [data, items])

  const q = search.trim().toLowerCase()
  const visible = items.filter((c) => shown.has(c.reason) &&
    (!q || c.folder.toLowerCase().includes(q) || c.lib.toLowerCase().includes(q) || (c.mergeFrom ?? "").toLowerCase().includes(q)))
  const groups = (data?.folders ?? [])
    .map((f) => ({ ...f, items: visible.filter((c) => c.folderId === f.id) }))
    .filter((g) => g.items.length > 0)

  const chosen = items.filter((c) => selected.has(key(c)) && shown.has(c.reason))
  const toMerge = chosen.filter((c) => c.reason === "misplaced")
  const toTrash = chosen.filter((c) => c.reason !== "misplaced")

  const done = () => {
    void qc.invalidateQueries({ queryKey: ["housekeeping"] })
    void qc.invalidateQueries({ queryKey: ["housekeeping-trash"] })
    void qc.invalidateQueries({ queryKey: ["asset-folders"] })
  }
  const merge = useMutation({
    mutationFn: () => post<{ merged: unknown[]; failed: { error: string }[] }>("/api/housekeeping/merge", toMerge.map((c) => ({ lib: c.lib, folder: c.folder }))),
    onSuccess: (r) => {
      if (r.merged.length) toast.success(`Merged ${r.merged.length} folder${r.merged.length === 1 ? "" : "s"}`)
      if (r.failed.length) toast.error(`${r.failed.length} could not be merged: ${r.failed[0]!.error}`)
      done()
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => setConfirm(null),
  })
  const trash = useMutation({
    mutationFn: () => post<{ moved: unknown[]; failed: { error: string }[] }>("/api/housekeeping/trash", toTrash.map((c) => ({ lib: c.lib, folder: c.folder }))),
    onSuccess: (r) => {
      if (r.moved.length) toast.success(`Moved ${r.moved.length} folder${r.moved.length === 1 ? "" : "s"} to the trash`)
      if (r.failed.length) toast.error(`${r.failed.length} could not be moved: ${r.failed[0]!.error}`)
      done()
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => setConfirm(null),
  })

  const toggle = (k: string, on: boolean) => setSelected((prev) => {
    const next = new Set(prev)
    if (on) next.add(k)
    else next.delete(k)
    return next
  })

  if (isLoading) {
    return <div className="flex flex-col gap-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-16" />)}</div>
  }
  if (error) return <p className="text-sm text-destructive">{(error as Error).message}</p>

  return (
    <div className="flex flex-col gap-5">
      {data && !data.trash.available && (
        <p className="border border-destructive/50 p-3 text-sm text-destructive">
          The trash folder ({data.trash.path}) is not mounted or not writable, so nothing can be moved there.
        </p>
      )}
      {data?.errors.map((e) => (
        <p key={e.folderId} className="border p-3 text-sm text-muted-foreground">
          Skipped <span className="text-foreground">{e.label}</span>: {e.error}
        </p>
      ))}

      <div className="flex flex-wrap items-center gap-2">
        {REASONS.map((r) => {
          const on = shown.has(r.reason)
          return (
            <button
              key={r.reason}
              type="button"
              title={r.hint}
              aria-pressed={on}
              onClick={() => setShown((prev) => {
                const next = new Set(prev)
                if (on) next.delete(r.reason)
                else next.add(r.reason)
                return next
              })}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors",
                on ? "bg-primary text-primary-foreground border-primary" : "hover:bg-muted",
              )}
            >
              {r.label}
              <span className="tabular-nums opacity-70">{data?.counts[r.reason] ?? 0}</span>
            </button>
          )
        })}
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search folders" aria-label="Search folders" className="pl-8 h-8" />
        </div>
        <Button variant="outline" size="sm" onClick={() => setFresh((n) => n + 1)} disabled={isFetching} title="Read Plex again">
          <RefreshCw className={cn("size-3.5", isFetching && "animate-spin")} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-y py-2">
        <span className="text-sm text-muted-foreground">{chosen.length} selected</span>
        <Button size="sm" className="ml-auto" variant={toMerge.length ? "default" : "outline"} disabled={toMerge.length === 0 || merge.isPending} onClick={() => setConfirm("merge")}>
          Merge {toMerge.length || ""}
        </Button>
        <Button size="sm" variant={toTrash.length ? "destructive" : "outline"} disabled={toTrash.length === 0 || trash.isPending || !data?.trash.available} onClick={() => setConfirm("trash")}>
          Move {toTrash.length || ""} to trash
        </Button>
      </div>

      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {items.length === 0 ? "Nothing to tidy: every asset folder is in use." : "Nothing matches the filter."}
        </p>
      ) : groups.map((g) => {
        const allOn = g.items.every((c) => selected.has(key(c)))
        return (
          <section key={g.id} className="flex flex-col">
            <div className="flex items-center gap-2 border-b pb-1.5">
              <Checkbox
                checked={allOn}
                onCheckedChange={(v) => setSelected((prev) => {
                  const next = new Set(prev)
                  for (const c of g.items) {
                    if (v) next.add(key(c))
                    else next.delete(key(c))
                  }
                  return next
                })}
                aria-label={`Select all in ${g.label}`}
              />
              <h2 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">{g.label}</h2>
              <span className="text-xs text-muted-foreground tabular-nums">{g.items.length}</span>
            </div>
            <ul>
              {g.items.map((c) => (
                <li key={key(c)} className="flex items-center gap-3 border-b py-2 last:border-b-0">
                  <Checkbox checked={selected.has(key(c))} onCheckedChange={(v) => toggle(key(c), !!v)} aria-label={`Select ${c.folder}`} />
                  <Thumb c={c} />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-sm">{c.folder}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {c.detail || REASONS.find((r) => r.reason === c.reason)?.hint}
                    </span>
                  </div>
                  <span className="hidden sm:inline text-xs text-muted-foreground tabular-nums shrink-0">
                    {c.files > 0 ? `${c.files} file${c.files === 1 ? "" : "s"} · ${size(c.bytes)}` : ""}
                  </span>
                  <span className="shrink-0 rounded-full border px-2 py-0.5 text-xs">{reasonLabel(c.reason)}</span>
                </li>
              ))}
            </ul>
          </section>
        )
      })}

      <AlertDialog open={confirm !== null} onOpenChange={(o) => { if (!o) setConfirm(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "merge"
                ? `Merge ${toMerge.length} folder${toMerge.length === 1 ? "" : "s"}?`
                : `Move ${toTrash.length} folder${toTrash.length === 1 ? "" : "s"} to the trash?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "merge"
                ? "The posters move into the folder Kometa reads, and the emptied folder is removed. Nothing is overwritten."
                : `They can be restored from the Trash tab for ${data?.trash.retentionDays ?? 30} days, then they are deleted.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); if (confirm === "merge") merge.mutate(); else trash.mutate() }}>
              {confirm === "merge" ? (merge.isPending ? "Merging…" : "Merge") : (trash.isPending ? "Moving…" : "Move to trash")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function TrashTab() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: ["housekeeping-trash"],
    queryFn: async () => json<{ items: TrashItem[]; trash: TrashInfo }>(await fetch("/api/housekeeping/trash")),
  })
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const items = React.useMemo(() => data?.items ?? [], [data])
  const chosen = items.filter((t) => selected.has(tkey(t)))
  const refs = chosen.map((t) => ({ batch: t.batch, lib: t.lib, folder: t.folder }))
  const done = () => {
    setSelected(new Set())
    void qc.invalidateQueries({ queryKey: ["housekeeping-trash"] })
    void qc.invalidateQueries({ queryKey: ["housekeeping"] })
  }
  const restore = useMutation({
    mutationFn: () => post<{ restored: unknown[]; failed: { error: string }[] }>("/api/housekeeping/trash/restore", refs),
    onSuccess: (r) => {
      if (r.restored.length) toast.success(`Restored ${r.restored.length} folder${r.restored.length === 1 ? "" : "s"}`)
      if (r.failed.length) toast.error(`${r.failed.length} could not be restored: ${r.failed[0]!.error}`)
      done()
    },
    onError: (e) => toast.error(e.message),
  })
  const remove = useMutation({
    mutationFn: () => post<{ removed: number }>("/api/housekeeping/trash/delete", refs),
    onSuccess: (r) => { toast.success(`Deleted ${r.removed} folder${r.removed === 1 ? "" : "s"} for good`); done() },
    onError: (e) => toast.error(e.message),
    onSettled: () => setConfirmDelete(false),
  })

  if (isLoading) return <div className="flex flex-col gap-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>

  const batches: { batch: string; deletedOn: string; expiresOn: string; items: TrashItem[] }[] = []
  for (const t of items) {
    if (batches.at(-1)?.batch !== t.batch) batches.push({ batch: t.batch, deletedOn: t.deletedOn, expiresOn: t.expiresOn, items: [] })
    batches.at(-1)!.items.push(t)
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        Trashed folders live in {data?.trash.path} (shared with Assetory and the Cleanup Assets script) and are deleted
        after {data?.trash.retentionDays ?? 30} days.
      </p>
      <div className="flex flex-wrap items-center gap-2 border-y py-2">
        <span className="text-sm text-muted-foreground">{chosen.length} selected</span>
        <Button size="sm" className="ml-auto" variant={chosen.length ? "default" : "outline"} disabled={chosen.length === 0 || restore.isPending} onClick={() => restore.mutate()}>
          Restore {chosen.length || ""}
        </Button>
        <Button size="sm" variant={chosen.length ? "destructive" : "outline"} disabled={chosen.length === 0 || remove.isPending} onClick={() => setConfirmDelete(true)}>
          Delete {chosen.length || ""} for good
        </Button>
      </div>
      {batches.length === 0 ? (
        <p className="text-sm text-muted-foreground">The trash is empty.</p>
      ) : batches.map((b) => (
        <section key={b.batch} className="flex flex-col">
          <div className="flex items-center gap-2 border-b pb-1.5">
            <Checkbox
              checked={b.items.every((t) => selected.has(tkey(t)))}
              onCheckedChange={(v) => setSelected((prev) => {
                const next = new Set(prev)
                for (const t of b.items) {
                  if (v) next.add(tkey(t))
                  else next.delete(tkey(t))
                }
                return next
              })}
              aria-label={`Select all trashed on ${dateLabel(b.deletedOn)}`}
            />
            <h2 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">Trashed {dateLabel(b.deletedOn)}{batchTime(b.batch) && ` · ${batchTime(b.batch)}`}</h2>
            <span className="ml-auto text-xs text-muted-foreground">deleted after {dateLabel(b.expiresOn)}</span>
          </div>
          <ul>
            {b.items.map((t) => (
              <li key={tkey(t)} className="flex items-center gap-3 border-b py-2 last:border-b-0 text-sm">
                <Checkbox
                  checked={selected.has(tkey(t))}
                  onCheckedChange={(v) => setSelected((prev) => {
                    const next = new Set(prev)
                    if (v) next.add(tkey(t))
                    else next.delete(tkey(t))
                    return next
                  })}
                  aria-label={`Select ${t.folder}`}
                />
                <span className="truncate">{t.folder}</span>
                <span className="text-xs text-muted-foreground">{t.lib}</span>
                <span className="ml-auto text-xs text-muted-foreground tabular-nums shrink-0">
                  {t.files} file{t.files === 1 ? "" : "s"} · {size(t.bytes)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {chosen.length} folder{chosen.length === 1 ? "" : "s"} for good?</AlertDialogTitle>
            <AlertDialogDescription>This can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); remove.mutate() }}>
              {remove.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

export default function HousekeepingPage() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium">Housekeeping</h1>
      </header>
      <main id="main-content" className="flex-1 p-6">
        <div className="flex flex-col gap-6 max-w-4xl">
          <p className="text-sm text-muted-foreground">
            Asset folders nothing uses: posters Kometa never reads, duplicates, empty folders and folders no Plex
            title matches. Nothing is deleted outright; trashed folders can be restored.
          </p>
          <Tabs defaultValue="review">
            <TabsList>
              <TabsTrigger value="review">Review</TabsTrigger>
              <TabsTrigger value="trash">Trash</TabsTrigger>
            </TabsList>
            <TabsContent value="review" className="pt-4"><ReviewTab /></TabsContent>
            <TabsContent value="trash" className="pt-4"><TrashTab /></TabsContent>
          </Tabs>
        </div>
      </main>
    </div>
  )
}
