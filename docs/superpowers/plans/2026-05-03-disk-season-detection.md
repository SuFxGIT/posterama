# Disk-Based Season Detection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Surface season files from disk in the poster editor's season dropdown, enabling season poster uploads for unmatched TV folders and gap seasons beyond TMDB's count.

**Architecture:** The `/info` API route merges `seasonPosterStates` DB rows with a synchronous `readdirSync` disk scan, tagging each season entry with `tmdbVerified`. The `poster-editor-dialog` consumes the new field, computes a gap-filled `seasonDisplayList` memo, and renders it with TMDB badges and "Add Season N" items. `poster-grid.tsx` passes `folderType` down to the dialog.

**Tech Stack:** Next.js App Router route handler (Node.js sync I/O), React 19 + TypeScript strict, Drizzle ORM (better-sqlite3), vitest + React Testing Library

---

### Task 1: Update `/info` route — disk scan + `tmdbVerified`

**Skills:** none

**Files:**
- Modify: `app/api/asset-folders/[id]/posters/[title]/info/route.ts`
- Create: `app/api/asset-folders/[id]/posters/[title]/info/__tests__/route.test.ts`

---

- [ ] **Step 1: Create the test file**

```ts
// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("next/server", () => ({
  NextResponse: {
    json: vi.fn((data: unknown, init?: { status?: number }) => ({
      _data: data,
      _status: init?.status ?? 200,
    })),
  },
}))

vi.mock("fs", () => ({
  readdirSync: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: { select: vi.fn() },
  getAssetFolderById: vi.fn(),
  getSettings: vi.fn(),
}))

vi.mock("@/lib/schema", () => ({
  collectionMembers: {},
  mediaItems: {},
  plexCollections: {},
  posterMatches: {},
  seasonPosterStates: {},
}))

vi.mock("@/lib/tmdb", () => ({
  getCollectionDetails: vi.fn(),
}))

vi.mock("@/lib/api-utils", () => ({
  sanitizeTitlePath: vi.fn(),
}))

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}))

// NOTE: @/lib/posters is intentionally NOT mocked — the real SEASON_FILE_RE (/^Season\d+\./i)
// is imported by the route and used directly in the disk-scan logic.
// vitest (node env) can import it without issues since it's pure TypeScript constants.

import { readdirSync } from "fs"
import { db, getAssetFolderById } from "@/lib/db"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { GET } from "../route"

const FOLDER = { id: "f1", path: "/media/tv", label: "TV", type: "tv" }
const TITLE = "Breaking Bad (2008)"
const TITLE_DIR = "/media/tv/Breaking Bad (2008)"

// Builds a mock that supports the fluent Drizzle query builder pattern:
// db.select().from(...).where(...).orderBy(...).get()  or  .all()
function makeChain(getResult: unknown = null, allResult: unknown[] = []) {
  const get = vi.fn().mockReturnValue(getResult)
  const all = vi.fn().mockReturnValue(allResult)
  const orderBy = vi.fn().mockReturnValue({ get, all })
  const where = vi.fn().mockReturnValue({ get, all, orderBy })
  const from = vi.fn().mockReturnValue({ where, get, all, orderBy })
  return { from }
}

async function callGet() {
  return GET({} as Request, {
    params: Promise.resolve({ id: "f1", title: encodeURIComponent(TITLE) }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getAssetFolderById).mockReturnValue(FOLDER as any)
  vi.mocked(sanitizeTitlePath).mockReturnValue({
    ok: true,
    decodedTitle: TITLE,
    titleDir: TITLE_DIR,
  })
  // Default DB setup: no posterMatch, no plexCollection, no seasonRows
  vi.mocked(db.select)
    .mockReturnValueOnce(makeChain(null, []) as any)  // posterMatches → null
    .mockReturnValueOnce(makeChain(null, []) as any)  // plexCollections → null
    .mockReturnValueOnce(makeChain(null, []) as any)  // seasonPosterStates → []
  vi.mocked(readdirSync).mockReturnValue([] as any)
})
```

Save at `app/api/asset-folders/[id]/posters/[title]/info/__tests__/route.test.ts`.

---

- [ ] **Step 2: Write the failing tests**

Append to the same file:

```ts
describe("GET /api/asset-folders/[id]/posters/[title]/info — season detection", () => {
  it("DB seasons have tmdbVerified: true", async () => {
    vi.mocked(db.select)
      .mockReset()
      .mockReturnValueOnce(makeChain(null, []) as any)  // posterMatches
      .mockReturnValueOnce(makeChain(null, []) as any)  // plexCollections
      .mockReturnValueOnce(makeChain(null, [            // seasonPosterStates
        { seasonNumber: 1, hasPoster: true },
        { seasonNumber: 2, hasPoster: false },
      ]) as any)
    vi.mocked(readdirSync).mockReturnValue([] as any)

    const res = await callGet()
    const seasons = (res as any)._data.seasons

    expect(seasons).toHaveLength(2)
    expect(seasons[0]).toMatchObject({ seasonNumber: 1, hasPoster: true, tmdbVerified: true })
    expect(seasons[1]).toMatchObject({ seasonNumber: 2, hasPoster: false, tmdbVerified: true })
  })

  it("disk-only season has tmdbVerified: false and hasPoster: true", async () => {
    vi.mocked(readdirSync).mockReturnValue(["Season3.jpg", "poster.jpg"] as any)

    const res = await callGet()
    const seasons = (res as any)._data.seasons

    expect(seasons).toHaveLength(1)
    expect(seasons[0]).toMatchObject({
      seasonNumber: 3,
      name: null,
      hasPoster: true,
      tmdbVerified: false,
    })
  })

  it("disk season matching a DB season is deduplicated — DB row wins", async () => {
    vi.mocked(db.select)
      .mockReset()
      .mockReturnValueOnce(makeChain(null, []) as any)
      .mockReturnValueOnce(makeChain(null, []) as any)
      .mockReturnValueOnce(makeChain(null, [
        { seasonNumber: 1, hasPoster: true },
      ]) as any)
    vi.mocked(readdirSync).mockReturnValue(["Season1.jpg"] as any)

    const res = await callGet()
    const seasons = (res as any)._data.seasons

    expect(seasons).toHaveLength(1)
    expect(seasons[0]).toMatchObject({ seasonNumber: 1, tmdbVerified: true })
  })

  it("ENOENT from readdirSync is swallowed — response is 200 with empty seasons", async () => {
    vi.mocked(readdirSync).mockImplementation(() => {
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" })
    })

    const res = await callGet()

    expect((res as any)._status).toBe(200)
    expect((res as any)._data.seasons).toHaveLength(0)
  })

  it("mixed DB and disk seasons are sorted by seasonNumber ascending", async () => {
    vi.mocked(db.select)
      .mockReset()
      .mockReturnValueOnce(makeChain(null, []) as any)
      .mockReturnValueOnce(makeChain(null, []) as any)
      .mockReturnValueOnce(makeChain(null, [
        { seasonNumber: 3, hasPoster: true },
      ]) as any)
    vi.mocked(readdirSync).mockReturnValue(["Season1.jpg"] as any)

    const res = await callGet()
    const seasons = (res as any)._data.seasons

    expect(seasons).toHaveLength(2)
    expect(seasons[0].seasonNumber).toBe(1)
    expect(seasons[1].seasonNumber).toBe(3)
  })
})
```

---

- [ ] **Step 3: Run tests — verify they fail**

```bash
npx vitest run "app/api/asset-folders/\[id\]/posters/\[title\]/info/__tests__/route.test.ts"
```

Expected: tests fail (route doesn't yet emit `tmdbVerified`, `readdirSync` not imported)

---

- [ ] **Step 4: Implement the route changes**

In `app/api/asset-folders/[id]/posters/[title]/info/route.ts`:

**4a — Add two imports** at the top of the file, after the existing import block:

```ts
import { readdirSync } from "fs"
import { SEASON_FILE_RE } from "@/lib/posters"
```

**4b — Extend the existing destructure** (the only `sanitized` destructure in the file, currently `const { decodedTitle } = sanitized`):

```ts
// before:
const { decodedTitle } = sanitized
// after:
const { decodedTitle, titleDir } = sanitized
```

**4c — Add the disk scan** immediately after the `seasonRows` query (the `.all()` call that populates `seasonRows`), before the `// Build a name lookup` comment:

```ts
// Disk scan — detect SeasonNN.* files not already in DB
const dbSeasonNumbers = new Set(seasonRows.map((r) => r.seasonNumber))
let diskSeasons: { seasonNumber: number }[] = []
try {
  const files = readdirSync(titleDir)
  for (const f of files) {
    if (!SEASON_FILE_RE.test(f)) continue
    const m = /^Season(\d+)\./i.exec(f)
    if (!m) continue
    const num = parseInt(m[1]!, 10)
    if (!isNaN(num) && !dbSeasonNumbers.has(num)) {
      diskSeasons.push({ seasonNumber: num })
      dbSeasonNumbers.add(num)
    }
  }
} catch {
  // dir vanished or unreadable — non-fatal
}
```

**4d — Declare a `seasons` constant** above the existing `const response = { ... }` object:

```ts
const seasons = [
  ...seasonRows.map((r) => ({
    seasonNumber: r.seasonNumber,
    name: seasonNameMap.get(r.seasonNumber) ?? null,
    hasPoster: r.hasPoster,
    tmdbVerified: true as const,
  })),
  ...diskSeasons.map((s) => ({
    seasonNumber: s.seasonNumber,
    name: null,
    hasPoster: true,
    tmdbVerified: false as const,
  })),
].sort((a, b) => a.seasonNumber - b.seasonNumber)
```

**4e — Replace the inline `seasons:` expression** inside `const response = { ... }`:

Find and replace this block (it is the only `seasons:` key in the response object):

```ts
      seasons: seasonRows.map((r) => ({
        seasonNumber: r.seasonNumber,
        name: seasonNameMap.get(r.seasonNumber) ?? null,
        hasPoster: r.hasPoster,
      })),
```

with the shorthand reference:

```ts
      seasons,
```

---

- [ ] **Step 5: Run tests — verify they pass**

```bash
npx vitest run "app/api/asset-folders/\[id\]/posters/\[title\]/info/__tests__/route.test.ts"
```

Expected: all 5 tests PASS

---

- [ ] **Step 6: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors

---

- [ ] **Step 7: Commit**

```bash
git add "app/api/asset-folders/[id]/posters/[title]/info/route.ts" \
        "app/api/asset-folders/[id]/posters/[title]/info/__tests__/route.test.ts"
git commit -m "feat: /info route — merge disk seasons with DB, add tmdbVerified field"
```

---

### Task 2: Update `poster-editor-dialog.tsx` — type, prop, condition, list, render

**Skills:** none

**Files:**
- Modify: `components/poster-editor-dialog.tsx`
- Create: `components/__tests__/poster-editor-season-display.test.tsx`

The component is large with many hooks. Tests mock the shadcn `Select` family with simple HTML equivalents so SelectItem children are always in the DOM (no Radix portal/open-state issues). `useQuery` is mocked to return controlled `PosterInfoResponse` data. A `beforeAll` block stubs `ResizeObserver` and `scrollIntoView` which jsdom 29 omits (Radix ScrollArea and Select use them in effects — without stubs the suite crashes before any assertion).

---

- [ ] **Step 1: Create the test file**

```tsx
// @vitest-environment jsdom
import * as React from "react"
import { vi, describe, it, expect, beforeAll, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"

// Mock shadcn Select so items render as plain HTML (no Radix portal or open-state needed)
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children: React.ReactNode }) => (
    <button role="combobox">{children}</button>
  ),
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectItem: ({ children, value }: { children: React.ReactNode; value: string }) => (
    <div role="option" data-value={value}>{children}</div>
  ),
}))

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>()
  return {
    ...actual,
    useQuery: vi.fn(),
    useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
    useQueryClient: vi.fn(() => ({ invalidateQueries: vi.fn() })),
  }
})

vi.mock("react-dropzone", () => ({
  useDropzone: () => ({
    getRootProps: () => ({}),
    getInputProps: () => ({}),
    isDragActive: false,
  }),
}))

vi.mock("react-easy-crop", () => ({
  default: () => <div data-testid="cropper" />,
}))

vi.mock("@/components/poster-loading-context", () => ({
  usePosterLoading: () => ({ refreshCard: vi.fn() }),
}))

vi.mock("@/lib/constants", () => ({
  TMDB_THUMB_BASE: "https://image.tmdb.org/t/p/w185",
  TMDB_THUMB_BASE_WIDE: "https://image.tmdb.org/t/p/w300",
  TMDB_IMAGE_BASE: "https://image.tmdb.org/t/p/original",
}))

import { useQuery } from "@tanstack/react-query"
import { PosterEditorDialog } from "../poster-editor-dialog"

type Season = {
  seasonNumber: number
  name: string | null
  hasPoster: boolean
  tmdbVerified: boolean
}

function buildInfo(seasons: Season[], mediaType?: "tv" | "movie") {
  return {
    dirTitle: "The Wire (2002)",
    folderLabel: "TV",
    folderPath: "/media/tv",
    match: mediaType
      ? { tmdbId: 1234, mediaType, matchSource: null, matchedAt: 0 }
      : null,
    collection: null,
    media: null,
    seasons,
    syncedAt: null,
  }
}

const baseProps = {
  open: true,
  onOpenChange: vi.fn(),
  folderId: "f1",
  dirTitle: "The Wire (2002)",
}

beforeAll(() => {
  // jsdom 29 does not implement ResizeObserver (used by Radix ScrollArea inside DialogContent)
  // or scrollIntoView (used by Radix Select). Stub both so tests don't crash before any assertion.
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useQuery).mockReturnValue({ data: undefined, isLoading: false } as any)
  vi.spyOn(Storage.prototype, "getItem").mockReturnValue(null)
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {})
})
```

Save at `components/__tests__/poster-editor-season-display.test.tsx`.

---

- [ ] **Step 2: Write the failing tests**

Append to the same file:

```tsx
describe("PosterEditorDialog — season dropdown display", () => {
  it("shows 'Add Season 1 poster' when folderType=tv, info loaded, zero seasons", () => {
    vi.mocked(useQuery)
      .mockReturnValueOnce({ data: buildInfo([]), isLoading: false } as any)
      .mockReturnValue({ data: undefined, isLoading: false } as any)

    render(<PosterEditorDialog {...baseProps} folderType="tv" />)

    expect(screen.getByText("Add Season 1 poster")).toBeInTheDocument()
  })

  it("fills gap: shows 'Add Season 2 poster' when S1 and S3 exist", () => {
    const seasons: Season[] = [
      { seasonNumber: 1, name: "Season 1", hasPoster: true, tmdbVerified: true },
      { seasonNumber: 3, name: "Season 3", hasPoster: true, tmdbVerified: true },
    ]
    vi.mocked(useQuery)
      .mockReturnValueOnce({ data: buildInfo(seasons, "tv"), isLoading: false } as any)
      .mockReturnValue({ data: undefined, isLoading: false } as any)

    render(<PosterEditorDialog {...baseProps} />)

    expect(screen.getByText("Add Season 2 poster")).toBeInTheDocument()
    // Always appends next-season item after last known season
    expect(screen.getByText("Add Season 4 poster")).toBeInTheDocument()
  })

  it("shows TMDB badge on tmdbVerified seasons", () => {
    const seasons: Season[] = [
      { seasonNumber: 1, name: "Season 1", hasPoster: true, tmdbVerified: true },
    ]
    vi.mocked(useQuery)
      .mockReturnValueOnce({ data: buildInfo(seasons, "tv"), isLoading: false } as any)
      .mockReturnValue({ data: undefined, isLoading: false } as any)

    render(<PosterEditorDialog {...baseProps} />)

    expect(screen.getByText("TMDB")).toBeInTheDocument()
  })

  it("does NOT show TMDB badge on disk-only seasons", () => {
    const seasons: Season[] = [
      { seasonNumber: 1, name: null, hasPoster: true, tmdbVerified: false },
    ]
    vi.mocked(useQuery)
      .mockReturnValueOnce({ data: buildInfo(seasons, "tv"), isLoading: false } as any)
      .mockReturnValue({ data: undefined, isLoading: false } as any)

    render(<PosterEditorDialog {...baseProps} />)

    expect(screen.queryByText("TMDB")).not.toBeInTheDocument()
  })

  it("season dropdown is absent when folderType is undefined and match is null", () => {
    vi.mocked(useQuery)
      .mockReturnValueOnce({ data: buildInfo([]), isLoading: false } as any)
      .mockReturnValue({ data: undefined, isLoading: false } as any)

    render(<PosterEditorDialog {...baseProps} />)

    // "Add Season N poster" text is unique to the season dropdown — absent means hasSeasonsForEditor is false.
    // (Do NOT use queryByRole("combobox") — the template selector <Button role="combobox"> at line 586
    //  of poster-editor-dialog.tsx is always in the DOM and would cause a false positive.)
    expect(screen.queryByText(/Add Season \d+ poster/)).not.toBeInTheDocument()
  })
})
```

---

- [ ] **Step 3: Run tests — verify they fail**

```bash
npx vitest run components/__tests__/poster-editor-season-display.test.tsx
```

Expected: FAIL (component has no `folderType` prop, no `seasonDisplayList`, `tmdbVerified` unknown)

---

- [ ] **Step 4: Add `tmdbVerified` to `PosterInfoResponse`**

In `components/poster-editor-dialog.tsx`, find the `seasons` field in the `PosterInfoResponse` type (the only `seasons:` line in that type block):

```ts
  seasons: { seasonNumber: number; name: string | null; hasPoster: boolean }[]
```

Change to:

```ts
  seasons: { seasonNumber: number; name: string | null; hasPoster: boolean; tmdbVerified: boolean }[]
```

---

- [ ] **Step 5: Add `folderType` to `PosterEditorDialogProps`**

Find `PosterEditorDialogProps` (the `type PosterEditorDialogProps = {` block). It currently ends with `dirTitle: string`. Add the new optional prop:

```ts
type PosterEditorDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  folderId: string
  dirTitle: string
  folderType?: "movie" | "tv" | "collection"
}
```

---

- [ ] **Step 6: Add `folderType` to the component destructure**

Find the `export function PosterEditorDialog({` declaration (the only one in the file). It currently destructures `open, onOpenChange, folderId, dirTitle`. Add `folderType`:

```ts
export function PosterEditorDialog({
  open,
  onOpenChange,
  folderId,
  dirTitle,
  folderType,
}: PosterEditorDialogProps) {
```

---

- [ ] **Step 7: Update `hasSeasonsForEditor`**

Find the `hasSeasonsForEditor` line. Current text (exact):

```ts
  const hasSeasonsForEditor =
    info?.match?.mediaType === "tv" && (info?.seasons.length ?? 0) > 0
```

Replace with:

```ts
  const hasSeasonsForEditor =
    !!info && (info.match?.mediaType === "tv" || folderType === "tv")
```

---

- [ ] **Step 8: Add `seasonDisplayList` memo immediately after `isTv`**

Find `const isTv = info?.match?.mediaType === "tv"` (the only `isTv` declaration in the file). Insert the memo on the next line:

```ts
  const seasonDisplayList = React.useMemo(() => {
    if (!hasSeasonsForEditor || !info) return []

    const existing = info.seasons
    const items: Array<
      | { type: "season"; seasonNumber: number; name: string | null; hasPoster: boolean; tmdbVerified: boolean }
      | { type: "add"; seasonNumber: number }
    > = []

    let prev = 0
    for (const s of existing) {
      for (let gap = prev + 1; gap < s.seasonNumber; gap++) {
        items.push({ type: "add", seasonNumber: gap })
      }
      items.push({ type: "season", ...s })
      prev = s.seasonNumber
    }
    items.push({ type: "add", seasonNumber: prev + 1 })

    return items
  }, [hasSeasonsForEditor, info, folderType])
```

---

- [ ] **Step 9: Replace the dropdown render and fix SelectGroup**

**9a — Add `SelectGroup` to the import** (the `Select` import block at the top of the file):

```ts
// before:
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
// after:
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
```

**9b — Replace the full `<SelectContent>` block.** Find (the only `<SelectContent>` in this component):

```tsx
                <SelectContent>
                  <SelectItem value="show">Show poster</SelectItem>
                  {info!.seasons.map((s) => (
                    <SelectItem key={s.seasonNumber} value={String(s.seasonNumber)}>
                      <span className="flex items-center gap-1.5">
                        {s.hasPoster ? (
                          <CheckCircle2 className="size-3.5 text-green-500 shrink-0" />
                        ) : (
                          <XCircle className="size-3.5 text-destructive shrink-0" />
                        )}
                        {s.name ?? `Season ${s.seasonNumber}`}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
```

Replace with (all items wrapped in `SelectGroup` per shadcn composition rules):

```tsx
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="show">Show poster</SelectItem>
                    {seasonDisplayList.map((s) =>
                      s.type === "season" ? (
                        <SelectItem key={s.seasonNumber} value={String(s.seasonNumber)}>
                          <span className="flex items-center gap-1.5">
                            {s.hasPoster ? (
                              <CheckCircle2 className="size-3.5 text-green-500 shrink-0" />
                            ) : (
                              <XCircle className="size-3.5 text-destructive shrink-0" />
                            )}
                            {s.name ?? `Season ${s.seasonNumber}`}
                            {s.tmdbVerified && (
                              <Badge variant="secondary" className="ml-auto text-[10px]">TMDB</Badge>
                            )}
                          </span>
                        </SelectItem>
                      ) : (
                        <SelectItem key={s.seasonNumber} value={String(s.seasonNumber)}>
                          <span className="text-muted-foreground">
                            Add Season {s.seasonNumber} poster
                          </span>
                        </SelectItem>
                      )
                    )}
                  </SelectGroup>
                </SelectContent>
```

---

- [ ] **Step 10: Run tests — verify they pass**

```bash
npx vitest run components/__tests__/poster-editor-season-display.test.tsx
```

Expected: all 5 tests PASS

---

- [ ] **Step 11: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors

---

- [ ] **Step 12: Commit**

```bash
git add components/poster-editor-dialog.tsx \
        components/__tests__/poster-editor-season-display.test.tsx
git commit -m "feat: poster-editor-dialog — folderType prop, gap-filled season list, TMDB badge"
```

---

### Task 3: Pass `folderType` to `<PosterEditorDialog>` in `poster-grid.tsx`

**Skills:** none

**Files:**
- Modify: `components/poster-grid.tsx`

This is a one-line prop addition. `folderType` is already a prop of `PosterGrid` and is in scope at the call site. TypeScript strict mode enforces correctness — no behavioral test needed.

---

- [ ] **Step 1: Add the `folderType` prop**

In `components/poster-grid.tsx`, find the `<PosterEditorDialog>` JSX block (the only one in the file). Current state:

```tsx
        <PosterEditorDialog
          open={!!editPosterTitle}
          onOpenChange={(open) => { if (!open) setEditPosterTitle(null) }}
          folderId={folderId}
          dirTitle={editPosterTitle}

        />
```

Add `folderType={folderType}`:

```tsx
        <PosterEditorDialog
          open={!!editPosterTitle}
          onOpenChange={(open) => { if (!open) setEditPosterTitle(null) }}
          folderId={folderId}
          dirTitle={editPosterTitle}
          folderType={folderType}
        />
```

---

- [ ] **Step 2: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors

---

- [ ] **Step 3: Run the full test suite**

```bash
npm test
```

Expected: all tests PASS

---

- [ ] **Step 4: Commit**

```bash
git add components/poster-grid.tsx
git commit -m "feat: poster-grid — pass folderType to PosterEditorDialog"
```
