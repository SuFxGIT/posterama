// lib/jobs.ts — server-only. Background jobs the Activity window shows while they run
// (in memory: a restart drops a running job). Each one leaves an Activity entry.
import { existsSync, unlinkSync } from "fs"
import { join } from "path"
import { nanoid } from "nanoid"
import type { AssetFolder } from "@/lib/schema"
import { THUMBS_DIR, PREVIEW_FILE_PREFIX } from "@/lib/constants"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { BulkSkip, renderForTitle, seasonTargetsFor, type StartFrom } from "@/lib/bulk-render"
import { seasonItemLabel } from "@/lib/season-targets"
import { savePoster } from "@/lib/poster-files"
import { markSeasonPoster } from "@/lib/season-states"
import { recordActivity } from "@/lib/activity"
import type { ActivityItem, RunningJob } from "@/lib/activity-types"
import { logger } from "@/lib/logger"

export type Job = RunningJob

type JobState = Job & { items: ActivityItem[] }

const CONCURRENCY = 2

// Not "_posteramaJobs": the scheduler keeps its cron tasks under that name.
const g = global as typeof globalThis & { _posteramaBackgroundJobs?: Map<string, JobState> }
if (!g._posteramaBackgroundJobs) g._posteramaBackgroundJobs = new Map()
const jobs = g._posteramaBackgroundJobs

function publicJob(j: JobState): Job {
  return {
    id: j.id, kind: j.kind, label: j.label, folderId: j.folderId, startedAt: j.startedAt, total: j.total,
    applied: j.applied, skipped: j.skipped, failed: j.failed, stopping: j.stopping, current: [...j.current],
  }
}

export function listJobs(): Job[] {
  return [...jobs.values()].map(publicJob)
}

export function stopJob(id: string): boolean {
  const job = jobs.get(id)
  if (!job) return false
  job.stopping = true
  return true
}

/** The template's display name, else its folder name. */
function templateLabel(templateId: string, name?: string): string {
  return name ?? templateId.split("/").pop() ?? templateId
}

/** The job's template name when bulk apply runs without one. */
export const NO_TEMPLATE = "no template"

export function bulkSummary(j: JobState, template: string, heading: string): string {
  const done = j.applied + j.skipped + j.failed
  const count = `${j.applied} of ${j.total} poster${j.total === 1 ? "" : "s"} in ${heading}`
  const parts = [template === NO_TEMPLATE ? `Saved ${count} with no template` : `Applied ${template} to ${count}`]
  if (j.skipped) parts.push(`${j.skipped} skipped`)
  if (j.failed) parts.push(`${j.failed} failed`)
  if (j.stopping && done < j.total) parts.push(`stopped after ${done}`)
  return parts.join(", ")
}

/** What bulk apply writes for each show: its poster, its season posters, or both. */
export type BulkTargets = "posters" | "seasons" | "both"

type Unit = { title: string; seasonNumber?: number }

/** One unit per poster to render; season units only for titles that have seasons. */
function expandUnits(folder: AssetFolder, titles: string[], targets: BulkTargets): Unit[] {
  const units: Unit[] = []
  for (const title of titles) {
    if (targets !== "seasons") units.push({ title })
    if (targets === "posters") continue
    const sanitized = sanitizeTitlePath(encodeURIComponent(title), folder.path)
    if (!sanitized.ok || !existsSync(sanitized.titleDir)) continue
    for (const n of seasonTargetsFor(folder.id, sanitized.decodedTitle, sanitized.titleDir)) {
      units.push({ title, seasonNumber: n })
    }
  }
  return units
}

/** Renders and saves a template onto each title in the background. Returns the job at once. */
export function startBulkApply(opts: {
  folder: AssetFolder
  heading: string
  titles: string[]
  templateId: string
  /** Display name from template.yml, for labels. */
  templateName?: string
  startFrom: StartFrom
  withLogo: boolean
  /** Default "posters". */
  targets?: BulkTargets
}): Job {
  const { folder, heading, titles, templateId, startFrom, withLogo } = opts
  const targets = opts.targets ?? "posters"
  const units = expandUnits(folder, titles, targets)
  const template = templateLabel(templateId, opts.templateName)
  const job: JobState = {
    id: nanoid(10),
    kind: "bulk-apply",
    label: `${template} → ${heading}`,
    folderId: folder.id,
    startedAt: Date.now(),
    total: units.length,
    applied: 0,
    skipped: 0,
    failed: 0,
    stopping: false,
    current: [],
    items: [],
  }
  jobs.set(job.id, job)

  const queue = [...units]
  async function one(unit: Unit): Promise<ActivityItem> {
    const { seasonNumber } = unit
    const title = seasonNumber === undefined ? unit.title : seasonItemLabel(unit.title, seasonNumber)
    const sanitized = sanitizeTitlePath(encodeURIComponent(unit.title), folder.path)
    if (!sanitized.ok || !existsSync(sanitized.titleDir)) return { title, result: "skipped", note: "Folder not found" }
    const key = PREVIEW_FILE_PREFIX + nanoid(10)
    const outPath = join(THUMBS_DIR, key + ".png")
    const baseOut = join(THUMBS_DIR, key + ".base")
    try {
      const r = await renderForTitle({ folder, dirTitle: sanitized.decodedTitle, titleDir: sanitized.titleDir, templateId, startFrom, withLogo, outPath, baseOut, ...(seasonNumber !== undefined ? { seasonNumber } : {}) })
      savePoster({ folderId: folder.id, dirTitle: sanitized.decodedTitle, titleDir: sanitized.titleDir, srcPath: outPath, basePath: baseOut, ...(seasonNumber !== undefined ? { seasonNumber } : {}) })
      if (seasonNumber !== undefined) markSeasonPoster(folder.id, sanitized.decodedTitle, seasonNumber)
      return { title, result: "applied", note: r.base === "tmdb" ? "TMDB poster" : "current poster" }
    } catch (err) {
      if (err instanceof BulkSkip) return { title, result: "skipped", note: err.message }
      logger.error({ msg: "bulk_apply_failed", folderId: folder.id, title, templateId, err: err instanceof Error ? err.message : String(err) })
      return { title, result: "failed" }
    } finally {
      for (const temp of [outPath, baseOut]) {
        if (existsSync(temp)) {
          try { unlinkSync(temp) } catch { /* temp file; cleared with the thumbnail cache anyway */ }
        }
      }
    }
  }
  async function worker() {
    for (let unit = queue.shift(); unit !== undefined && !job.stopping; unit = queue.shift()) {
      const label = unit.seasonNumber === undefined ? unit.title : seasonItemLabel(unit.title, unit.seasonNumber)
      job.current.push(label)
      const item = await one(unit)
      job.current = job.current.filter((t) => t !== label)
      job.items.push(item)
      if (item.result === "applied") job.applied++
      else if (item.result === "skipped") job.skipped++
      else job.failed++
    }
  }

  void Promise.all(Array.from({ length: CONCURRENCY }, worker)).then(() => {
    recordActivity({
      kind: "templates",
      summary: bulkSummary(job, template, heading),
      items: job.items,
      trigger: `${startFrom === "tmdb" ? "clean TMDB poster" : "current poster"}${withLogo ? " + logo" : ""}${targets === "both" ? ", with seasons" : targets === "seasons" ? ", seasons only" : ""}`,
      level: job.applied === 0 && job.failed > 0 ? "error" : "info",
    })
    logger.info({ msg: "bulk_apply_done", folderId: folder.id, templateId, applied: job.applied, skipped: job.skipped, failed: job.failed })
    jobs.delete(job.id)
  })

  return publicJob(job)
}
