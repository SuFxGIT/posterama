"use client"

import * as React from "react"
import { useQueries, useQueryClient } from "@tanstack/react-query"
import { CheckCircle2, CircleSlash, Loader2, XCircle } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { TemplatePicker } from "@/components/template-picker"
import { usePersistentState } from "@/hooks/use-persistent-state"

export type BulkItem = { dirTitle: string; displayTitle: string }

type StartFrom = "tmdb" | "original"
type Status =
  | { state: "pending" }
  | { state: "working" }
  | { state: "done"; base: StartFrom }
  | { state: "skipped"; reason: string }
  | { state: "failed" }

type ApplyResponse = {
  base?: StartFrom
  logo?: boolean
  previewKey?: string
  saved?: boolean
  skipped?: string
  error?: string
}

const PREVIEW_COUNT = 3
const CONCURRENCY = 2

const isString = (v: unknown): v is string => typeof v === "string"
const isStartFrom = (v: unknown): v is StartFrom => v === "tmdb" || v === "original"
const isBoolean = (v: unknown): v is boolean => typeof v === "boolean"

async function applyOne(
  folderId: string,
  body: { title: string; templateId: string; startFrom: StartFrom; withLogo: boolean; save: boolean },
): Promise<ApplyResponse> {
  const res = await fetch(`/api/asset-folders/${folderId}/bulk-apply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as ApplyResponse
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`)
  return data
}

/**
 * Applies one template to many posters: shows a preview of the first few, then renders
 * and saves each title in turn. Every title starts from a clean TMDB poster or its
 * original poster, so re-applying never stacks templates; originals stay restorable.
 */
export function BulkApplyDialog({
  open,
  onOpenChange,
  folderId,
  heading,
  items,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  folderId: string
  heading: string
  items: BulkItem[]
}) {
  const qc = useQueryClient()
  const [templateId, setTemplateId] = usePersistentState("local", "posterama:bulk-template", "", isString)
  const [startFrom, setStartFrom] = usePersistentState<StartFrom>("local", "posterama:bulk-start-from", "tmdb", isStartFrom)
  const [withLogo, setWithLogo] = usePersistentState("local", "posterama:bulk-logo", true, isBoolean)
  const [statuses, setStatuses] = React.useState<Record<string, Status>>({})
  const [running, setRunning] = React.useState(false)
  const stopRef = React.useRef(false)

  const finished = Object.values(statuses).filter((s) => s.state !== "pending" && s.state !== "working").length
  const counts = Object.values(statuses).reduce(
    (acc, s) => ({ ...acc, [s.state]: (acc[s.state] ?? 0) + 1 }),
    {} as Record<Status["state"], number>,
  )
  const hasRun = finished > 0 && !running

  const previewItems = items.slice(0, PREVIEW_COUNT)
  const previews = useQueries({
    queries: previewItems.map((item) => ({
      queryKey: ["bulk-preview", folderId, item.dirTitle, templateId, startFrom, withLogo],
      queryFn: () => applyOne(folderId, { title: item.dirTitle, templateId, startFrom, withLogo, save: false }),
      enabled: open && !!templateId,
      staleTime: Infinity,
      retry: false,
    })),
  })

  function setStatus(dirTitle: string, status: Status) {
    setStatuses((prev) => ({ ...prev, [dirTitle]: status }))
  }

  async function run() {
    stopRef.current = false
    setRunning(true)
    setStatuses(Object.fromEntries(items.map((i) => [i.dirTitle, { state: "pending" } as Status])))
    const queue = [...items]
    async function worker() {
      for (let item = queue.shift(); item && !stopRef.current; item = queue.shift()) {
        setStatus(item.dirTitle, { state: "working" })
        try {
          const r = await applyOne(folderId, { title: item.dirTitle, templateId, startFrom, withLogo, save: true })
          setStatus(item.dirTitle, r.skipped ? { state: "skipped", reason: r.skipped } : { state: "done", base: r.base ?? startFrom })
        } catch {
          setStatus(item.dirTitle, { state: "failed" })
        }
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    setRunning(false)
    void qc.invalidateQueries({ queryKey: ["posters", folderId] })
    toast.success(stopRef.current ? "Stopped" : "Template applied")
  }

  function close(next: boolean) {
    if (running) return
    if (!next) setStatuses({})
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Apply template — {heading}</DialogTitle>
          <DialogDescription>
            {items.length} poster{items.length === 1 ? "" : "s"}. Replaced posters are kept and can be put back
            with right-click → Restore Original Poster.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <TemplatePicker value={templateId} onChange={setTemplateId} />

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Start from</span>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={startFrom}
                onValueChange={(v) => { if (v) setStartFrom(v as StartFrom) }}
                disabled={running}
              >
                <ToggleGroupItem value="tmdb">Clean TMDB poster</ToggleGroupItem>
                <ToggleGroupItem value="original">Original poster</ToggleGroupItem>
              </ToggleGroup>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={withLogo} onCheckedChange={(c) => setWithLogo(c === true)} disabled={running} />
              Add TMDB logo
            </label>
          </div>
          <p className="text-xs text-muted-foreground -mt-2">
            {startFrom === "tmdb"
              ? "Uses the best-rated textless TMDB poster; titles without one use their original poster."
              : "Uses the poster from before Posterama changed it, so templates never stack."}
          </p>

          {/* Preview of the first few titles */}
          <div className="grid grid-cols-3 gap-3">
            {previewItems.map((item, i) => {
              const q = previews[i]!
              return (
                <div key={item.dirTitle} className="flex flex-col gap-1 min-w-0">
                  <div className="aspect-[2/3] bg-muted flex items-center justify-center overflow-hidden">
                    {!templateId ? (
                      <span className="text-xs text-muted-foreground p-2 text-center">Choose a template to preview</span>
                    ) : q.isLoading ? (
                      <Skeleton className="size-full" />
                    ) : q.data?.previewKey ? (
                      // Generated preview PNG served by the API; next/image adds nothing here.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/asset-folders/${folderId}/editor/preview/${q.data.previewKey}`}
                        alt={`Preview of ${item.displayTitle}`}
                        className="size-full object-cover"
                      />
                    ) : (
                      <span className="text-xs text-muted-foreground p-2 text-center">
                        {q.data?.skipped ?? "Preview failed"}
                      </span>
                    )}
                  </div>
                  <span className="truncate text-xs">{item.displayTitle}</span>
                </div>
              )
            })}
          </div>

          {/* Per-title status */}
          {(running || hasRun) && (
            <div className="flex flex-col gap-2">
              <Progress value={(finished / items.length) * 100} />
              <p className="text-xs text-muted-foreground">
                {finished} of {items.length}
                {counts.done ? ` · ${counts.done} applied` : ""}
                {counts.skipped ? ` · ${counts.skipped} skipped` : ""}
                {counts.failed ? ` · ${counts.failed} failed` : ""}
              </p>
              <ul className="max-h-40 overflow-y-auto text-xs flex flex-col gap-1">
                {items.map((item) => {
                  const s = statuses[item.dirTitle]
                  if (!s || s.state === "pending") return null
                  return (
                    <li key={item.dirTitle} className="flex items-center gap-2 min-w-0">
                      {s.state === "working" && <Loader2 className="size-3.5 animate-spin shrink-0" aria-hidden="true" />}
                      {s.state === "done" && <CheckCircle2 className="size-3.5 text-green-500 shrink-0" aria-hidden="true" />}
                      {s.state === "skipped" && <CircleSlash className="size-3.5 text-muted-foreground shrink-0" aria-hidden="true" />}
                      {s.state === "failed" && <XCircle className="size-3.5 text-destructive shrink-0" aria-hidden="true" />}
                      <span className="truncate">{item.displayTitle}</span>
                      <span className="ml-auto shrink-0 text-muted-foreground">
                        {s.state === "done" && (s.base === "tmdb" ? "TMDB poster" : "original poster")}
                        {s.state === "skipped" && s.reason}
                        {s.state === "failed" && "failed"}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>

        <DialogFooter>
          {running ? (
            <Button variant="outline" onClick={() => { stopRef.current = true }}>
              Stop
            </Button>
          ) : (
            <Button variant="outline" onClick={() => close(false)}>
              {hasRun ? "Close" : "Cancel"}
            </Button>
          )}
          {!hasRun && (
            <Button onClick={() => void run()} disabled={!templateId || running || items.length === 0}>
              {running ? "Applying…" : `Apply to ${items.length} poster${items.length === 1 ? "" : "s"}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
