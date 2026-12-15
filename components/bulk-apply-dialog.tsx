"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useQueries, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { TemplatePicker } from "@/components/template-picker"
import { usePersistentState } from "@/hooks/use-persistent-state"

export type BulkItem = { dirTitle: string; displayTitle: string }

type StartFrom = "tmdb" | "original"

type PreviewResponse = {
  base?: StartFrom
  logo?: boolean
  previewKey?: string
  skipped?: string
  error?: string
}

const PREVIEW_COUNT = 3

const isString = (v: unknown): v is string => typeof v === "string"
const isStartFrom = (v: unknown): v is StartFrom => v === "tmdb" || v === "original"
const isBoolean = (v: unknown): v is boolean => typeof v === "boolean"

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: unknown }
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : `HTTP ${res.status}`)
  return data
}

/**
 * Applies one template to many posters: shows a preview of the first few, then starts a
 * background job whose progress shows in the Activity window. Every title starts from a
 * clean TMDB poster or its original poster, so re-applying never stacks templates;
 * originals stay restorable.
 */
export function BulkApplyDialog({
  open,
  onOpenChange,
  folderId,
  heading,
  scope,
  items,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  folderId: string
  heading: string
  /** What the Activity entry names: a collection; omitted for a selection (the library is named). */
  scope?: string
  items: BulkItem[]
}) {
  const qc = useQueryClient()
  const [templateId, setTemplateId] = usePersistentState("local", "posterama:bulk-template", "", isString)
  const [startFrom, setStartFrom] = usePersistentState<StartFrom>("local", "posterama:bulk-start-from", "tmdb", isStartFrom)
  const [withLogo, setWithLogo] = usePersistentState("local", "posterama:bulk-logo", true, isBoolean)
  const router = useRouter()
  const [starting, setStarting] = React.useState(false)

  const previewItems = items.slice(0, PREVIEW_COUNT)
  const previews = useQueries({
    queries: previewItems.map((item) => ({
      queryKey: ["bulk-preview", folderId, item.dirTitle, templateId, startFrom, withLogo],
      queryFn: () => postJson<PreviewResponse>(`/api/asset-folders/${folderId}/bulk-apply`, { title: item.dirTitle, templateId, startFrom, withLogo }),
      enabled: open && !!templateId,
      staleTime: Infinity,
      retry: false,
    })),
  })

  async function start() {
    setStarting(true)
    try {
      await postJson(`/api/asset-folders/${folderId}/bulk-jobs`, {
        scope, titles: items.map((i) => i.dirTitle), templateId, startFrom, withLogo,
      })
      void qc.invalidateQueries({ queryKey: ["activity-status"] })
      toast.success(`Applying to ${items.length} poster${items.length === 1 ? "" : "s"} in the background`, {
        description: "Progress is in the Activity window in the sidebar.",
        action: { label: "Open Activity", onClick: () => router.push("/activity") },
      })
      onOpenChange(false)
    } catch (err) {
      toast.error(`Couldn't start: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setStarting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
              >
                <ToggleGroupItem value="tmdb">Clean TMDB poster</ToggleGroupItem>
                <ToggleGroupItem value="original">Original poster</ToggleGroupItem>
              </ToggleGroup>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={withLogo} onCheckedChange={(c) => setWithLogo(c === true)} />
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
        </div>

        <DialogFooter className="items-center">
          <p className="mr-auto text-xs text-muted-foreground">
            Runs in the background — follow it in <Link href="/activity" className="underline underline-offset-2" onClick={() => onOpenChange(false)}>Activity</Link>.
          </p>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => void start()} disabled={!templateId || starting || items.length === 0}>
            {starting ? "Starting…" : `Apply to ${items.length} poster${items.length === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
