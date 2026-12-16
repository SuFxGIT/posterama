// lib/housekeeping/trash.ts — move folders to a trash, merge, restore, purge.
// Same layout as Assetory and the "Cleanup Assets" user script, so all three share one
// trash: <TRASH>/<YYYY-MM-DD_HHMMSS>/<library dir>/<folder>. The trash must sit outside
// the asset folder: Kometa searches asset_depth levels deep and would still read it.
import { accessSync, constants, existsSync, mkdirSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, cpSync } from "fs"
import { dirname, join } from "path"
import type { Candidate } from "./candidates"
import { folderStats } from "./candidates"
import { nfc } from "./names"

export const RETENTION_DAYS = 30

export function trashDir(): string {
  return process.env.TRASH_PATH ?? "/trash"
}

export class CleanupError extends Error {}

export function trashAvailable(): boolean {
  try {
    accessSync(trashDir(), constants.W_OK)
    return statSync(trashDir()).isDirectory()
  } catch {
    return false
  }
}

/** A single plain folder name, or throws: the API can never be pointed elsewhere. */
export function safeName(name: unknown): string {
  const n = typeof name === "string" ? name.trim() : ""
  if (!n || n === "." || n === ".." || n.startsWith(".") || /[/\\\0]/.test(n)) {
    throw new CleanupError(`Bad folder name: ${JSON.stringify(name)}`)
  }
  return n
}

const pad = (n: number) => String(n).padStart(2, "0")
/** Local time, like Python's time.strftime("%Y-%m-%d_%H%M%S"). */
export function batchName(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function parseBatch(name: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})$/.exec(name)
  if (!m) return null
  const [, y, mo, d, h, mi, s] = m.map(Number) as number[]
  return new Date(y!, mo! - 1, d!, h!, mi!, s!).getTime()
}

/** rename, falling back to copy + delete across filesystems. */
function move(src: string, dst: string): void {
  try {
    renameSync(src, dst)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err
    cpSync(src, dst, { recursive: true, errorOnExist: true, force: false })
    rmSync(src, { recursive: true, force: true })
  }
}

export type ItemRef = { lib?: unknown; folder?: unknown }
export type Failure = { item: unknown; error: string }

/** Moves `items` into a new trash batch. Only current candidates (`allowed`) are touched. */
export function moveToTrash(
  libPaths: Map<string, string>,
  items: ItemRef[],
  allowed: Candidate[],
): { moved: { batch: string; lib: string; folder: string }[]; failed: Failure[] } {
  if (!trashAvailable()) throw new CleanupError(`Trash folder ${trashDir()} is not mounted or not writable`)
  const ok = new Set(allowed.map((c) => `${c.lib}\0${c.folder}`))
  const batch = batchName()
  const moved: { batch: string; lib: string; folder: string }[] = []
  const failed: Failure[] = []
  for (const it of items) {
    let lib: string, folder: string
    try {
      lib = safeName(it.lib)
      folder = safeName(it.folder)
    } catch (e) {
      failed.push({ item: it, error: (e as Error).message })
      continue
    }
    const libPath = libPaths.get(lib)
    if (!libPath || !ok.has(`${lib}\0${folder}`)) {
      failed.push({ item: it, error: "not a cleanup candidate (any more)" })
      continue
    }
    try {
      const dstDir = join(trashDir(), batch, lib)
      mkdirSync(dstDir, { recursive: true })
      move(join(libPath, folder), join(dstDir, folder))
      moved.push({ batch, lib, folder })
    } catch (e) {
      failed.push({ item: it, error: (e as Error).message })
    }
  }
  return { moved, failed }
}

/**
 * Moves each misplaced folder's posters into the folder Kometa reads. Only current
 * "misplaced" candidates, and only into a folder that is absent or still empty, so
 * nothing is ever overwritten. The emptied sibling is removed.
 */
export function merge(
  libPaths: Map<string, string>,
  items: ItemRef[],
  allowed: Candidate[],
): { merged: { lib: string; folder: string; from: string }[]; failed: Failure[] } {
  const ok = new Map(allowed.filter((c) => c.reason === "misplaced" && c.mergeFrom)
    .map((c) => [`${c.lib}\0${c.folder}`, c.mergeFrom!] as const))
  const merged: { lib: string; folder: string; from: string }[] = []
  const failed: Failure[] = []
  for (const it of items) {
    let lib: string, folder: string
    try {
      lib = safeName(it.lib)
      folder = safeName(it.folder)
    } catch (e) {
      failed.push({ item: it, error: (e as Error).message })
      continue
    }
    const from = ok.get(`${lib}\0${folder}`)
    const libPath = libPaths.get(lib)
    if (!from || !libPath) {
      failed.push({ item: it, error: "not a merge candidate (any more)" })
      continue
    }
    const dst = join(libPath, folder)
    const src = join(libPath, from)
    try {
      if (!existsSync(dst)) {
        renameSync(src, dst)  // the folder Kometa reads does not exist yet
      } else {
        if (readdirSync(dst).length > 0) {
          failed.push({ item: it, error: "the target folder is no longer empty" })
          continue
        }
        for (const name of readdirSync(src)) move(join(src, name), join(dst, name))
        rmdirSync(src)
      }
      merged.push({ lib, folder, from })
    } catch (e) {
      failed.push({ item: it, error: (e as Error).message })
    }
  }
  return { merged, failed }
}

export type TrashItem = {
  batch: string
  lib: string
  folder: string
  files: number
  bytes: number
  deletedAt: number
  expiresAt: number
  /** Calendar dates read from the batch name ("2026-12-17"), free of timezone shifts. */
  deletedOn: string
  expiresOn: string
}

/** "2026-12-17_020214" -> ["2026-12-17", "2027-01-16"]; null for other names. */
export function batchDates(name: string): [string, string] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})_\d{6}$/.exec(name)
  if (!m) return null
  const day = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
  return [iso(day), iso(day + RETENTION_DAYS * 86_400_000)]
}

/** Everything in the trash, newest batch first. */
export function listTrash(): TrashItem[] {
  const out: TrashItem[] = []
  let batches: string[]
  try {
    batches = readdirSync(trashDir(), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch {
    return out
  }
  for (const b of batches.sort().reverse()) {
    const bpath = join(trashDir(), b)
    let when = parseBatch(b)
    if (when === null) {
      try { when = statSync(bpath).mtimeMs } catch { continue }
    }
    let libs: string[]
    try {
      libs = readdirSync(bpath, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    } catch {
      continue
    }
    for (const lib of libs) {
      let folders: string[]
      try {
        folders = readdirSync(join(bpath, lib), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
      } catch {
        continue
      }
      for (const f of folders.sort((a, z) => a.toLowerCase().localeCompare(z.toLowerCase()))) {
        const { files, bytes } = folderStats(join(bpath, lib, f))
        const expiresAt = when + RETENTION_DAYS * 86_400_000
        const [deletedOn, expiresOn] = batchDates(b)
          ?? [new Date(when).toISOString().slice(0, 10), new Date(expiresAt).toISOString().slice(0, 10)]
        out.push({ batch: b, lib: nfc(lib), folder: nfc(f), files, bytes, deletedAt: when, expiresAt, deletedOn, expiresOn })
      }
    }
  }
  return out
}

function trashPath(batch: unknown, lib: unknown, folder: unknown): string {
  return join(trashDir(), safeName(batch), safeName(lib), safeName(folder))
}

/** Drops now-empty <batch>/<lib> and <batch> folders. */
function pruneEmptyParents(path: string): void {
  for (let p = path, i = 0; i < 2 && p.startsWith(trashDir()) && p !== trashDir(); i++, p = dirname(p)) {
    try {
      if (readdirSync(p).length > 0) return
      rmdirSync(p)
    } catch {
      return
    }
  }
}

export type TrashRef = { batch?: unknown; lib?: unknown; folder?: unknown }

/** Moves trashed folders back. Never overwrites a folder that exists again. */
export function restore(
  libPaths: Map<string, string>,
  items: TrashRef[],
): { restored: { lib: string; folder: string }[]; failed: Failure[] } {
  const restored: { lib: string; folder: string }[] = []
  const failed: Failure[] = []
  for (const it of items) {
    let src: string, lib: string, folder: string
    try {
      src = trashPath(it.batch, it.lib, it.folder)
      lib = safeName(it.lib)
      folder = safeName(it.folder)
    } catch (e) {
      failed.push({ item: it, error: (e as Error).message })
      continue
    }
    const libPath = libPaths.get(lib)
    if (!libPath) {
      failed.push({ item: it, error: `no asset folder named “${lib}” is set up in Posterama` })
      continue
    }
    const dst = join(libPath, folder)
    if (!existsSync(src) || !statSync(src).isDirectory()) {
      failed.push({ item: it, error: "not in the trash" })
      continue
    }
    if (existsSync(dst)) {
      failed.push({ item: it, error: "a folder with that name exists again" })
      continue
    }
    try {
      move(src, dst)
      restored.push({ lib, folder })
      pruneEmptyParents(dirname(src))
    } catch (e) {
      failed.push({ item: it, error: (e as Error).message })
    }
  }
  return { restored, failed }
}

export function deleteForever(items: TrashRef[]): number {
  let removed = 0
  for (const it of items) {
    let path: string
    try {
      path = trashPath(it.batch, it.lib, it.folder)
    } catch {
      continue
    }
    if (existsSync(path)) {
      rmSync(path, { recursive: true, force: true })
      removed++
      pruneEmptyParents(dirname(path))
    }
  }
  return removed
}

/** Removes trash batches older than the retention. Returns their names. */
export function purgeExpired(now = Date.now()): string[] {
  const removed: string[] = []
  let batches: string[]
  try {
    batches = readdirSync(trashDir(), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch {
    return removed
  }
  const cutoff = now - RETENTION_DAYS * 86_400_000
  for (const b of batches) {
    const p = join(trashDir(), b)
    let when = parseBatch(b)
    if (when === null) {
      try { when = statSync(p).mtimeMs } catch { continue }
    }
    if (when < cutoff) {
      rmSync(p, { recursive: true, force: true })
      removed.push(b)
    }
  }
  return removed
}
