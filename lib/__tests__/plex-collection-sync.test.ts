// @vitest-environment node
import { vi, describe, it, expect } from "vitest"

// plex-collection-sync.ts imports @/lib/db at module load, which opens a SQLite
// connection. Mock it before any imports to prevent the connection attempt.
vi.mock("@/lib/db", () => ({
  db: { select: vi.fn(), delete: vi.fn(), insert: vi.fn(), transaction: vi.fn() },
  getSettings: vi.fn(),
}))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock("@/lib/folder-stats", () => ({
  refreshFolderStats: vi.fn(),
}))

vi.mock("@/lib/plex", () => ({
  fetchPlexCollections: vi.fn(),
  fetchPlexCollectionMembers: vi.fn(),
}))

vi.mock("@/lib/tmdb", () => ({
  findBestCollectionMatch: vi.fn(),
}))

import { getClaimedLibraryKeys } from "@/lib/plex-collection-sync"
import type { AssetFolder } from "@/lib/schema"

function folder(overrides: Partial<AssetFolder> & { id: string }): AssetFolder {
  return {
    label: "Test",
    type: "movie",
    path: "/assets/test",
    plexLibraryKeys: null,
    createdAt: 0,
    updatedAt: 0,
    totalCount: 0,
    matchedCount: 0,
    unmatchedCount: 0,
    withPosterCount: 0,
    collectionCount: 0,
    ...overrides,
  }
}

describe("getClaimedLibraryKeys", () => {
  it("returns empty map for empty input", () => {
    expect(getClaimedLibraryKeys([])).toEqual(new Map())
  })

  it("returns empty map when no folders have plexLibraryKeys", () => {
    const result = getClaimedLibraryKeys([
      folder({ id: "f1", type: "collection", plexLibraryKeys: null }),
    ])
    expect(result.size).toBe(0)
  })

  it("returns empty map when no collection-type folders exist", () => {
    const result = getClaimedLibraryKeys([
      folder({ id: "f1", type: "movie", plexLibraryKeys: '["1"]' }),
      folder({ id: "f2", type: "tv",    plexLibraryKeys: '["2"]' }),
    ])
    expect(result.size).toBe(0)
  })

  it("maps each key to its collection folder", () => {
    const col = folder({ id: "c1", type: "collection", plexLibraryKeys: '["1","2"]' })
    const result = getClaimedLibraryKeys([col])
    expect(result.get("1")).toBe(col)
    expect(result.get("2")).toBe(col)
  })

  it("first folder wins when two collection folders share a key", () => {
    const col1 = folder({ id: "c1", type: "collection", plexLibraryKeys: '["1"]' })
    const col2 = folder({ id: "c2", type: "collection", plexLibraryKeys: '["1"]' })
    const result = getClaimedLibraryKeys([col1, col2])
    expect(result.size).toBe(1)
    expect(result.get("1")).toBe(col1)
  })

  it("ignores movie/tv folders even if they have library keys", () => {
    const result = getClaimedLibraryKeys([
      folder({ id: "f1", type: "movie", plexLibraryKeys: '["1"]' }),
      folder({ id: "c1", type: "collection", plexLibraryKeys: '["2"]' }),
    ])
    expect(result.has("1")).toBe(false)
    expect(result.has("2")).toBe(true)
  })

  it("handles malformed JSON in plexLibraryKeys gracefully", () => {
    const col = folder({ id: "c1", type: "collection", plexLibraryKeys: "not-json" })
    let result!: Map<string, AssetFolder>
    expect(() => { result = getClaimedLibraryKeys([col]) }).not.toThrow()
    expect(result.size).toBe(0)
  })
})
