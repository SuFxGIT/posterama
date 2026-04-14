# Normalize Folders — Rename/Merge Safety Guards

**Date:** 2026-04-13
**Status:** ✅ Implemented

## Problem

`normalizeFolders` trusts the `tmdbId` stored in `posterMatches` rows. If a row was mismatched by TMDB title+year search (wrong film, coincidentally same year), normalize would rename/merge the disk folder toward Plex's canonical name for that wrong tmdbId — potentially a completely unrelated title.

---

## Design

Add two guards applied to every alias action (both RENAME pass and MERGE pass) before touching disk or DB.

### Guard 1 — Direct Plex confirmation

`plexMap[currentDirName]` gives Plex's own tmdbId for that exact directory name (derived from the file path on disk).

| `plexMap[currentDirName]` | Action |
|---|---|
| Present, equals `row.tmdbId` | Plex confirms mapping — proceed normally |
| Present, differs from `row.tmdbId` | DB has wrong tmdbId — **skip**, log `normalize_tmdb_mismatch` |
| Absent | Plex doesn't know this dir name (path mismatch case — the intended use case) — proceed to Guard 2 |

### Guard 2 — Title + year similarity (only when Guard 1 is inconclusive)

Only reached when `plexMap[currentDirName]` is absent.

1. Extract year from `currentDirName` and `canonicalDirName` using `DIR_YEAR_RE.exec(name)?.[1]` → `parseInt(match, 10)` → `null` if absent
2. Both have a year and they differ → **skip**, log `normalize_year_mismatch`. If neither or only one has a year, proceed.
3. Remove the year substring. Strip stop words (case-insensitive). Lowercase. Remove all non-alphabetic characters (keep only `[a-z]`).
4. If either normalized title is empty after step 3 → **skip**, log `normalize_empty_after_normalization`
5. Compute Jaro-Winkler similarity
6. Score < 0.8 → **skip**, log `normalize_title_mismatch`
7. Score ≥ 0.8 → allow

**Stop words to strip:** `a`, `an`, `the`, `and`, `of`, `in`, `to`, `for`, `with`, `at`, `by`, `from`, `on`

**Jaro-Winkler threshold:** 0.8

**Jaro-Winkler implementation:** inline pure-TS function, no external dependency.

---

## Example walkthroughs

### Safe rename (path mismatch, same title)
```
currentDirName:   "Interstellar (2014)"
canonicalDirName: "Interstellar"
plexMap["Interstellar (2014)"] → absent → Guard 2
year: current=2014, canonical=none → compatible
stripped titles: "interstellar" vs "interstellar"
JW similarity: 1.0 → ALLOW ✓
```

### Blocked (DB has wrong tmdbId, Plex confirms conflict)
```
currentDirName:   "Bad Boys (1995)"
row.tmdbId:       99999
plexMap["Bad Boys (1995)"] → 12345 (≠ 99999) → SKIP ✗
log: normalize_tmdb_mismatch
```

### Blocked (title too different)
```
currentDirName:   "Blade Runner (1982)"
canonicalDirName: "The Rock (1996)"
plexMap["Blade Runner (1982)"] → absent → Guard 2
year: 1982 ≠ 1996 → SKIP ✗
log: normalize_year_mismatch
```

### Blocked (same year, unrelated title)
```
currentDirName:   "It (2017)"
canonicalDirName: "Us (2017)"      ← wrong tmdbId that happens to be same year
plexMap["It (2017)"] → absent → Guard 2
year: 2017 == 2017 → proceed to title check
stripped: "it" vs "us"
JW similarity: 0.0 (no matching characters) → SKIP ✗
log: normalize_title_mismatch
```

---

## Implementation

### Helper: `normalizeTitle`

Strips year, stop words, and non-alpha characters for title comparison:

```ts
const STOP_WORDS = new Set(["a","an","the","and","of","in","to","for","with","at","by","from","on"])

function normalizeTitle(dirName: string): string {
  return dirName
    .replace(DIR_YEAR_RE, "")   // remove (YEAR)
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => !STOP_WORDS.has(w))
    .join("")
    .replace(/[^a-z]/g, "")     // keep only [a-z]
}
```

### Helper: `jaroWinkler`

Standard Jaro-Winkler per https://en.wikipedia.org/wiki/Jaro%E2%80%93Winkler_distance.
Returns 0–1 (1 = identical). Prefix bonus uses `p=0.1`, max 4 prefix chars.
Returns `0` when either string is empty (handled upstream by empty-string guard).

### Helper: `isSafeToNormalize`

Added to `lib/normalize.ts` (private, not exported):

```ts
function isSafeToNormalize(
  currentDirName: string,
  canonicalDirName: string,
  tmdbId: number,
  plexMap: Record<string, number>,
  folderId: string
): boolean
```

Returns `true` if the rename/merge is safe, `false` if it should be skipped. Logs on skip with `folderId`, `currentDirName`, `canonicalDirName`, `tmdbId` as fields.

### Call sites

**RENAME pass** — first statement inside `try`, before `renameSync`:
```ts
try {
  if (!isSafeToNormalize(row.title, canonicalDirName, tmdbId, plexMap, folder.id)) continue
  renameSync(currentPath, canonicalPath)
  ...
}
```

**MERGE pass** — first statement inside `try`, before any conflict/poster checks:
```ts
try {
  if (!isSafeToNormalize(staleDir, canonicalDirName, tmdbId, plexMap, folder.id)) { skipped++; continue }
  const canonicalHasPoster = ...
  ...
}
```

Note: `row.title === canonicalDirName` rows are already skipped by the existing `continue` before the guard is reached.

### Log messages

| msg | When |
|---|---|
| `normalize_tmdb_mismatch` | Guard 1: `plexMap[currentDirName]` present but ≠ `tmdbId` |
| `normalize_year_mismatch` | Guard 2: both titles have a year but years differ |
| `normalize_empty_after_normalization` | Guard 2: normalized title is empty string |
| `normalize_title_mismatch` | Guard 2: JW < 0.8 |

### Files modified

- `lib/normalize.ts` — add `STOP_WORDS`, `normalizeTitle`, `jaroWinkler`, `isSafeToNormalize` helpers; add guard call in both passes
- `lib/__tests__/normalize.test.ts` (new) — unit tests for `jaroWinkler`, `normalizeTitle`, `isSafeToNormalize`; integration tests for RENAME/MERGE with guard blocking

---

## Out of scope

- Fuzzy matching for Plex map building (Guard 1/2 only apply to the normalize rename/merge logic)
- Changing sync.ts matching logic
- Any UI changes
