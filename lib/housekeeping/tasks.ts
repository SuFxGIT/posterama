// lib/housekeeping/tasks.ts — server-only. Scheduled Housekeeping tasks.
import { recordActivity } from "@/lib/activity"
import { refreshFolderStats } from "@/lib/folder-stats"
import { createMissingFolders, housekeepingFolders } from "./index"
import { purgeExpired, RETENTION_DAYS } from "./trash"

/** "Create Missing Asset Folders": every housekeeping folder, like Kometa's create_asset_folders. */
export async function createMissingAll(signal: AbortSignal, onProgress: (current: number, total: number) => void): Promise<void> {
  const folders = housekeepingFolders()
  const created: string[] = []
  const errors: string[] = []
  onProgress(0, folders.length)
  for (const [i, folder] of folders.entries()) {
    if (signal.aborted) return
    try {
      const r = await createMissingFolders(folder)
      created.push(...r.created)
      if (r.created.length) refreshFolderStats(folder.id)
    } catch (err) {
      errors.push(`${folder.label}: ${err instanceof Error ? err.message : String(err)}`)
    }
    onProgress(i + 1, folders.length)
  }
  if (created.length) {
    recordActivity({
      kind: "housekeeping",
      summary: `Created ${created.length} missing asset folder${created.length === 1 ? "" : "s"}`,
      items: created.map((title) => ({ title, result: "created" as const })),
      trigger: "Create Missing Asset Folders",
    })
  }
  if (errors.length) throw new Error(errors.join("; "))
}

/** "Empty Old Trash": trash batches older than the retention go for good. */
export async function purgeTrashTask(): Promise<void> {
  const removed = purgeExpired()
  if (removed.length) {
    recordActivity({
      kind: "housekeeping",
      summary: `Emptied ${removed.length} trash batch${removed.length === 1 ? "" : "es"} older than ${RETENTION_DAYS} days`,
      items: removed.map((title) => ({ title, result: "deleted" as const })),
      trigger: "Empty Old Trash",
    })
  }
}
