# Normalize Folders — Safety Guards Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Goal:** Add two safety guards to `normalizeFolders` that prevent renaming/merging disk folders when the stored `tmdbId` doesn't match what Plex says, or when the target canonical name is unrelated to the current name.

**Architecture:** A single `isSafeToNormalize` helper encapsulates both guards. Guard 1 does a direct `plexMap` lookup; Guard 2 (only when Guard 1 is inconclusive) applies a year strict-check followed by Jaro-Winkler title similarity. The helper is called at the top of each pass's `try` block before any disk/DB mutation.

**Tech Stack:** TypeScript, Vitest, `lib/normalize.ts`, `lib/utils.ts` (for `DIR_YEAR_RE`), `lib/logger`

---

## Files

| File | Change |
|---|---|
| `lib/normalize.ts` | Add `STOP_WORDS`, `normalizeTitle`, `jaroWinkler`, `isSafeToNormalize`; wire guard into MERGE and RENAME passes |
| `lib/__tests__/normalize.test.ts` | New file — unit tests for helpers + integration tests for both passes |

---

### Task 1: Unit-test the pure helpers (`normalizeTitle`, `jaroWinkler`)

**Skills:** `test-driven-development`

**Files:**
- Create: `lib/__tests__/normalize.test.ts`
- Modify: `lib/normalize.ts`
- Modify: `lib/utils.ts` (export `DIR_YEAR_RE`)

- [ ] **Step 1: Load skills**

  Read `superpowers:test-driven-development` in full before proceeding.

- [ ] **Step 2: Create the test file with failing tests for `normalizeTitle`**

  `lib/__tests__/normalize.test.ts`:

  ```ts
  // @vitest-environment node
  import { vi, describe, it, expect, beforeEach } from "vitest"

  vi.mock("@/lib/logger", () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }))

  vi.mock("@/lib/db", () => ({
    db: {
      select: vi.fn(() => ({ from: vi.fn(() => ({ all: vi.fn(() => []), where: vi.fn(() => ({ all: vi.fn(() => []) })) })) }),
      insert: vi.fn(() => ({ values: vi.fn(() => ({ onConflictDoNothing: vi.fn(() => ({ run: vi.fn() })) })) }),
      delete: vi.fn(() => ({ where: vi.fn(() => ({ run: vi.fn() })) }),
    },
    getSettings: vi.fn(),
  }))

  vi.mock("@/lib/schema", () => ({
    assetFolders: {},
    posterMatches: {},
    parsePlexKeys: vi.fn(() => ["1"]),
    plexCollections: {},
  }))

  vi.mock("@/lib/plex", () => ({ fetchPlexTmdbMap: vi.fn() }))
  vi.mock("fs", () => ({ existsSync: vi.fn(), mkdirSync: vi.fn(), renameSync: vi.fn(), readdirSync: vi.fn(), copyFileSync: vi.fn(), unlinkSync: vi.fn(), rmdirSync: vi.fn() }))
  vi.mock("@/lib/folder-stats", () => ({ refreshFolderStats: vi.fn() }))
  vi.mock("@/lib/posters", () => ({ POSTER_FILENAMES: ["poster.jpg"] }))

  // These will fail until the helpers are exported for testing.
  // We use a workaround: export them from normalize.ts with an underscore prefix
  // and import them here. See Step 4.
  import { _normalizeTitle, _jaroWinkler } from "@/lib/normalize"

  describe("_normalizeTitle", () => {
    it("strips year and lowercases", () => {
      expect(_normalizeTitle("Interstellar (2014)")).toBe("interstellar")
    })

    it("strips stop words", () => {
      expect(_normalizeTitle("The Dark Knight (2008)")).toBe("darkknight")
    })

    it("strips punctuation", () => {
      expect(_normalizeTitle("Schindler's List (1993)")).toBe("schindlerslist")
    })

    it("returns empty string for all-stopword title", () => {
      expect(_normalizeTitle("The (2020)")).toBe("")
    })

    it("strips year from canonical name with no year", () => {
      expect(_normalizeTitle("Interstellar")).toBe("interstellar")
    })

    it("handles colons and other punctuation", () => {
      // "The" is a stop word and gets stripped → "amityville" + "evil" + "escapes"
      expect(_normalizeTitle("Amityville: The Evil Escapes (1989)")).toBe("amityvilleevilescapes")
    })
  })

  describe("_jaroWinkler", () => {
    it("returns 1 for identical strings", () => {
      expect(_jaroWinkler("interstellar", "interstellar")).toBe(1)
    })

    it("returns 0 for completely unrelated strings", () => {
      expect(_jaroWinkler("it", "us")).toBe(0)
    })

    it("returns high score for similar strings (prefix match)", () => {
      // "amityvilletheevilescapes" vs "amityvilleevilescapes" — one word difference
      const score = _jaroWinkler("amityvilletheevilescapes", "amityvilleevilescapes")
      expect(score).toBeGreaterThan(0.8)
    })

    it("returns high score for exact match after normalization", () => {
      expect(_jaroWinkler("interstellar", "interstellar")).toBe(1)
    })

    it("returns 0 for empty strings", () => {
      expect(_jaroWinkler("", "test")).toBe(0)
      expect(_jaroWinkler("test", "")).toBe(0)
      expect(_jaroWinkler("", "")).toBe(0)
    })
  })
  ```

- [ ] **Step 3: Run the tests — they should fail with import error**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -20
  ```

  Expected: FAIL — `_normalizeTitle` and `_jaroWinkler` not exported from `@/lib/normalize`.

- [ ] **Step 4a: Export `DIR_YEAR_RE` from `lib/utils.ts`**

  In `lib/utils.ts`, change:
  ```ts
  const DIR_YEAR_RE = /\((\d{4})\)/
  ```
  to:
  ```ts
  export const DIR_YEAR_RE = /\((\d{4})\)/
  ```

- [ ] **Step 4b: Import `DIR_YEAR_RE` in `lib/normalize.ts` and implement helpers**

  Add `DIR_YEAR_RE` to the import from `@/lib/utils`... wait, `utils.ts` currently has no imports from normalize. Add a new import line to `lib/normalize.ts` after the existing imports:

  ```ts
  import { DIR_YEAR_RE } from "@/lib/utils"
  ```

  Then add after the imports, before `normalizeFolders`:

  ```ts
  // ---------------------------------------------------------------------------
  // Pure helpers for normalize safety guards
  // ---------------------------------------------------------------------------

  const STOP_WORDS = new Set([
    "a","an","the","and","of","in","to","for","with","at","by","from","on",
  ])

  /** Exported for testing only — prefixed to discourage external use. */
  export function _normalizeTitle(dirName: string): string {
    return dirName
      .replace(DIR_YEAR_RE, "")    // remove (YEAR) — reuses the module-level constant
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 0 && !STOP_WORDS.has(w))
      .join("")
      .replace(/[^a-z]/g, "")      // keep only [a-z]
  }

  /** Exported for testing only. Standard Jaro-Winkler similarity [0,1]. */
  export function _jaroWinkler(s1: string, s2: string): number {
    if (s1 === s2) return 1
    if (s1.length === 0 || s2.length === 0) return 0

    const matchDist = Math.floor(Math.max(s1.length, s2.length) / 2) - 1
    const s1Matches = new Array<boolean>(s1.length).fill(false)
    const s2Matches = new Array<boolean>(s2.length).fill(false)

    let matches = 0
    let transpositions = 0

    for (let i = 0; i < s1.length; i++) {
      const start = Math.max(0, i - matchDist)
      const end = Math.min(i + matchDist + 1, s2.length)
      for (let j = start; j < end; j++) {
        if (s2Matches[j] || s1[i] !== s2[j]) continue
        s1Matches[i] = true
        s2Matches[j] = true
        matches++
        break
      }
    }

    if (matches === 0) return 0

    let k = 0
    for (let i = 0; i < s1.length; i++) {
      if (!s1Matches[i]) continue
      while (!s2Matches[k]) k++
      if (s1[i] !== s2[k]) transpositions++
      k++
    }

    const jaro =
      (matches / s1.length + matches / s2.length + (matches - transpositions / 2) / matches) / 3

    // Prefix bonus: up to 4 chars, scaling factor p=0.1
    let prefix = 0
    for (let i = 0; i < Math.min(4, s1.length, s2.length); i++) {
      if (s1[i] === s2[i]) prefix++
      else break
    }

    return jaro + prefix * 0.1 * (1 - jaro)
  }
  ```

- [ ] **Step 5: Run the tests — they should pass**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -20
  ```

  Expected: All `_normalizeTitle` and `_jaroWinkler` tests PASS.

- [ ] **Step 6: Commit**

  ```bash
  cd /mnt/user/projects/git/posterama
  git add lib/normalize.ts lib/__tests__/normalize.test.ts
  git commit -m "test: add unit tests for normalizeTitle and jaroWinkler helpers"
  ```

---

### Task 2: Implement and test `isSafeToNormalize`

**Skills:** `test-driven-development`

**Files:**
- Modify: `lib/normalize.ts`
- Modify: `lib/__tests__/normalize.test.ts`

- [ ] **Step 1: Load skills**

  Read `superpowers:test-driven-development` in full before proceeding.

- [ ] **Step 2: Add failing tests for `isSafeToNormalize`**

  Append to `lib/__tests__/normalize.test.ts`:

  ```ts
  import { _normalizeTitle, _jaroWinkler, _isSafeToNormalize } from "@/lib/normalize"
  ```

  Update the import line at the top to include `_isSafeToNormalize`.

  Then append the describe block:

  ```ts
  describe("_isSafeToNormalize", () => {
    const folderId = "folder1"

    // Guard 1: plexMap has current dir → matches tmdbId → safe
    it("allows when plexMap confirms the tmdbId", () => {
      const plexMap = { "Interstellar (2014)": 157336 }
      expect(_isSafeToNormalize("Interstellar (2014)", "Interstellar", 157336, plexMap, folderId)).toBe(true)
    })

    // Guard 1: plexMap has current dir → different tmdbId → blocked
    it("blocks when plexMap has a different tmdbId for the current dir", () => {
      const plexMap = { "Bad Boys (1995)": 12345 }
      expect(_isSafeToNormalize("Bad Boys (1995)", "The Rock (1996)", 99999, plexMap, folderId)).toBe(false)
    })

    // Guard 1: plexMap absent → Guard 2: same title, compatible years → safe
    it("allows when plexMap absent and titles match after normalization", () => {
      const plexMap: Record<string, number> = {}
      expect(_isSafeToNormalize("Interstellar (2014)", "Interstellar", 157336, plexMap, folderId)).toBe(true)
    })

    // Guard 2: years both present, differ → blocked
    it("blocks when years differ", () => {
      const plexMap: Record<string, number> = {}
      expect(_isSafeToNormalize("Blade Runner (1982)", "The Rock (1996)", 99999, plexMap, folderId)).toBe(false)
    })

    // Guard 2: years match, title too different → blocked
    it("blocks when JW similarity is below threshold", () => {
      const plexMap: Record<string, number> = {}
      expect(_isSafeToNormalize("It (2017)", "Us (2017)", 99999, plexMap, folderId)).toBe(false)
    })

    // Guard 2: title normalizes to empty → blocked
    it("blocks when normalized title is empty", () => {
      const plexMap: Record<string, number> = {}
      // "The (2020)" → "" after normalization
      expect(_isSafeToNormalize("The (2020)", "A (2020)", 99999, plexMap, folderId)).toBe(false)
    })

    // Guard 2: only one title has year → compatible, title similar → safe
    it("allows when only one title has a year and titles match", () => {
      const plexMap: Record<string, number> = {}
      expect(_isSafeToNormalize("Interstellar (2014)", "Interstellar", 157336, plexMap, folderId)).toBe(true)
    })

    // Guard 2: small title variation (colon/article difference) → safe
    it("allows minor title differences (colon removed for canonical)", () => {
      const plexMap: Record<string, number> = {}
      // "Amityville The Evil Escapes" vs "Amityville: The Evil Escapes"
      expect(
        _isSafeToNormalize(
          "Amityville The Evil Escapes (1989)",
          "Amityville: The Evil Escapes (1989)",
          55377,
          plexMap,
          folderId
        )
      ).toBe(true)
    })
  })
  ```

- [ ] **Step 3: Run the tests — they should fail**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -20
  ```

  Expected: FAIL — `_isSafeToNormalize` not exported.

- [ ] **Step 4: Implement `isSafeToNormalize` in `lib/normalize.ts`**

  Add after `_jaroWinkler`, before `normalizeFolders`:

  ```ts
  function extractYear(dirName: string): number | null {
    const m = DIR_YEAR_RE.exec(dirName)
    return m ? parseInt(m[1]!, 10) : null
  }

  /** Exported for testing only. Returns true if the rename/merge is safe to proceed. */
  export function _isSafeToNormalize(
    currentDirName: string,
    canonicalDirName: string,
    tmdbId: number,
    plexMap: Record<string, number>,
    folderId: string
  ): boolean {
    // Guard 1: direct Plex confirmation
    const plexTmdbId = plexMap[currentDirName]
    if (plexTmdbId !== undefined) {
      if (plexTmdbId === tmdbId) return true  // Plex confirms — proceed
      logger.warn({
        msg: "normalize_tmdb_mismatch",
        folderId,
        dirName: currentDirName,
        canonicalDirName,
        dbTmdbId: tmdbId,
        plexTmdbId,
      })
      return false
    }

    // Guard 2: title + year similarity (plexMap had no entry for this dir name)
    const currentYear = extractYear(currentDirName)
    const canonicalYear = extractYear(canonicalDirName)

    if (currentYear !== null && canonicalYear !== null && currentYear !== canonicalYear) {
      logger.warn({
        msg: "normalize_year_mismatch",
        folderId,
        currentDir: currentDirName,
        canonicalDir: canonicalDirName,
        currentYear,
        canonicalYear,
      })
      return false
    }

    const normCurrent = _normalizeTitle(currentDirName)
    const normCanonical = _normalizeTitle(canonicalDirName)

    if (normCurrent.length === 0 || normCanonical.length === 0) {
      logger.warn({
        msg: "normalize_empty_after_normalization",
        folderId,
        currentDir: currentDirName,
        canonicalDir: canonicalDirName,
      })
      return false
    }

    const score = _jaroWinkler(normCurrent, normCanonical)
    if (score < 0.8) {
      logger.warn({
        msg: "normalize_title_mismatch",
        folderId,
        currentDir: currentDirName,
        canonicalDir: canonicalDirName,
        score,
      })
      return false
    }

    return true
  }
  ```

  > Note: `_normalizeTitle` and `extractYear` both reuse `DIR_YEAR_RE` — a module-level regex constant exported from `lib/utils.ts`. This requires adding `export` to it (see next step).

- [ ] **Step 5: Run the tests — they should pass**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -20
  ```

  Expected: All tests PASS.

- [ ] **Step 6: Run typecheck**

  ```bash
  cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | tail -5
  ```

  Expected: No errors.

- [ ] **Step 7: Commit**

  ```bash
  cd /mnt/user/projects/git/posterama
  git add lib/normalize.ts lib/__tests__/normalize.test.ts
  git commit -m "feat: implement isSafeToNormalize guard helper"
  ```

---

### Task 3: Wire guards into RENAME and MERGE passes

**Skills:** `test-driven-development`

**Files:**
- Modify: `lib/normalize.ts`
- Modify: `lib/__tests__/normalize.test.ts`

- [ ] **Step 1: Load skills**

  Read `superpowers:test-driven-development` in full before proceeding.

- [ ] **Step 2: Add failing integration tests for the RENAME pass guard**

  Append to `lib/__tests__/normalize.test.ts`. These tests call `normalizeFolders` with mocked DB, FS, and Plex — the guard should block renames when tmdbId mismatches.

  All mocks (`@/lib/db`, `fs`, `@/lib/plex`, `@/lib/schema`, `@/lib/folder-stats`, `@/lib/posters`) are already present from Task 1's test file setup. No new mocks needed at the top.

  Add these imports and helper near the top of the integration section (after the existing imports):

  ```ts
  import { db, getSettings } from "@/lib/db"
  import { fetchPlexTmdbMap } from "@/lib/plex"
  import * as fs from "fs"
  import { normalizeFolders } from "@/lib/normalize"

  function makeDbMock(folders: unknown[], rows: unknown[]) {
    const runMock = vi.fn()
    const chainMock = {
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      all: vi.fn(),
      values: vi.fn().mockReturnThis(),
      run: runMock,
      onConflictDoNothing: vi.fn().mockReturnThis(),
      set: vi.fn().mockReturnThis(),
    }
    // First call to .all() returns folders (assetFolders), second returns rows (posterMatches)
    chainMock.all
      .mockReturnValueOnce(folders)
      .mockReturnValueOnce(rows)
    ;(db.select as ReturnType<typeof vi.fn>).mockReturnValue(chainMock)
    ;(db.insert as ReturnType<typeof vi.fn>).mockReturnValue(chainMock)
    ;(db.delete as ReturnType<typeof vi.fn>).mockReturnValue(chainMock)
    return { runMock }
  }
  ```

  Then add integration test:

  ```ts
  describe("normalizeFolders — RENAME pass guard", () => {
    beforeEach(() => {
      vi.clearAllMocks()
      ;(getSettings as ReturnType<typeof vi.fn>).mockReturnValue({
        plexUrl: "http://plex",
        plexToken: "token",
      })
    })

    it("skips rename when plexMap has a different tmdbId for the current dir", async () => {
      const folder = { id: "f1", path: "/media", type: "movie", plexLibraryKeys: "[1]" }
      const row = { folderId: "f1", title: "Bad Boys (1995)", tmdbId: 99999, mediaType: "movie", matchSource: "search" }

      makeDbMock([folder], [row])

      // plexMap: "Bad Boys (1995)" → 12345 (different tmdbId), canonical for 99999 = "The Rock (1996)"
      ;(fetchPlexTmdbMap as ReturnType<typeof vi.fn>).mockResolvedValue({
        "Bad Boys (1995)": 12345,
        "The Rock (1996)": 99999,
      })
      ;(fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(false)

      const result = await normalizeFolders()

      expect(fs.renameSync).not.toHaveBeenCalled()
      expect(result.renamed).toBe(0)
      expect(result.skipped).toBe(0) // guard blocks silently (no skipped increment for guard)
    })

    it("performs rename when plexMap confirms tmdbId", async () => {
      const folder = { id: "f1", path: "/media", type: "movie", plexLibraryKeys: "[1]" }
      const row = { folderId: "f1", title: "Interstellar (2014)", tmdbId: 157336, mediaType: "movie", matchSource: "search" }

      makeDbMock([folder], [row])

      ;(fetchPlexTmdbMap as ReturnType<typeof vi.fn>).mockResolvedValue({
        "Interstellar (2014)": 157336,
        "Interstellar": 157336,
      })
      ;(fs.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(false)

      const result = await normalizeFolders()

      expect(fs.renameSync).toHaveBeenCalledWith("/media/Interstellar (2014)", "/media/Interstellar")
      expect(result.renamed).toBe(1)
    })
  })
  ```

- [ ] **Step 3: Run integration tests — they should fail**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts --reporter=verbose 2>&1 | grep -E "(PASS|FAIL|✓|✗|×)" | tail -20
  ```

  Expected: FAIL for the integration tests (guard not yet wired into normalizeFolders).

- [ ] **Step 4: Wire the guard into the RENAME pass**

  In `lib/normalize.ts`, locate the RENAME pass `try` block:

  ```ts
      try {
        renameSync(currentPath, canonicalPath)
  ```

  Replace with:

  ```ts
      try {
        if (!_isSafeToNormalize(row.title, canonicalDirName, tmdbId, plexMap, folder.id)) continue
        renameSync(currentPath, canonicalPath)
  ```

- [ ] **Step 5: Wire the guard into the MERGE pass**

  In `lib/normalize.ts`, locate the MERGE pass `try` block (inside the `for (const staleDir of staleDirs)` loop):

  ```ts
        try {
          const canonicalHasPoster = POSTER_FILENAMES.some((f) =>
  ```

  Replace with:

  ```ts
        try {
          if (!_isSafeToNormalize(staleDir, canonicalDirName, tmdbId, plexMap, folder.id)) { skipped++; continue }
          const canonicalHasPoster = POSTER_FILENAMES.some((f) =>
  ```

- [ ] **Step 6: Run all normalize tests**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts --reporter=verbose 2>&1 | tail -30
  ```

  Expected: All tests PASS.

- [ ] **Step 7: Run full test suite to confirm no regressions**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run 2>&1 | tail -10
  ```

  Expected: All tests PASS.

- [ ] **Step 8: Run typecheck**

  ```bash
  cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | tail -5
  ```

  Expected: No errors.

- [ ] **Step 9: Commit**

  ```bash
  cd /mnt/user/projects/git/posterama
  git add lib/normalize.ts lib/__tests__/normalize.test.ts
  git commit -m "feat: wire safety guards into normalize RENAME and MERGE passes"
  ```
