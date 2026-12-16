// lib/community-thumbs.ts — server-only
// Community template thumbnails are full-size PNGs (often 2 MB each). This
// fetches one from GitHub once, shrinks it to a small WebP and keeps it on disk,
// keyed by the file's git blob SHA, so the Community tab loads fast.

import { createHash } from "crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs"
import { join } from "path"
import sharp from "sharp"
import { THUMBS_DIR } from "@/lib/constants"

export const COMMUNITY_THUMBS_DIR = join(THUMBS_DIR, "community")
const MAX_BYTES = 20 * 1024 * 1024
export const COMMUNITY_THUMB_WIDTH = 400

/** Only template thumbnails on raw.githubusercontent.com, nothing else. */
export function isCommunityThumbUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === "https:" && u.hostname === "raw.githubusercontent.com" && u.pathname.endsWith("/resources/metadata/thumb.png") && !u.search && !u.hash
  } catch {
    return false
  }
}

/** The app URL for a community thumbnail: proxied, resized, versioned by blob SHA. */
export function communityThumbSrc(rawUrl: string, sha: string | undefined): string {
  const v = sha ? `&v=${encodeURIComponent(sha)}` : ""
  return `/api/community/thumb?u=${encodeURIComponent(rawUrl)}${v}`
}

/** The git blob SHA-1 of some bytes: what GitHub's tree lists for the file. */
export function gitBlobSha(buf: Buffer): string {
  return createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex")
}

/**
 * The thumbnail as a small WebP. `fresh` is false when GitHub's raw CDN still served an
 * older copy than `version` (it caches for minutes after a push): that copy is shown but
 * not kept, so the next request fetches again.
 */
export async function getCommunityThumb(url: string, version: string): Promise<{ body: Buffer; fresh: boolean }> {
  if (!isCommunityThumbUrl(url)) throw new Error("Not a template thumbnail URL")
  const key = createHash("sha1").update(`${url}\n${version}`).digest("hex")
  const file = join(COMMUNITY_THUMBS_DIR, `${key}.webp`)
  if (existsSync(file)) return { body: readFileSync(file), fresh: true }

  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(20000) })
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
  if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("Thumbnail too large")
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > MAX_BYTES) throw new Error("Thumbnail too large")

  const out = await sharp(buf).resize({ width: COMMUNITY_THUMB_WIDTH, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer()
  const fresh = !version || gitBlobSha(buf) === version
  if (fresh) {
    mkdirSync(COMMUNITY_THUMBS_DIR, { recursive: true })
    writeFileSync(file, out)
  }
  return { body: out, fresh }
}
