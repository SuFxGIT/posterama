# Collection Info Dialog — Members & Metadata Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix collection-type poster cards to show name/overview/members in the info dialog and full TMDB part images in the editor, by storing clean Plex titles + TMDB IDs instead of filesystem dir names.

**Architecture:** Schema migration adds two nullable columns to `collection_members`. `fetchPlexCollectionMembers` is fixed at the source to return `title`/`tmdbId`/`mediaType` from Plex. `getCollectionDetails` is extended to return `name`/`overview`/`parts[]`. The info route and collection-images route are updated to use these. The info dialog renders the new fields.

**Tech Stack:** Drizzle ORM + better-sqlite3, Next.js App Router route handlers, TanStack Query, React, lucide-react, shadcn ScrollArea

---

## File Map

| File | Action | Responsibility |
|------|--------|----------------|
| `lib/schema.ts` | Modify | Add `memberTmdbId`, `memberMediaType` to `collectionMembers` |
| `drizzle/migrations/0004_collection_members_tmdb.sql` | Create | SQLite ALTER TABLE migration |
| `lib/plex.ts` | Modify | Fix `fetchPlexCollectionMembers` return shape + `PlexMetadata.type` |
| `lib/plex-collection-sync.ts` | Modify | Update `replaceCollectionMembersInTx` param type + insert |
| `app/api/asset-folders/[id]/collections/match/route.ts` | Modify | Type-only: `members` variable type |
| `lib/media-refresh.ts` | Modify | Type-only: `members` variable type |
| `lib/__tests__/media-refresh.test.ts` | Modify | Update fixture + mock shapes |
| `lib/tmdb.ts` | Modify | Extend `getCollectionDetails` return type |
| `app/api/asset-folders/[id]/posters/[title]/info/route.ts` | Modify | Add collection name/overview/members to response |
| `components/poster-info-dialog.tsx` | Modify | New type fields, header fallback, suppress "No TMDB match", overview, members section |
| `app/api/tmdb/collection-images/route.ts` | Modify | Replace `posterMatches` join with TMDB parts / Plex fallback |

---

### Task 1: Schema + migration

**Skills:** `drizzle-orm`

Load skills:
- [ ] Read `.agents/skills/drizzle-orm/SKILL.md` in full before modifying schema or writing the migration.

**Files:**
- Modify: `lib/schema.ts`
- Create: `drizzle/migrations/0004_collection_members_tmdb.sql`

- [ ] **Step 1: Add columns to `collectionMembers` in `lib/schema.ts`**

The current `collectionMembers` table ends around line 115 of `lib/schema.ts`. Find the table definition that looks like:

```ts
export const collectionMembers = sqliteTable(
  "collection_members",
  {
    collectionId: text("collection_id")
      .notNull()
      .references(() => plexCollections.id, { onDelete: "cascade" }),
    memberTitle: text("member_title").notNull(),
  },
```

Add the two new nullable columns:

```ts
export const collectionMembers = sqliteTable(
  "collection_members",
  {
    collectionId: text("collection_id")
      .notNull()
      .references(() => plexCollections.id, { onDelete: "cascade" }),
    memberTitle:     text("member_title").notNull(),
    memberTmdbId:    integer("member_tmdb_id"),
    memberMediaType: text("member_media_type"),
  },
```

- [ ] **Step 2: Create migration file**

Create `drizzle/migrations/0004_collection_members_tmdb.sql`:

```sql
ALTER TABLE `collection_members` ADD COLUMN `member_tmdb_id` INTEGER;--> statement-breakpoint
ALTER TABLE `collection_members` ADD COLUMN `member_media_type` TEXT;
```

- [ ] **Step 3: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add lib/schema.ts drizzle/migrations/0004_collection_members_tmdb.sql
git commit -m "feat: add memberTmdbId and memberMediaType columns to collection_members"
```

---

### Task 2: Fix `fetchPlexCollectionMembers` + update `replaceCollectionMembersInTx`

**Skills:** none

**Files:**
- Modify: `lib/plex.ts`
- Modify: `lib/plex-collection-sync.ts`
- Modify: `app/api/asset-folders/[id]/collections/match/route.ts`
- Modify: `lib/media-refresh.ts`

These four changes must land in one commit — the return type of `fetchPlexCollectionMembers` and the parameter type of `replaceCollectionMembersInTx` must stay in sync.

- [ ] **Step 1: Update `PlexMetadata` type and fix `fetchPlexCollectionMembers` in `lib/plex.ts`**

Add `type?: string` to `PlexMetadata`:

```ts
type PlexMetadata = {
  ratingKey?: string
  title?: string
  summary?: string
  addedAt?: number
  grandparentRatingKey?: string
  Guid?: PlexGuid[]
  type?: string
  Media?: Array<{ Part?: Array<{ file?: string }> }>
}
```

Replace the entire `fetchPlexCollectionMembers` function (currently around line 259):

```ts
/**
 * Fetches the member items of a Plex collection, paginated.
 * Returns title, TMDB ID, and media type for each member.
 * Requires includeGuids=1 so Plex returns Guid[] per item.
 */
export async function fetchPlexCollectionMembers(
  baseUrl: string,
  token: string,
  ratingKey: string
): Promise<Array<{ title: string; tmdbId: number | null; mediaType: "movie" | "tv" | null }>> {
  const results: Array<{ title: string; tmdbId: number | null; mediaType: "movie" | "tv" | null }> = []
  let offset = 0

  while (true) {
    const url = new URL(`${baseUrl}/library/metadata/${ratingKey}/children`)
    url.searchParams.set("includeGuids", "1")
    url.searchParams.set("X-Plex-Container-Start", String(offset))
    url.searchParams.set("X-Plex-Container-Size", String(PAGE_SIZE))

    const t0col = Date.now()
    const res = await fetch(url.toString(), {
      headers: { "X-Plex-Token": token, Accept: "application/json" },
      signal: AbortSignal.timeout(30000),
    })

    if (!res.ok) {
      logger.warn({ msg: "plex_collection_members_error", ratingKey, status: res.status, ms: Date.now() - t0col })
      throw new Error(`Plex returned HTTP ${res.status} for collection ${ratingKey} children`)
    }
    logger.debug({ msg: "plex_collection_members_page", ratingKey, offset, ms: Date.now() - t0col })

    const data = (await res.json()) as PlexAllResponse
    const metadata = data.MediaContainer.Metadata ?? []

    for (const item of metadata) {
      const title = item.title ?? ""
      const tmdbId = parseTmdbGuid(item.Guid?.map((g) => g.id) ?? [])
      const mediaType: "movie" | "tv" | null =
        item.type === "movie" ? "movie" : item.type === "show" ? "tv" : null
      results.push({ title, tmdbId, mediaType })
    }

    if (metadata.length < PAGE_SIZE) break
    offset += metadata.length
  }

  return results
}
```

Do **NOT** remove the `basename`/`dirname` import or the `dirNameFromFile` helper — they are still used by other functions in the file (`fetchPagedItems`, `fetchPlexMovieItems`, `fetchPlexTvItems`). Only the `fetchPlexCollectionMembers` function changes.

- [ ] **Step 2: Update `replaceCollectionMembersInTx` in `lib/plex-collection-sync.ts`**

Replace the current function (around line 19):

```ts
/** Replaces all collectionMembers rows for a collection inside an existing transaction. */
export function replaceCollectionMembersInTx(
  tx: Pick<typeof db, "delete" | "insert">,
  collectionId: string,
  members: Array<{ title: string; tmdbId: number | null; mediaType: "movie" | "tv" | null }>
): void {
  tx.delete(collectionMembers).where(eq(collectionMembers.collectionId, collectionId)).run()
  for (const { title, tmdbId, mediaType } of members) {
    tx.insert(collectionMembers)
      .values({ collectionId, memberTitle: title, memberTmdbId: tmdbId, memberMediaType: mediaType })
      .run()
  }
}
```

- [ ] **Step 3: Update `members` variable in `app/api/asset-folders/[id]/collections/match/route.ts`**

Find the line (around line 33):
```ts
let members: { dirName: string }[] = []
```

Change it to:
```ts
let members: { title: string; tmdbId: number | null; mediaType: "movie" | "tv" | null }[] = []
```

- [ ] **Step 4: Update `members` variable in `lib/media-refresh.ts`**

`lib/media-refresh.ts` uses `fetchPlexCollectionMembers` and the return type is inferred — no explicit type annotation exists on the `members` variable. TypeScript will automatically pick up the new return type. No code change is needed here; the typecheck in Step 5 will confirm.

- [ ] **Step 5: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add lib/plex.ts lib/plex-collection-sync.ts \
        app/api/asset-folders/\\[id\\]/collections/match/route.ts \
        lib/media-refresh.ts
git commit -m "feat: fetchPlexCollectionMembers returns title/tmdbId/mediaType instead of dirName"
```

---

### Task 3: Update test fixture for new member shape

**Skills:** none

**Files:**
- Modify: `lib/__tests__/media-refresh.test.ts`

- [ ] **Step 1: Update members fixture and related mock calls**

In `lib/__tests__/media-refresh.test.ts`, find the collection branch test (around line 292):

```ts
it("fetches members, calls replaceCollectionMembersInTx, fetches TMDB poster, returns early", async () => {
  const members = [{ dirName: "Film A (2000)" }, { dirName: "Film B (2001)" }]
```

Change to:

```ts
it("fetches members, calls replaceCollectionMembersInTx, fetches TMDB poster, returns early", async () => {
  const members = [
    { title: "Film A", tmdbId: 100, mediaType: "movie" as const },
    { title: "Film B", tmdbId: 101, mediaType: "movie" as const },
  ]
```

Also find the test around line 330:
```ts
it("skips TMDB fetch when tmdbId is absent", async () => {
  const members = [{ dirName: "Film A (2000)" }]
```

Change to:
```ts
it("skips TMDB fetch when tmdbId is absent", async () => {
  const members = [{ title: "Film A", tmdbId: 100, mediaType: "movie" as const }]
```

- [ ] **Step 2: Run tests**

```bash
npx vitest run lib/__tests__/media-refresh.test.ts
```

Expected: all collection branch tests pass.

- [ ] **Step 3: Commit**

```bash
git add lib/__tests__/media-refresh.test.ts
git commit -m "test: update media-refresh collection member fixture to new shape"
```

---

### Task 4: Extend `getCollectionDetails` in `lib/tmdb.ts`

**Skills:** none

**Files:**
- Modify: `lib/tmdb.ts`
- Modify: `lib/__tests__/media-refresh.test.ts`

- [ ] **Step 1: Extend `getCollectionDetails` return type and extraction**

Find `getCollectionDetails` in `lib/tmdb.ts` (around line 219):

```ts
export async function getCollectionDetails(
  tmdbId: number,
  apiKey: string,
  bypassCache = false
): Promise<{ tmdbPosterPath: string | null }> {
  const data = await tmdbFetch(`/3/collection/${tmdbId}`, {}, apiKey, TTL_LONG, bypassCache)
  const d = data as Record<string, unknown>
  return { tmdbPosterPath: (d.poster_path as string | null) ?? null }
}
```

Replace with:

```ts
export async function getCollectionDetails(
  tmdbId: number,
  apiKey: string,
  bypassCache = false
): Promise<{
  tmdbPosterPath: string | null
  name: string | null
  overview: string | null
  parts: { id: number; title: string; year: number | null }[]
}> {
  const data = await tmdbFetch(`/3/collection/${tmdbId}`, {}, apiKey, TTL_LONG, bypassCache)
  const d = data as Record<string, unknown>
  const rawParts = (d.parts as Record<string, unknown>[] | undefined) ?? []
  const parts = rawParts.map((p) => {
    const releaseDate = p.release_date as string | undefined
    const year = releaseDate && releaseDate.length >= 4
      ? parseInt(releaseDate.slice(0, 4), 10) || null
      : null
    return {
      id: p.id as number,
      title: (p.title as string) ?? "",
      year,
    }
  })
  return {
    tmdbPosterPath: (d.poster_path as string | null) ?? null,
    name: (d.name as string | null) ?? null,
    overview: (d.overview as string | null) ?? null,
    parts,
  }
}
```

- [ ] **Step 2: Update `getCollectionDetails` mocks in `lib/__tests__/media-refresh.test.ts`**

Every call to `vi.mocked(getCollectionDetails).mockResolvedValue(...)` in the test file must now include the full return shape. Search for all occurrences (there are ~5). Replace each one, for example:

```ts
vi.mocked(getCollectionDetails).mockResolvedValue({ tmdbPosterPath: "/new.jpg" })
```
→
```ts
vi.mocked(getCollectionDetails).mockResolvedValue({
  tmdbPosterPath: "/new.jpg",
  name: "Test Collection",
  overview: "An overview.",
  parts: [],
})
```

And:
```ts
vi.mocked(getCollectionDetails).mockResolvedValue({ tmdbPosterPath: null })
```
→
```ts
vi.mocked(getCollectionDetails).mockResolvedValue({
  tmdbPosterPath: null,
  name: null,
  overview: null,
  parts: [],
})
```

- [ ] **Step 3: Run typecheck + tests**

```bash
npm run typecheck && npx vitest run lib/__tests__/media-refresh.test.ts
```

Expected: no errors, all tests pass.

- [ ] **Step 4: Commit**

```bash
git add lib/tmdb.ts lib/__tests__/media-refresh.test.ts
git commit -m "feat: getCollectionDetails returns name, overview, parts[]"
```

---

### Task 5: Extend the info route

**Skills:** `next-best-practices`

Load skills:
- [ ] Read `.agents/skills/next-best-practices/SKILL.md` in full before modifying the route handler.

**Files:**
- Modify: `app/api/asset-folders/[id]/posters/[title]/info/route.ts`

- [ ] **Step 1: Add imports**

In the imports at the top of `app/api/asset-folders/[id]/posters/[title]/info/route.ts`:

Change:
```ts
import { db, getAssetFolderById } from "@/lib/db"
```
to:
```ts
import { db, getAssetFolderById, getSettings } from "@/lib/db"
```

Change:
```ts
import { mediaItems, plexCollections, posterMatches, seasonPosterStates } from "@/lib/schema"
```
to:
```ts
import { collectionMembers, mediaItems, plexCollections, posterMatches, seasonPosterStates } from "@/lib/schema"
```

Add after the existing imports:
```ts
import { getCollectionDetails } from "@/lib/tmdb"
```

- [ ] **Step 2: Add collection enrichment logic before building the response**

Find the section that builds the `response` object (around line 70). Just before `const response = {`, insert:

```ts
// Enrich collection with name, overview, and members
let collectionName: string | null = null
let collectionOverview: string | null = null
let processedMembers: { title: string; year: number | null; inPlex: boolean }[] = []

if (collectionRow) {
  const memberRows = db
    .select()
    .from(collectionMembers)
    .where(eq(collectionMembers.collectionId, collectionRow.id))
    .all()

  const settings = getSettings()
  const apiKey = settings?.tmdbApiKey ?? ""

  let tmdbDetails: Awaited<ReturnType<typeof getCollectionDetails>> | null = null
  if (collectionRow.tmdbId != null && apiKey) {
    try {
      tmdbDetails = await getCollectionDetails(collectionRow.tmdbId, apiKey)
    } catch (err) {
      logger.warn({ msg: "collection_info_details_failed", collectionId: collectionRow.id, err: err instanceof Error ? err.message : String(err) })
    }
  }

  collectionName = tmdbDetails?.name ?? collectionRow.title
  collectionOverview = tmdbDetails?.overview ?? collectionRow.summary ?? null

  if (tmdbDetails) {
    // With TMDB: emit all TMDB parts with inPlex flag, sorted by year asc
    const plexIds = new Set(memberRows.map((m) => m.memberTmdbId).filter((id): id is number => id !== null))
    processedMembers = tmdbDetails.parts
      .map((p) => ({ title: p.title, year: p.year, inPlex: plexIds.has(p.id) }))
      .sort((a, b) => {
        if (a.year === null && b.year === null) return 0
        if (a.year === null) return 1
        if (b.year === null) return -1
        return a.year - b.year
      })
  } else {
    // Plex-only: all members present, sorted alphabetically
    processedMembers = memberRows
      .map((m) => ({ title: m.memberTitle, year: null, inPlex: true }))
      .sort((a, b) => a.title.localeCompare(b.title))
  }
}
```

- [ ] **Step 3: Update the `collection` field in the response object**

Find the `collection` property in the `response` object (currently around line 112):

```ts
collection: collectionRow
  ? { id: collectionRow.id, tmdbId: collectionRow.tmdbId ?? null }
  : null,
```

Replace with:

```ts
collection: collectionRow
  ? {
      id: collectionRow.id,
      tmdbId: collectionRow.tmdbId ?? null,
      name: collectionName,
      overview: collectionOverview,
      members: processedMembers,
    }
  : null,
```

- [ ] **Step 4: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add app/api/asset-folders/\\[id\\]/posters/\\[title\\]/info/route.ts
git commit -m "feat: info route returns collection name, overview, and members list"
```

---

### Task 6: Update `poster-info-dialog.tsx`

**Skills:** `shadcn`

Load skills:
- [ ] Read `.agents/skills/shadcn/SKILL.md` in full before making any UI changes.

**Files:**
- Modify: `components/poster-info-dialog.tsx`

- [ ] **Step 1: Add `collection` field to `PosterInfoResponse` type**

The `PosterInfoResponse` type currently has no `collection` field. Add it at the end of the type, just before the closing `}`:

```ts
  syncedAt: number | null
  collection: {
    id: string
    tmdbId: number | null
    name: string | null
    overview: string | null
    members: { title: string; year: number | null; inPlex: boolean }[]
  } | null
}
```

Note: replace only the closing `syncedAt: number | null` + `}` lines — add `collection` after `syncedAt`.

- [ ] **Step 2: Add `ScrollArea` to imports**

Find the import block near the top. Add `ScrollArea` from the scroll-area component:

```ts
import { ScrollArea } from "@/components/ui/scroll-area"
```

- [ ] **Step 3: Fix header title fallback**

Find (around line 199):
```tsx
{data?.media?.title ?? data?.dirTitle ?? dirTitle}
```

Replace with:
```tsx
{data?.media?.title ?? data?.collection?.name ?? data?.dirTitle ?? dirTitle}
```

- [ ] **Step 4: Fix "No TMDB match" suppression**

Find (around line 243):
```tsx
{!data.match && (
  <p className="text-sm text-muted-foreground mb-3">No TMDB match</p>
)}
```

Replace with:
```tsx
{!data.match && !data.collection && (
  <p className="text-sm text-muted-foreground mb-3">No TMDB match</p>
)}
```

- [ ] **Step 5: Add collection overview**

Find the overview rendering for `data.media` (around line 247):
```tsx
{data.media.overview && (
  <p className="text-xs leading-relaxed mb-2">{data.media.overview}</p>
)}
```

Just before the season carousel block (the `{hasSeasons && (` block), add:

```tsx
{!data.media && data.collection?.overview && (
  <p className="text-xs leading-relaxed mb-2">{data.collection.overview}</p>
)}
```

- [ ] **Step 6: Add members section**

After the closing `</>` of the `{hasSeasons && (...)}` season carousel block, add:

```tsx
{(data?.collection?.members.length ?? 0) > 0 && (
  <>
    <Separator className="my-4" />
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-medium">Collection Members</p>
        <span className="text-xs text-muted-foreground">
          {data!.collection!.tmdbId != null
            ? `${data!.collection!.members.filter((m) => m.inPlex).length} / ${data!.collection!.members.length} in Plex`
            : `${data!.collection!.members.length} in Plex`}
        </span>
      </div>
      <ScrollArea className="max-h-64">
        <ul className="flex flex-col gap-1">
          {data!.collection!.members.map((m, i) => (
            <li key={i} className="flex items-center gap-2 text-xs">
              {m.inPlex
                ? <CheckCircle2 className="size-3.5 text-green-500 shrink-0" />
                : <XCircle className="size-3.5 text-destructive shrink-0" />}
              <span className={m.inPlex ? "" : "text-muted-foreground"}>
                {m.title}{m.year ? ` (${m.year})` : ""}
              </span>
            </li>
          ))}
        </ul>
      </ScrollArea>
    </div>
  </>
)}
```

`CheckCircle2` and `XCircle` are already imported. Verify `ScrollArea` is imported (Step 2 above).

- [ ] **Step 7: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add components/poster-info-dialog.tsx
git commit -m "feat: info dialog shows collection name, overview, and members list"
```

---

### Task 7: Fix `collection-images` route

**Skills:** `next-best-practices`

Load skills:
- [ ] Read `.agents/skills/next-best-practices/SKILL.md` in full before modifying the route handler.

**Files:**
- Modify: `app/api/tmdb/collection-images/route.ts`

- [ ] **Step 1: Update imports**

At the top of `app/api/tmdb/collection-images/route.ts`:

Change:
```ts
import { and, eq, inArray } from "drizzle-orm"
```
to:
```ts
import { eq } from "drizzle-orm"
```

Change:
```ts
import { collectionMembers, plexCollections, posterMatches } from "@/lib/schema"
```
to:
```ts
import { collectionMembers, plexCollections } from "@/lib/schema"
```

Add `getCollectionDetails` to the tmdb import. Find:
```ts
import { mapImage, sortByVoteDesc, type TmdbImagesResponse } from "@/lib/tmdb-images"
```
Add after it:
```ts
import { getCollectionDetails } from "@/lib/tmdb"
```

- [ ] **Step 2: Replace destructure + steps 2–3 with the two-path approach**

Find the destructure of `collectionRow`:
```ts
const { folderId, tmdbId } = collectionRow
```
Replace with:
```ts
const tmdbId = collectionRow.tmdbId
```

Remove the `MemberMatch` type alias (`type MemberMatch = { tmdbId: number; mediaType: string; memberTitle: string }`) — it is no longer needed.

Then find the current step 2 (memberRows query) and step 3 (posterMatches join). Delete both blocks — everything from `// 2. Look up all members` through the end of the `memberMatches` building loop. Replace with:

```ts
// 2. Determine which member items to fetch images for
type MemberItem = { tmdbId: number; mediaType: string }
let itemsToFetch: MemberItem[] = []

// NOTE: MemberItem is declared here (before the if/else) so it is in scope
// for the fetchMember function defined later in the same function body.

if (tmdbId != null) {
  // TMDB matched — use full TMDB parts list (always movies)
  // Covers both Plex+TMDB and TMDB-only scenarios
  try {
    const details = await getCollectionDetails(tmdbId, apiKey)
    itemsToFetch = details.parts.map((p) => ({ tmdbId: p.id, mediaType: "movie" }))
  } catch (err) {
    logger.warn({ msg: "collection_images_parts_fetch_failed", collectionId, err: err instanceof Error ? err.message : String(err) })
    // itemsToFetch remains [] — collection-level images still fetched below
  }
} else {
  // Plex-only — fall back to stored memberTmdbId / memberMediaType
  const memberRows = db
    .select()
    .from(collectionMembers)
    .where(eq(collectionMembers.collectionId, collectionId))
    .all()
  itemsToFetch = memberRows
    .filter((r): r is typeof r & { memberTmdbId: number; memberMediaType: string } =>
      r.memberTmdbId !== null && r.memberMediaType !== null
    )
    .map((r) => ({ tmdbId: r.memberTmdbId, mediaType: r.memberMediaType }))
}
```

- [ ] **Step 3: Update `fetchMember` and `Promise.all`**

Find the existing `fetchMember` function and replace it:

```ts
async function fetchMember({ tmdbId, mediaType }: MemberItem): Promise<TmdbImagesResponse | null> {
  try {
    const url = `https://api.themoviedb.org/3/${mediaType}/${tmdbId}/images?api_key=${apiKey}${langParam}`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`status ${res.status}`)
    const data = (await res.json()) as {
      posters?: Record<string, unknown>[]
      backdrops?: Record<string, unknown>[]
      logos?: Record<string, unknown>[]
    }
    return {
      posters: (data.posters ?? []).map((r) => mapImage(r, null)),
      backdrops: (data.backdrops ?? []).map((r) => mapImage(r, null)),
      logos: (data.logos ?? []).map((r) => mapImage(r, null)),
    }
  } catch (err) {
    logger.warn({ msg: "collection_images_member_fetch_failed", tmdbId, mediaType, err: err instanceof Error ? err.message : String(err) })
    return null
  }
}
```

Find the existing `Promise.all` call that fans out member fetches. Replace it with:

```ts
const [collectionResult, ...memberResults] = await Promise.all([
  fetchCollection(),
  ...itemsToFetch.map(fetchMember),
])
```

- [ ] **Step 4: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 5: Run all tests**

```bash
npx vitest run
```

Expected: all tests pass.

- [ ] **Step 6: Commit**

```bash
git add app/api/tmdb/collection-images/route.ts
git commit -m "feat: collection-images uses TMDB parts as primary source, Plex memberTmdbId as fallback"
```

---

## Post-implementation verification

- [ ] Start the dev server: `npm run dev`
- [ ] Open a collection-type poster card's info dialog for a **Plex+TMDB matched** collection — verify name/overview show, members list appears with ✓/✗, count reads "N / M in Plex"
- [ ] Open the editor for the same card, go to the Images tab — verify member part images appear alongside collection-level images
- [ ] Open a **Plex-only** collection — verify Plex title/summary shown, all members ✓, count reads "N in Plex"
- [ ] Open a **TMDB-only** collection (`plexRatingKey: null`) — verify TMDB name/overview shown, all members ✗, count reads "0 / N in Plex"; editor shows collection + part images
- [ ] Verify "No TMDB match" does NOT appear for any collection card
- [ ] Run typecheck + full test suite one final time: `npm run typecheck && npx vitest run`
