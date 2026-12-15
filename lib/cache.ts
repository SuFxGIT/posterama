// lib/cache.ts — server-only

import { and, eq, gt, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { apiCache, apiCacheStats } from "@/lib/schema"

// Registry of all named caches — add entries here when adding new external API caches
export const CACHE_REGISTRY: Record<string, { label: string; ttl: string }> = {
  tmdb: { label: "TMDB API", ttl: "Search 24h · Details & Find 7d" },
  community: { label: "Community repos", ttl: "1h" },
  "community-repos": { label: "Community templates", ttl: "Until the repo changes" },
}

export type CacheStats = {
  name: string
  label: string
  ttl: string
  hits: number
  misses: number
  totalKeys: number
  sizeBytes: number
}

export function cacheGet(cacheName: string, key: string): unknown | null {
  const row = db
    .select()
    .from(apiCache)
    .where(
      and(
        eq(apiCache.cacheName, cacheName),
        eq(apiCache.key, key),
        gt(apiCache.expiresAt, Date.now())
      )
    )
    .get()

  if (row) {
    db.insert(apiCacheStats)
      .values({ name: cacheName, hits: 1, misses: 0 })
      .onConflictDoUpdate({
        target: apiCacheStats.name,
        set: { hits: sql`${apiCacheStats.hits} + 1` },
      })
      .run()
    return JSON.parse(row.data) as unknown
  }

  db.insert(apiCacheStats)
    .values({ name: cacheName, hits: 0, misses: 1 })
    .onConflictDoUpdate({
      target: apiCacheStats.name,
      set: { misses: sql`${apiCacheStats.misses} + 1` },
    })
    .run()
  return null
}

export function cacheSet(
  cacheName: string,
  key: string,
  data: unknown,
  ttlMs: number
): void {
  const serialized = JSON.stringify(data)
  const expiresAt = Date.now() + ttlMs

  // O(log n) indexed PK lookup — read current byte length before overwriting.
  // Two separate DB calls are safe: Node.js is single-threaded and better-sqlite3
  // serialises all writes, so no other writer can interleave between these two calls.
  const existing = db
    .select({ len: sql<number>`LENGTH(${apiCache.data})` })
    .from(apiCache)
    .where(and(eq(apiCache.cacheName, cacheName), eq(apiCache.key, key)))
    .get()
  const oldLen = existing?.len ?? 0

  db.insert(apiCache)
    .values({ cacheName, key, data: serialized, expiresAt })
    .onConflictDoUpdate({
      target: [apiCache.cacheName, apiCache.key],
      set: { data: serialized, expiresAt },
    })
    .run()

  const newLen = serialized.length
  db.insert(apiCacheStats)
    .values({ name: cacheName, hits: 0, misses: 0, sizeBytes: newLen })
    .onConflictDoUpdate({
      target: apiCacheStats.name,
      set: { sizeBytes: sql`${apiCacheStats.sizeBytes} + ${newLen} - ${oldLen}` },
    })
    .run()
}

export function cacheFlush(cacheName: string): number {
  const result = db.delete(apiCache).where(eq(apiCache.cacheName, cacheName)).run()
  db.update(apiCacheStats)
    .set({ hits: 0, misses: 0, sizeBytes: 0 })
    .where(eq(apiCacheStats.name, cacheName))
    .run()
  return result.changes
}

export function getAllCacheStats(): CacheStats[] {
  return Object.entries(CACHE_REGISTRY).map(([name, config]) => {
    const stats = db
      .select()
      .from(apiCacheStats)
      .where(eq(apiCacheStats.name, name))
      .get()

    const keyCount = db
      .select({ totalKeys: sql<number>`COUNT(*)` })
      .from(apiCache)
      .where(eq(apiCache.cacheName, name))
      .get()

    return {
      name,
      label: config.label,
      ttl: config.ttl,
      hits: stats?.hits ?? 0,
      misses: stats?.misses ?? 0,
      totalKeys: keyCount?.totalKeys ?? 0,
      sizeBytes: stats?.sizeBytes ?? 0,
    }
  })
}
