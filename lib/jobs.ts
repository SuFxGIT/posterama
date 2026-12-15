// lib/jobs.ts — server-only. Background jobs the Activity window shows while they run
// (in memory: a restart drops a running job). Each one leaves an Activity entry.
import { existsSync, unlinkSync } from "fs"
import { join } from "path"
import { nanoid } from "nanoid"
import type { AssetFolder } from "@/lib/schema"
import { THUMBS_DIR, PREVIEW_FILE_PREFIX } from "@/lib/constants"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { BulkSkip, renderForTitle, type StartFrom } from "@/lib/bulk-render"
import { savePoster } from "@/lib/poster-files"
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

function bulkSummary(j: JobState, template: string, heading: string): string {
  const done = j.applied + j.skipped + j.failed
  const parts = [`Applied ${template} to ${j.applied} of ${j.total} poster${j.total === 1 ? "" : "s"} in ${heading}`]
  if (j.skipped) parts.push(`${j.skipped} skipped`)
  if (j.failed) parts.push(`${j.failed} failed`)
  if (j.stopping && done < j.total) parts.push(`stopped after ${done}`)
  return parts.join(", ")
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
}): Job {
  const { folder, heading, titles, templateId, startFrom, withLogo } = opts
  const template = templateLabel(templateId, opts.templateName)
  const job: JobState = {
    id: nanoid(10),
    kind: "bulk-apply",
    label: `${template} → ${heading}`,
    folderId: folder.id,
    startedAt: Date.now(),
    total: titles.length,
    applied: 0,
    skipped: 0,
    failed: 0,
    stopping: false,
    current: [],
    items: [],
  }
  jobs.set(job.id, job)

  const queue = [...titles]
  async function one(title: string): Promise<ActivityItem> {
    const sanitized = sanitizeTitlePath(encodeURIComponent(title), folder.path)
    if (!sanitized.ok || !existsSync(sanitized.titleDir)) return { title, result: "skipped", note: "Folder not found" }
    const outPath = join(THUMBS_DIR, PREVIEW_FILE_PREFIX + nanoid(10) + ".png")
    try {
      const r = await renderForTitle({ folder, dirTitle: sanitized.decodedTitle, titleDir: sanitized.titleDir, templateId, startFrom, withLogo, outPath })
      savePoster({ folderId: folder.id, dirTitle: sanitized.decodedTitle, titleDir: sanitized.titleDir, srcPath: outPath })
      return { title, result: "applied", note: r.base === "tmdb" ? "TMDB poster" : "original poster" }
    } catch (err) {
      if (err instanceof BulkSkip) return { title, result: "skipped", note: err.message }
      logger.error({ msg: "bulk_apply_failed", folderId: folder.id, title, templateId, err: err instanceof Error ? err.message : String(err) })
      return { title, result: "failed" }
    } finally {
      if (existsSync(outPath)) {
        try { unlinkSync(outPath) } catch { /* temp file; cleared with the thumbnail cache anyway */ }
      }
    }
  }
  async function worker() {
    for (let title = queue.shift(); title !== undefined && !job.stopping; title = queue.shift()) {
      job.current.push(title)
      const item = await one(title)
      job.current = job.current.filter((t) => t !== title)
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
      trigger: `${startFrom === "tmdb" ? "clean TMDB poster" : "original poster"}${withLogo ? " + logo" : ""}`,
      level: job.applied === 0 && job.failed > 0 ? "error" : "info",
    })
    logger.info({ msg: "bulk_apply_done", folderId: folder.id, templateId, applied: job.applied, skipped: job.skipped, failed: job.failed })
    jobs.delete(job.id)
  })

  return publicJob(job)
}
