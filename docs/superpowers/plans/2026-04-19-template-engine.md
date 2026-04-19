# Template Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the file-based template engine — YAML-driven ImageMagick pipelines with jexl expressions, selectable per-generation in the Poster Editor dialog combobox.

**Architecture:** Template YAML files are loaded and validated by the existing `lib/template-loader.ts`. A new `lib/template-context.ts` builds a flat jexl context from DB metadata. A new `lib/template-engine.ts` evaluates variables, conditions, and `{{expr}}` interpolations to produce a flat `string[]` of IM args. `lib/poster-composite.ts` delegates to the engine when `templateId` is set. The preview route fetches DB state and passes it to composite. The editor dialog adds a `Popover`+`Command` combobox above the Generate Preview button.

**Tech Stack:** jexl (expression evaluator, ships own types), number-to-words + @types/number-to-words, drizzle-orm, zod, Next.js App Router, shadcn/ui (Popover + Command components)

---

## Spec

`docs/superpowers/specs/2026-04-18-template-engine-design.md` — read this before starting. All section references below (§N) refer to it.

---

## Task 1: Install packages

**Files:**
- Modify: `package.json` (via npm install)

- [ ] **Step 1: Install jexl and number-to-words**

```bash
npm install jexl number-to-words
npm install --save-dev @types/number-to-words
```

- [ ] **Step 2: Verify typecheck passes**

```bash
npm run typecheck
```

Expected: no errors. (`jexl` ships its own types; `@types/number-to-words` covers `number-to-words`.)

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: install jexl and number-to-words"
```

---

## Task 2: Add `variableSchema` to `lib/template-loader.ts`

**Files:**
- Modify: `lib/template-loader.ts` — replace `z.record(z.string(), z.unknown())` placeholder
- Modify: `lib/__tests__/template-loader.test.ts` — add `variableSchema` test cases

**Skills:** none (pure schema wiring)

- [ ] **Step 1: Load skill**

_No skill required for this task._

- [ ] **Step 2: Write failing tests for variableSchema**

Append these test cases to `lib/__tests__/template-loader.test.ts` (after the existing `loadTemplate` describe block):

```ts
// ---------------------------------------------------------------------------
// variableSchema / Template.variables
// ---------------------------------------------------------------------------
describe("Template variables schema", () => {
  it("accepts a map variable with required fields", async () => {
    vi.mocked(readFile).mockResolvedValueOnce("---")
    vi.mocked(loadYaml).mockReturnValueOnce({
      name: "T",
      variables: {
        color: {
          type: "map",
          source: "status",
          mappings: { "Ended": "#FF0000" },
          default: "#FFFF00",
        },
      },
      steps: [{ name: "s", args: ["-noop"] }],
    })
    const t = await loadTemplate("local/my-template")
    const v = t.variables!["color"]
    expect(v.type).toBe("map")
    if (v.type === "map") {
      expect(v.source).toBe("status")
      expect(v.mappings["Ended"]).toBe("#FF0000")
      expect(v.default).toBe("#FFFF00")
    }
  })

  it("accepts a map variable with optional prefix", async () => {
    vi.mocked(readFile).mockResolvedValueOnce("---")
    vi.mocked(loadYaml).mockReturnValueOnce({
      name: "T",
      variables: {
        overlayPath: {
          type: "map",
          source: "status",
          mappings: { "Ended": "border-red.png" },
          default: "border-yellow.png",
          prefix: "{{templateResources}}/overlays/",
        },
      },
      steps: [{ name: "s", args: ["-noop"] }],
    })
    const t = await loadTemplate("local/my-template")
    const v = t.variables!["overlayPath"]
    if (v.type === "map") expect(v.prefix).toBe("{{templateResources}}/overlays/")
  })

  it("accepts an expr variable", async () => {
    vi.mocked(readFile).mockResolvedValueOnce("---")
    vi.mocked(loadYaml).mockReturnValueOnce({
      name: "T",
      variables: {
        label: { type: "expr", value: "'★ ' + voteAverage" },
      },
      steps: [{ name: "s", args: ["-noop"] }],
    })
    const t = await loadTemplate("local/my-template")
    const v = t.variables!["label"]
    expect(v.type).toBe("expr")
    if (v.type === "expr") expect(v.value).toBe("'★ ' + voteAverage")
  })

  it("rejects unknown variable type", async () => {
    vi.mocked(readFile).mockResolvedValueOnce("---")
    vi.mocked(loadYaml).mockReturnValueOnce({
      name: "T",
      variables: { x: { type: "unknown-type", value: "foo" } },
      steps: [{ name: "s", args: ["-noop"] }],
    })
    await expect(loadTemplate("local/my-template")).rejects.toThrow()
  })

  it("rejects map variable missing default", async () => {
    vi.mocked(readFile).mockResolvedValueOnce("---")
    vi.mocked(loadYaml).mockReturnValueOnce({
      name: "T",
      variables: {
        color: { type: "map", source: "status", mappings: { "Ended": "#F00" } }, // missing default
      },
      steps: [{ name: "s", args: ["-noop"] }],
    })
    await expect(loadTemplate("local/my-template")).rejects.toThrow()
  })
})
```

- [ ] **Step 3: Run tests to verify they fail**

```bash
npm test -- --run lib/__tests__/template-loader.test.ts
```

Expected: the new `variableSchema` tests fail (type is still `z.unknown()`).

- [ ] **Step 4: Add variableSchema to `lib/template-loader.ts`**

In `lib/template-loader.ts`, insert `variableSchema` before `stepSchema` and update `templateSchema.variables`:

```ts
// Add BEFORE const stepSchema = ...:
const variableSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("map"),
    source: z.string(),
    mappings: z.record(z.string()),
    default: z.string(),
    prefix: z.string().optional(),
  }),
  z.object({
    type: z.literal("expr"),
    value: z.string(),
  }),
])
```

Then update the `variables` field in `templateSchema`:

```ts
// Replace:
variables: z.record(z.string(), z.unknown()).optional(),
// With:
variables: z.record(z.string(), variableSchema).optional(),
```

- [ ] **Step 5: Run tests to verify they pass**

```bash
npm test -- --run lib/__tests__/template-loader.test.ts
```

Expected: all template-loader tests pass.

- [ ] **Step 6: Typecheck**

```bash
npm run typecheck
```

Expected: no errors. The `Template` type now has `variables?: Record<string, { type: "map"; ... } | { type: "expr"; ... }>` via zod inference.

- [ ] **Step 7: Commit**

```bash
git add lib/template-loader.ts lib/__tests__/template-loader.test.ts
git commit -m "feat(template-loader): add variableSchema discriminated union"
```

---

## Task 3: Create `lib/template-context.ts`

**Files:**
- Create: `lib/template-context.ts`
- Create: `lib/__tests__/template-context.test.ts`

**Skills:** none

- [ ] **Step 1: Write failing tests**

Create `lib/__tests__/template-context.test.ts`:

```ts
// @vitest-environment node
import { describe, it, expect } from "vitest"
import { buildTemplateContext } from "@/lib/template-context"
import type { MediaItem } from "@/lib/schema"
import type { PlexCollection } from "@/lib/schema"

const BASE_ITEM: MediaItem = {
  tmdbId: 42,
  mediaType: "tv",
  title: "The Bear",
  originalTitle: "The Bear",
  year: 2022,
  overview: "A show",
  tagline: null,
  genres: JSON.stringify([{ id: 1, name: "Drama" }, { id: 2, name: "Comedy" }]),
  runtime: 30,
  voteAverage: 8.7,
  imdbId: "tt123",
  certification: null,
  posterPath: "/poster.jpg",
  backdropPath: "/backdrop.jpg",
  status: "Returning Series",
  originalLanguage: "en",
  popularity: 99.0,
  numberOfSeasons: 3,
  numberOfEpisodes: 24,
  firstAirDate: "2022-06-23",
  lastAirDate: null,
  inProduction: 1,
  networks: JSON.stringify([{ id: 10, name: "FX", logo_path: "/fx.png" }]),
  seasons: JSON.stringify([
    { season_number: 1, episode_count: 8, air_date: "2022-06-23", name: "Season 1" },
    { season_number: 2, episode_count: 10, air_date: "2023-06-22", name: "Season 2" },
  ]),
  syncedAt: 0,
}

const TEMPLATE_DIR = "/config/templates/local/MyTemplate"

describe("buildTemplateContext — engine vars", () => {
  it("always includes engine vars", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: "/tmp/logo.png",
    })
    expect(ctx.logoPath).toBe("/tmp/logo.png")
    expect(ctx.posterWidth).toBe(1000)
    expect(ctx.posterHeight).toBe(1500)
    expect(ctx.templateResources).toBe("/config/templates/local/MyTemplate/resources")
    expect(ctx.hasLogo).toBe(true)
  })

  it("hasLogo is false when logoPath is null", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: null,
    })
    expect(ctx.hasLogo).toBe(false)
    expect(ctx.logoPath).toBeNull()
  })
})

describe("buildTemplateContext — no match", () => {
  it("returns null/false/[] for all metadata vars when no mediaItem and no collection", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: null,
    })
    expect(ctx.title).toBeNull()
    expect(ctx.isTv).toBe(false)
    expect(ctx.isMovie).toBe(false)
    expect(ctx.isCollection).toBe(false)
    expect(ctx.genreList).toEqual([])
    expect(ctx.genre1).toBeNull()
    expect(ctx.networkName).toBeNull()
    expect(ctx.seasonList).toEqual([])
    expect(ctx.voteAverageRounded).toBeNull()
    expect(ctx.isSeason).toBe(false)
    expect(ctx.collectionMemberCount).toBeNull()
  })
})

describe("buildTemplateContext — PlexCollection", () => {
  const COLLECTION: PlexCollection = {
    id: "col1",
    folderId: "f1",
    title: "Marvel Collection",
    plexRatingKey: "42",
    summary: null,
    tmdbId: null,
    tmdbPosterPath: null,
    matchedAt: 0,
  }

  it("sets isCollection=true and title from collection", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: COLLECTION,
      logoPath: null,
      collectionMemberCount: 10,
    })
    expect(ctx.isCollection).toBe(true)
    expect(ctx.title).toBe("Marvel Collection")
    expect(ctx.isTv).toBe(false)
    expect(ctx.isMovie).toBe(false)
    expect(ctx.collectionMemberCount).toBe(10)
  })
})

describe("buildTemplateContext — MediaItem (tv)", () => {
  it("parses genreList, genre1, genre2 from genres JSON", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.genreList).toEqual(["Drama", "Comedy"])
    expect(ctx.genre1).toBe("Drama")
    expect(ctx.genre2).toBe("Comedy")
  })

  it("parses networkName from networks JSON", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.networkName).toBe("FX")
  })

  it("parses seasonList from seasons JSON", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.seasonList).toEqual([
      { seasonNumber: 1, name: "Season 1", episodeCount: 8 },
      { seasonNumber: 2, name: "Season 2", episodeCount: 10 },
    ])
  })

  it("sets isTv=true, isMovie=false for tv mediaType", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.isTv).toBe(true)
    expect(ctx.isMovie).toBe(false)
  })

  it("converts inProduction integer to boolean", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.inProduction).toBe(true)
    expect(ctx.isInProduction).toBe(true)
    expect(ctx.isReturning).toBe(true)
    expect(ctx.isEnded).toBe(false)
  })

  it("computes voteAverageRounded to 1 decimal", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: { ...BASE_ITEM, voteAverage: 8.75 },
      collection: null,
      logoPath: null,
    })
    expect(ctx.voteAverageRounded).toBe(8.8)
  })

  it("sets seasonCount and episodeCount aliases", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.seasonCount).toBe(3)
    expect(ctx.episodeCount).toBe(24)
  })

  it("resolves seasonName and isSeason when seasonNumber provided", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
      seasonNumber: 2,
    })
    expect(ctx.isSeason).toBe(true)
    expect(ctx.seasonNumber).toBe(2)
    expect(ctx.seasonName).toBe("Season 2")
    expect(ctx.seasonEpisodeCount).toBe(10)
  })

  it("isSeason=false and seasonName=null when no seasonNumber", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.isSeason).toBe(false)
    expect(ctx.seasonNumber).toBeNull()
    expect(ctx.seasonName).toBeNull()
  })

  it("handles null genres and networks gracefully", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: { ...BASE_ITEM, genres: null, networks: null },
      collection: null,
      logoPath: null,
    })
    expect(ctx.genreList).toEqual([])
    expect(ctx.genre1).toBeNull()
    expect(ctx.networkName).toBeNull()
  })
})

describe("buildTemplateContext — MediaItem (movie)", () => {
  it("sets isMovie=true for movie mediaType", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: { ...BASE_ITEM, mediaType: "movie" },
      collection: null,
      logoPath: null,
    })
    expect(ctx.isMovie).toBe(true)
    expect(ctx.isTv).toBe(false)
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
npm test -- --run lib/__tests__/template-context.test.ts
```

Expected: FAIL — module `@/lib/template-context` not found.

- [ ] **Step 3: Create `lib/template-context.ts`**

```ts
// lib/template-context.ts
import { join } from "path"
import type { MediaItem, PlexCollection } from "@/lib/schema"

export type TemplateContext = Record<string, unknown>

type SeasonSummary = {
  seasonNumber: number
  name: string
  episodeCount: number
}

function safeJsonParse<T>(s: string | null | undefined): T | null {
  if (!s) return null
  try {
    return JSON.parse(s) as T
  } catch {
    return null
  }
}

export function buildTemplateContext(params: {
  templateDir: string
  mediaItem: MediaItem | null
  collection: PlexCollection | null
  logoPath: string | null
  seasonNumber?: number | null
  collectionMemberCount?: number | null
}): TemplateContext {
  const { templateDir, mediaItem, collection, logoPath, seasonNumber, collectionMemberCount } = params

  const engineVars = {
    logoPath,
    posterWidth: 1000,
    posterHeight: 1500,
    templateResources: join(templateDir, "resources"),
    hasLogo: logoPath !== null,
  }

  const nullMetadata = {
    title: null,
    tmdbId: null,
    mediaType: null,
    originalTitle: null,
    year: null,
    overview: null,
    tagline: null,
    genres: null,
    runtime: null,
    voteAverage: null,
    imdbId: null,
    certification: null,
    posterPath: null,
    backdropPath: null,
    status: null,
    originalLanguage: null,
    popularity: null,
    numberOfSeasons: null,
    numberOfEpisodes: null,
    firstAirDate: null,
    lastAirDate: null,
    inProduction: false,
    networks: null,
    seasons: null,
    syncedAt: null,
    isTv: false,
    isMovie: false,
    isCollection: false,
    isEnded: false,
    isReturning: false,
    isCanceled: false,
    isInProduction: false,
    genreList: [] as string[],
    genre1: null,
    genre2: null,
    networkName: null,
    seasonList: [] as SeasonSummary[],
    voteAverageRounded: null,
    seasonCount: null,
    episodeCount: null,
    seasonNumber: null,
    seasonName: null,
    seasonEpisodeCount: null,
    isSeason: false,
    collectionMemberCount: null,
  }

  if (collection) {
    return {
      ...engineVars,
      ...nullMetadata,
      title: collection.title,
      tmdbId: collection.tmdbId ?? null,
      isCollection: true,
      collectionMemberCount: collectionMemberCount ?? null,
    }
  }

  if (!mediaItem) {
    return { ...engineVars, ...nullMetadata }
  }

  // Build from MediaItem
  const genres = safeJsonParse<{ id: number; name: string }[]>(mediaItem.genres) ?? []
  const networks = safeJsonParse<{ id: number; name: string; logo_path: string | null }[]>(mediaItem.networks) ?? []
  const seasonsRaw =
    safeJsonParse<{ season_number: number; episode_count: number; air_date: string; name: string }[]>(
      mediaItem.seasons,
    ) ?? []

  const genreList = genres.map((g) => g.name)
  const networkName = networks[0]?.name ?? null
  const seasonList: SeasonSummary[] = seasonsRaw.map((s) => ({
    seasonNumber: s.season_number,
    name: s.name,
    episodeCount: s.episode_count,
  }))

  const isTv = mediaItem.mediaType === "tv"
  const isMovie = mediaItem.mediaType === "movie"
  const status = mediaItem.status
  const inProduction = mediaItem.inProduction === 1

  const resolvedSeasonNumber = seasonNumber ?? null
  let seasonName: string | null = null
  let seasonEpisodeCount: number | null = null
  if (resolvedSeasonNumber !== null) {
    const s = seasonList.find((x) => x.seasonNumber === resolvedSeasonNumber)
    seasonName = s?.name ?? null
    seasonEpisodeCount = s?.episodeCount ?? null
  }

  const voteAverageRounded =
    mediaItem.voteAverage != null ? Math.round(mediaItem.voteAverage * 10) / 10 : null

  return {
    ...engineVars,
    // All raw MediaItem fields
    tmdbId: mediaItem.tmdbId,
    mediaType: mediaItem.mediaType,
    title: mediaItem.title,
    originalTitle: mediaItem.originalTitle,
    year: mediaItem.year,
    overview: mediaItem.overview,
    tagline: mediaItem.tagline,
    genres: mediaItem.genres,
    runtime: mediaItem.runtime,
    voteAverage: mediaItem.voteAverage,
    imdbId: mediaItem.imdbId,
    certification: mediaItem.certification,
    posterPath: mediaItem.posterPath,
    backdropPath: mediaItem.backdropPath,
    status,
    originalLanguage: mediaItem.originalLanguage,
    popularity: mediaItem.popularity,
    numberOfSeasons: mediaItem.numberOfSeasons,
    numberOfEpisodes: mediaItem.numberOfEpisodes,
    firstAirDate: mediaItem.firstAirDate,
    lastAirDate: mediaItem.lastAirDate,
    inProduction,              // boolean override of the 0|1 integer
    networks: mediaItem.networks,
    seasons: mediaItem.seasons,
    syncedAt: mediaItem.syncedAt,
    // Derived
    isTv,
    isMovie,
    isCollection: false,
    isEnded: status === "Ended",
    isReturning: status === "Returning Series",
    isCanceled: status === "Canceled",
    isInProduction: inProduction,
    genreList,
    genre1: genreList[0] ?? null,
    genre2: genreList[1] ?? null,
    networkName,
    seasonList,
    voteAverageRounded,
    seasonCount: mediaItem.numberOfSeasons ?? null,
    episodeCount: mediaItem.numberOfEpisodes ?? null,
    seasonNumber: resolvedSeasonNumber,
    seasonName,
    seasonEpisodeCount,
    isSeason: resolvedSeasonNumber !== null,
    collectionMemberCount: null,
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npm test -- --run lib/__tests__/template-context.test.ts
```

Expected: all tests pass.

- [ ] **Step 5: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add lib/template-context.ts lib/__tests__/template-context.test.ts
git commit -m "feat: add lib/template-context.ts — builds jexl context from MediaItem/PlexCollection"
```

---

## Task 4: Create `lib/template-engine.ts`

**Files:**
- Create: `lib/template-engine.ts`
- Create: `lib/__tests__/template-engine.test.ts`

**Note:** `runTemplate` is `async` (returns `Promise<string[]>`) because jexl evaluation is async. The spec signature shows `string[]` — this is a correction.

**Skills:** none

- [ ] **Step 1: Write failing tests**

Create `lib/__tests__/template-engine.test.ts`:

```ts
// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn() },
}))

import { runTemplate } from "@/lib/template-engine"
import type { Template } from "@/lib/template-loader"
import type { TemplateContext } from "@/lib/template-context"

beforeEach(() => { vi.clearAllMocks() })

// Minimal valid Template fixture
function makeTemplate(overrides: Partial<Template> = {}): Template {
  return {
    id: "local/test",
    name: "Test",
    stepCount: 0,
    steps: [],
    ...overrides,
  }
}

const BASE_CTX: TemplateContext = {
  logoPath: "/tmp/logo.png",
  posterWidth: 1000,
  posterHeight: 1500,
  templateResources: "/config/templates/local/test/resources",
  hasLogo: true,
  title: "The Bear",
  status: "Returning Series",
  voteAverage: 8.7,
  voteAverageRounded: 8.7,
  isTv: true,
  isMovie: false,
  isCollection: false,
  seasonCount: 3,
  isSeason: false,
  seasonNumber: null,
  seasonName: null,
}

// ─── Base normalization ───────────────────────────────────────────────────────

describe("base normalization", () => {
  it("prepends resize/crop args when skipBaseNormalization is not set", async () => {
    const args = await runTemplate(makeTemplate(), BASE_CTX, "/tmp/poster.jpg")
    expect(args[0]).toBe("/tmp/poster.jpg")
    expect(args).toContain("-resize")
    expect(args).toContain("1000x1500^")
    expect(args).toContain("-extent")
    expect(args).toContain("+repage")
  })

  it("does NOT prepend resize args when skipBaseNormalization: true", async () => {
    const args = await runTemplate(
      makeTemplate({ skipBaseNormalization: true }),
      BASE_CTX,
      "/tmp/poster.jpg",
    )
    expect(args).not.toContain("/tmp/poster.jpg")
    expect(args).not.toContain("-resize")
  })

  it("returns only base args when no steps", async () => {
    const args = await runTemplate(makeTemplate(), BASE_CTX, "/tmp/poster.jpg")
    expect(args).toEqual([
      "/tmp/poster.jpg",
      "-resize", "1000x1500^",
      "-gravity", "center",
      "-extent", "1000x1500",
      "+repage",
    ])
  })
})

// ─── Steps ────────────────────────────────────────────────────────────────────

describe("steps — condition evaluation", () => {
  it("includes step when condition is truthy", async () => {
    const template = makeTemplate({
      steps: [{ name: "s", condition: "isTv", args: ["-stroke", "red"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("-stroke")
    expect(args).toContain("red")
  })

  it("skips step when condition is falsy", async () => {
    const template = makeTemplate({
      steps: [{ name: "s", condition: "isMovie", args: ["-stroke", "red"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).not.toContain("-stroke")
  })

  it("includes step with no condition", async () => {
    const template = makeTemplate({
      steps: [{ name: "s", args: ["-stroke", "blue"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("-stroke")
    expect(args).toContain("blue")
  })
})

describe("steps — stepOverrides", () => {
  it("force-enables a step with override true, regardless of condition", async () => {
    const template = makeTemplate({
      steps: [{ name: "movie-step", condition: "isMovie", args: ["-fill", "gold"] }],
      stepCount: 1,
    })
    // BASE_CTX has isMovie=false, so condition would be false — override forces it on
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg", { "movie-step": true })
    expect(args).toContain("-fill")
    expect(args).toContain("gold")
  })

  it("force-disables a step with override false, regardless of condition", async () => {
    const template = makeTemplate({
      steps: [{ name: "tv-step", condition: "isTv", args: ["-fill", "silver"] }],
      stepCount: 1,
    })
    // BASE_CTX has isTv=true, so condition would be true — override forces it off
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg", { "tv-step": false })
    expect(args).not.toContain("-fill")
  })
})

// ─── Interpolation ────────────────────────────────────────────────────────────

describe("{{expr}} interpolation", () => {
  it("replaces {{expr}} with evaluated value", async () => {
    const template = makeTemplate({
      steps: [{ name: "s", args: ["-annotate", "+0+0", "{{title}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("The Bear")
  })

  it("coerces null to empty string", async () => {
    const template = makeTemplate({
      steps: [{ name: "s", args: ["{{seasonName}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, { ...BASE_CTX, seasonName: null }, "/tmp/p.jpg")
    expect(args).toContain("")
  })

  it("skips step and continues when interpolation throws", async () => {
    const template = makeTemplate({
      steps: [
        { name: "bad", args: ["{{[invalid expr}}"] },
        { name: "good", args: ["-noop"] },
      ],
      stepCount: 2,
    })
    // "bad" step fails, "good" step still runs
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("-noop")
  })
})

// ─── Variables ────────────────────────────────────────────────────────────────

describe("variable resolution", () => {
  it("resolves map variable using source expression as key", async () => {
    const template = makeTemplate({
      variables: {
        borderColor: {
          type: "map",
          source: "status",
          mappings: { "Returning Series": "#00FF00", "Ended": "#FF0000" },
          default: "#FFFF00",
        },
      },
      steps: [{ name: "s", args: ["{{borderColor}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("#00FF00")
  })

  it("falls back to map default when key not in mappings", async () => {
    const template = makeTemplate({
      variables: {
        borderColor: {
          type: "map",
          source: "status",
          mappings: { "Ended": "#FF0000" },
          default: "#FFFF00",
        },
      },
      steps: [{ name: "s", args: ["{{borderColor}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("#FFFF00") // "Returning Series" not in mappings
  })

  it("falls back to default when source evaluates to null", async () => {
    const template = makeTemplate({
      variables: {
        borderColor: {
          type: "map",
          source: "status",
          mappings: { "Ended": "#FF0000" },
          default: "#FFFF00",
        },
      },
      steps: [{ name: "s", args: ["{{borderColor}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, { ...BASE_CTX, status: null }, "/tmp/p.jpg")
    expect(args).toContain("#FFFF00")
  })

  it("applies prefix to resolved map value", async () => {
    const template = makeTemplate({
      variables: {
        overlayPath: {
          type: "map",
          source: "status",
          mappings: { "Returning Series": "border-green.png" },
          default: "border-yellow.png",
          prefix: "/res/overlays/",
        },
      },
      steps: [{ name: "s", args: ["{{overlayPath}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("/res/overlays/border-green.png")
  })

  it("resolves expr variable and makes it available in steps", async () => {
    const template = makeTemplate({
      variables: {
        label: { type: "expr", value: "'★ ' + voteAverageRounded" },
      },
      steps: [{ name: "s", args: ["{{label}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("★ 8.7")
  })

  it("later variable can reference earlier variable", async () => {
    const template = makeTemplate({
      variables: {
        base: { type: "expr", value: "'hello'" },
        derived: { type: "expr", value: "base + ' world'" },
      },
      steps: [{ name: "s", args: ["{{derived}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("hello world")
  })

  it("resolves failing variable to null and continues", async () => {
    const template = makeTemplate({
      variables: {
        bad: { type: "expr", value: "thisDoesNotExist.property" },
      },
      steps: [{ name: "s", condition: "bad == null", args: ["-noop"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("-noop")
  })
})

// ─── Transforms ───────────────────────────────────────────────────────────────

describe("jexl transforms", () => {
  async function evalTransform(expr: string, ctx = BASE_CTX): Promise<string[]> {
    const template = makeTemplate({
      steps: [{ name: "s", args: [`{{${expr}}}`] }],
      stepCount: 1,
    })
    return runTemplate(template, ctx, "/tmp/p.jpg")
  }

  it("upper", async () => {
    const args = await evalTransform("title|upper")
    expect(args).toContain("THE BEAR")
  })

  it("lower", async () => {
    const args = await evalTransform("title|lower")
    expect(args).toContain("the bear")
  })

  it("trim", async () => {
    const args = await evalTransform("title|trim", { ...BASE_CTX, title: "  hello  " })
    expect(args).toContain("hello")
  })

  it("truncate(N)", async () => {
    const args = await evalTransform("title|truncate(3)")
    expect(args).toContain("The…")
  })

  it("truncate does not truncate if under limit", async () => {
    const args = await evalTransform("title|truncate(100)")
    expect(args).toContain("The Bear")
  })

  it("round", async () => {
    const args = await evalTransform("voteAverage|round", { ...BASE_CTX, voteAverage: 8.7 })
    expect(args).toContain("9")
  })

  it("floor", async () => {
    const args = await evalTransform("voteAverage|floor", { ...BASE_CTX, voteAverage: 8.9 })
    expect(args).toContain("8")
  })

  it("ceil", async () => {
    const args = await evalTransform("voteAverage|ceil", { ...BASE_CTX, voteAverage: 8.1 })
    expect(args).toContain("9")
  })

  it("abs", async () => {
    const args = await evalTransform("voteAverage|abs", { ...BASE_CTX, voteAverage: -5 })
    expect(args).toContain("5")
  })

  it("default(x) returns value when not null/empty", async () => {
    const args = await evalTransform("title|default('Unknown')")
    expect(args).toContain("The Bear")
  })

  it("default(x) returns fallback when null", async () => {
    const args = await evalTransform("title|default('Unknown')", { ...BASE_CTX, title: null })
    expect(args).toContain("Unknown")
  })

  it("year extracts 4-char year from date string", async () => {
    const args = await evalTransform("firstAirDate|year", { ...BASE_CTX, firstAirDate: "2022-06-23" })
    expect(args).toContain("2022")
  })

  it("year returns empty string on null", async () => {
    const args = await evalTransform("firstAirDate|year", { ...BASE_CTX, firstAirDate: null })
    expect(args).toContain("")
  })

  it("join(sep) joins array with separator", async () => {
    const args = await evalTransform("genreList|join(' / ')", { ...BASE_CTX, genreList: ["Action", "Drama"] })
    expect(args).toContain("Action / Drama")
  })

  it("join returns empty string on empty array", async () => {
    const args = await evalTransform("genreList|join(' / ')", { ...BASE_CTX, genreList: [] })
    expect(args).toContain("")
  })

  it("words converts integer to English words", async () => {
    const args = await evalTransform("seasonCount|words", { ...BASE_CTX, seasonCount: 2 })
    expect(args).toContain("two")
  })

  it("words returns null on null input", async () => {
    const args = await evalTransform("seasonCount|words", { ...BASE_CTX, seasonCount: null })
    expect(args).toContain("")
  })

  it("ordinal converts integer to ordinal", async () => {
    const args = await evalTransform("seasonCount|ordinal", { ...BASE_CTX, seasonCount: 2 })
    expect(args).toContain("2nd")
  })

  it("wordsOrdinal converts integer to ordinal words", async () => {
    const args = await evalTransform("seasonCount|wordsOrdinal", { ...BASE_CTX, seasonCount: 1 })
    expect(args).toContain("first")
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
npm test -- --run lib/__tests__/template-engine.test.ts
```

Expected: FAIL — module `@/lib/template-engine` not found.

- [ ] **Step 3: Create `lib/template-engine.ts`**

```ts
// lib/template-engine.ts — server-only
import { Jexl } from "jexl"
import * as nw from "number-to-words"
import { logger } from "@/lib/logger"
import type { Template } from "@/lib/template-loader"
import type { TemplateContext } from "@/lib/template-context"

// Create a dedicated jexl instance with all transforms registered
const jexlEngine = new Jexl()

jexlEngine.addTransform("upper", (v: unknown) =>
  typeof v === "string" ? v.toUpperCase() : v,
)
jexlEngine.addTransform("lower", (v: unknown) =>
  typeof v === "string" ? v.toLowerCase() : v,
)
jexlEngine.addTransform("trim", (v: unknown) =>
  typeof v === "string" ? v.trim() : v,
)
jexlEngine.addTransform("truncate", (v: unknown, n: number) => {
  if (typeof v !== "string") return v
  return v.length > n ? v.slice(0, n) + "…" : v
})
jexlEngine.addTransform("round", (v: unknown) =>
  typeof v === "number" ? Math.round(v) : v,
)
jexlEngine.addTransform("floor", (v: unknown) =>
  typeof v === "number" ? Math.floor(v) : v,
)
jexlEngine.addTransform("ceil", (v: unknown) =>
  typeof v === "number" ? Math.ceil(v) : v,
)
jexlEngine.addTransform("abs", (v: unknown) =>
  typeof v === "number" ? Math.abs(v) : v,
)
jexlEngine.addTransform("default", (v: unknown, x: unknown) =>
  v === null || v === undefined || v === "" ? x : v,
)
jexlEngine.addTransform("year", (v: unknown) => {
  if (v === null || v === undefined) return ""
  const s = String(v)
  return s.length >= 4 ? s.slice(0, 4) : ""
})
jexlEngine.addTransform("join", (v: unknown, sep: string) => {
  if (!Array.isArray(v) || v.length === 0) return ""
  return v.join(sep)
})
jexlEngine.addTransform("words", (v: unknown) => {
  if (v === null || v === undefined) return null
  return nw.toWords(Number(v))
})
jexlEngine.addTransform("ordinal", (v: unknown) => {
  if (v === null || v === undefined) return null
  return nw.toOrdinal(Number(v))
})
jexlEngine.addTransform("wordsOrdinal", (v: unknown) => {
  if (v === null || v === undefined) return null
  return nw.toWordsOrdinal(Number(v))
})

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function evalExpr(expr: string, ctx: TemplateContext): Promise<unknown> {
  return jexlEngine.eval(expr, ctx as Record<string, unknown>)
}

const INTERPOLATE_RE = /\{\{(.+?)\}\}/g

function coerceToString(v: unknown): string {
  if (v === null || v === undefined) return ""
  if (Array.isArray(v)) return v.join(",")
  return String(v)
}

async function interpolateArg(arg: string, ctx: TemplateContext): Promise<string> {
  const matches = [...arg.matchAll(INTERPOLATE_RE)]
  if (matches.length === 0) return arg
  let result = arg
  for (const match of matches) {
    const [full, rawExpr] = match
    const val = await evalExpr(rawExpr.trim(), ctx)
    result = result.replace(full, coerceToString(val))
  }
  return result
}

// ─── runTemplate ─────────────────────────────────────────────────────────────

export async function runTemplate(
  template: Template,
  context: TemplateContext,
  posterPath: string,
  stepOverrides?: Record<string, boolean>,
): Promise<string[]> {
  const args: string[] = []

  // 1. Base normalization
  if (!template.skipBaseNormalization) {
    args.push(
      posterPath,
      "-resize", "1000x1500^",
      "-gravity", "center",
      "-extent", "1000x1500",
      "+repage",
    )
  }

  // 2. Resolve variables into a mutable context copy
  const ctx: TemplateContext = { ...context }
  if (template.variables) {
    for (const [name, varDef] of Object.entries(template.variables)) {
      try {
        if (varDef.type === "map") {
          let keyStr: string | null = null
          try {
            const key = await evalExpr(varDef.source, ctx)
            keyStr = key != null ? String(key) : null
          } catch {
            // source eval failed — fall through to default
          }
          let resolved = keyStr && varDef.mappings[keyStr] ? varDef.mappings[keyStr] : varDef.default
          if (varDef.prefix) {
            const prefix = await interpolateArg(varDef.prefix, ctx)
            resolved = prefix + resolved
          }
          ctx[name] = resolved
        } else {
          ctx[name] = await evalExpr(varDef.value, ctx)
        }
      } catch (err) {
        logger.warn({ msg: "template_variable_eval_failed", name, err: String(err) })
        ctx[name] = null
      }
    }
  }

  // 3. Execute steps
  for (const step of template.steps) {
    try {
      let include: boolean
      if (stepOverrides !== undefined && step.name in stepOverrides) {
        include = stepOverrides[step.name]
      } else if (step.condition) {
        const result = await evalExpr(step.condition, ctx)
        include = Boolean(result)
      } else {
        include = true
      }
      if (!include) continue

      const resolvedArgs = await Promise.all(step.args.map((arg) => interpolateArg(arg, ctx)))
      args.push(...resolvedArgs)
    } catch (err) {
      logger.warn({ msg: "template_step_failed", step: step.name, err: String(err) })
    }
  }

  return args
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npm test -- --run lib/__tests__/template-engine.test.ts
```

Expected: all tests pass.

- [ ] **Step 5: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add lib/template-engine.ts lib/__tests__/template-engine.test.ts
git commit -m "feat: add lib/template-engine.ts — jexl-based template evaluator with 13 transforms"
```

---

## Task 5: Extend `lib/poster-composite.ts`

**Files:**
- Modify: `lib/poster-composite.ts` — extend `CompositeParams`, delegate to engine when `templateId` set

No unit tests — depends on `execFile("convert", ...)` and disk I/O.

**Skills:** none

- [ ] **Step 1: Update `lib/poster-composite.ts`**

Expand the existing `@/lib/constants` import to include `TEMPLATES_DIR` (it currently only imports `THUMBS_DIR`, `TMDB_IMAGE_BASE`, `UPLOAD_FILE_PREFIX`):

```ts
import { THUMBS_DIR, TMDB_IMAGE_BASE, UPLOAD_FILE_PREFIX, TEMPLATES_DIR } from "@/lib/constants"
```

Add these new imports after the existing imports (`join` and `sep` from `"path"` are already imported — do not duplicate):

```ts
import { loadTemplate } from "@/lib/template-loader"
import { buildTemplateContext } from "@/lib/template-context"
import { runTemplate } from "@/lib/template-engine"
import type { MediaItem, PlexCollection } from "@/lib/schema"
```

Replace the `CompositeParams` type:

```ts
export type CompositeParams = {
  image: ImageSource
  logo?: ImageSource
  outPath: string
  templateId?: string
  mediaItem?: MediaItem | null
  collection?: PlexCollection | null
  seasonNumber?: number | null
  stepOverrides?: Record<string, boolean>
  collectionMemberCount?: number | null
}
```

Replace the `posterComposite` function body (the `const args: string[]` block and the `execFile` call) to delegate to the engine when `templateId` is set:

```ts
export async function posterComposite(params: CompositeParams): Promise<void> {
  const {
    image, logo, outPath,
    templateId, mediaItem, collection, seasonNumber, stepOverrides, collectionMemberCount,
  } = params
  const tempDir = mkdtempSync(join(THUMBS_DIR, "composite-"))

  try {
    // Resolve base image
    let basePath: string
    if (image.kind === "tmdb") {
      basePath = join(tempDir, "base.jpg")
      await downloadTo(TMDB_IMAGE_BASE + image.path, basePath)
    } else {
      basePath = validateLocalKey(image.key)
    }

    // Resolve logo (optional)
    let logoPath: string | undefined
    if (logo) {
      if (logo.kind === "tmdb") {
        logoPath = join(tempDir, "logo.png")
        await downloadTo(TMDB_IMAGE_BASE + logo.path, logoPath)
      } else {
        logoPath = validateLocalKey(logo.key)
      }
    }

    let args: string[]

    if (templateId) {
      const templateDir = join(TEMPLATES_DIR, templateId)
      const template = await loadTemplate(templateId)
      const context = buildTemplateContext({
        templateDir,
        mediaItem: mediaItem ?? null,
        collection: collection ?? null,
        logoPath: logoPath ?? null,
        seasonNumber: seasonNumber ?? null,
        collectionMemberCount: collectionMemberCount ?? null,
      })
      const engineArgs = await runTemplate(template, context, basePath, stepOverrides)
      args = [...engineArgs, "-quality", "95", "-strip", outPath]
    } else {
      // Hardcoded fallback (no template)
      args = [
        basePath,
        "-resize", "1000x1500^",
        "-gravity", "Center",
        "-extent", "1000x1500",
        "+repage",
        ...(logoPath ? [
          "(",
          logoPath,
          "-resize", "700x300",
          ")",
          "-gravity", "Center",
          "-composite",
        ] : []),
        "-quality", "95",
        "-strip",
        outPath,
      ]
    }

    await execFile("convert", args)
    logger.debug({ msg: "poster_composite_ok", outPath })
  } catch (err) {
    logger.error({ msg: "poster_composite_failed", outPath, err: err instanceof Error ? err.message : String(err) })
    throw err
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch (e) {
      logger.warn({ msg: "poster_composite_tempdir_cleanup_failed", tempDir, err: String(e) })
    }
  }
}
```

- [ ] **Step 2: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 3: Run full test suite**

```bash
npm test -- --run
```

Expected: all existing tests pass (no regressions).

- [ ] **Step 4: Commit**

```bash
git add lib/poster-composite.ts
git commit -m "feat(poster-composite): delegate to template engine when templateId provided"
```

---

## Task 6: Add `GET` handler to `app/api/templates/[id]/route.ts`

**Files:**
- Modify: `app/api/templates/[id]/route.ts` — add `GET` handler (per spec §11b)

**Skills:** none

- [ ] **Step 1: Add `GET` handler**

In `app/api/templates/[id]/route.ts`, add after the existing imports:

```ts
import { loadTemplate } from "@/lib/template-loader"
```

Then add this `GET` function (before or after `DELETE` — either order is fine):

```ts
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = decodeURIComponent((await params).id)

  if (!TEMPLATE_ID_REGEX.test(id)) {
    return new NextResponse(null, { status: 404 })
  }

  try {
    const template = await loadTemplate(id)
    return NextResponse.json({
      id,
      name: template.name,
      description: template.description,
      steps: template.steps.map((s) => ({ name: s.name, condition: s.condition })),
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (msg.includes("not found")) return new NextResponse(null, { status: 404 })
    logger.error({ err, id }, "Failed to load template")
    return NextResponse.json({ error: "Failed to load template" }, { status: 500 })
  }
}
```

> `TEMPLATE_ID_REGEX` and `loadTemplate` are already imported (TEMPLATE_ID_REGEX from `@/lib/template-loader`, which is already imported for the DELETE handler — just add `loadTemplate` to that import).

The full import line becomes:
```ts
import { TEMPLATE_ID_REGEX, loadTemplate } from "@/lib/template-loader"
```

- [ ] **Step 2: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add app/api/templates/[id]/route.ts
git commit -m "feat(api): add GET /api/templates/[id] — return template metadata + steps"
```

---

## Task 7: Extend the preview route

**Files:**
- Modify: `app/api/asset-folders/[id]/editor/preview/route.ts`

**Skills:** none

- [ ] **Step 1: Update the preview route**

Replace the entire contents of `app/api/asset-folders/[id]/editor/preview/route.ts`:

```ts
// app/api/asset-folders/[id]/editor/preview/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { join } from "path"
import { z } from "zod"
import { nanoid } from "nanoid"
import { eq, and, sql } from "drizzle-orm"
import { db, getAssetFolderById } from "@/lib/db"
import { posterMatches, mediaItems, plexCollections, collectionMembers } from "@/lib/schema"
import { THUMBS_DIR, PREVIEW_FILE_PREFIX, UPLOAD_FILE_PREFIX } from "@/lib/constants"
import { TEMPLATE_ID_REGEX } from "@/lib/template-loader"
import { posterComposite, type ImageSource } from "@/lib/poster-composite"
import { logger } from "@/lib/logger"

const imageSourceSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("tmdb"),
    path: z.string().startsWith("/"),
  }),
  z.object({
    source: z.literal("upload"),
    uploadKey: z
      .string()
      .startsWith(UPLOAD_FILE_PREFIX)
      .refine((k) => !k.includes("/") && !k.includes("\\"), "No separators allowed"),
  }),
])

const bodySchema = z
  .object({
    image: imageSourceSchema,
    logo: imageSourceSchema.optional(),
    title: z.string().optional(),
    templateId: z.string().regex(TEMPLATE_ID_REGEX).optional(),
    seasonNumber: z.number().int().positive().optional(),
    stepOverrides: z.record(z.boolean()).optional(),
  })
  .refine((d) => !d.templateId || !!d.title, {
    message: "title is required when templateId is set",
    path: ["title"],
  })

function toImageSource(s: z.infer<typeof imageSourceSchema>): ImageSource {
  if (s.source === "tmdb") return { kind: "tmdb", path: s.path }
  return { kind: "local", key: s.uploadKey }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  const parsed = bodySchema.safeParse(await request.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }
  const { image, logo, title, templateId, seasonNumber, stepOverrides } = parsed.data

  // Resolve DB context for template rendering
  let mediaItem = null
  let collection = null
  let collectionMemberCount = null

  if (templateId && title) {
    const posterMatch = db
      .select()
      .from(posterMatches)
      .where(and(eq(posterMatches.folderId, id), eq(posterMatches.title, title)))
      .get()

    if (posterMatch) {
      mediaItem =
        db
          .select()
          .from(mediaItems)
          .where(
            and(
              eq(mediaItems.tmdbId, posterMatch.tmdbId),
              eq(mediaItems.mediaType, posterMatch.mediaType),
            ),
          )
          .get() ?? null
    } else {
      collection =
        db
          .select()
          .from(plexCollections)
          .where(and(eq(plexCollections.folderId, id), eq(plexCollections.title, title)))
          .get() ?? null

      if (collection) {
        const result = db
          .select({ count: sql<number>`COUNT(*)` })
          .from(collectionMembers)
          .where(eq(collectionMembers.collectionId, collection.id))
          .get()
        collectionMemberCount = result?.count ?? null
      }
    }
  }

  const previewKey = PREVIEW_FILE_PREFIX + nanoid(10)
  const outPath = join(THUMBS_DIR, previewKey + ".png")

  try {
    await posterComposite({
      image: toImageSource(image),
      logo: logo ? toImageSource(logo) : undefined,
      outPath,
      templateId,
      mediaItem,
      collection,
      seasonNumber,
      stepOverrides,
      collectionMemberCount,
    })
  } catch (err) {
    logger.error({
      msg: "preview_generate_failed",
      folderId: id,
      err: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: "Preview generation failed" }, { status: 500 })
  }

  return NextResponse.json({ previewKey })
}
```

- [ ] **Step 2: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add app/api/asset-folders/[id]/editor/preview/route.ts
git commit -m "feat(preview-route): extend with templateId, title, seasonNumber, stepOverrides"
```

---

## Task 8: Extract `PosterThumb` to shared component + update `dialog-search.tsx`

**Files:**
- Create: `components/ui/poster-thumb.tsx`
- Modify: `components/dialog-search.tsx` — replace private `PosterThumb` with import

**Skills:** `shadcn`

- [ ] **Step 1: Load skill**

Read `.agents/skills/shadcn/SKILL.md` in full.

- [ ] **Step 2: Create `components/ui/poster-thumb.tsx`**

```tsx
"use client"

import * as React from "react"
import { ImageOff } from "lucide-react"

export function PosterThumb({ url, title }: { url: string | null; title: string }) {
  const [errored, setErrored] = React.useState(false)

  if (url && !errored) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={title}
        className="h-20 w-[53px] shrink-0 rounded object-cover"
        onError={() => setErrored(true)}
      />
    )
  }

  return (
    <div className="flex h-20 w-[53px] shrink-0 items-center justify-center rounded bg-muted">
      <ImageOff className="size-4 text-muted-foreground" aria-hidden="true" />
    </div>
  )
}
```

- [ ] **Step 3: Update `components/dialog-search.tsx`**

Add this import near the top of the file (after the existing `lucide-react` import):

```ts
import { PosterThumb } from "@/components/ui/poster-thumb"
```

Delete the private `PosterThumb` function entirely from `dialog-search.tsx`. The function block to remove is:

```ts
function PosterThumb({ url, title }: { url: string | null; title: string }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={title} className="h-20 w-[53px] shrink-0 rounded object-cover" />
  ) : (
    <div className="flex h-20 w-[53px] shrink-0 items-center justify-center rounded bg-muted">
      <ImageOff className="size-4 text-muted-foreground" aria-hidden="true" />
    </div>
  )
}
```

After this change, `dialog-search.tsx` uses `PosterThumb` from `@/components/ui/poster-thumb`. `ImageOff` is no longer used in `dialog-search.tsx` — remove it from the lucide-react import:

```ts
// Before:
import { ImageOff, X } from "lucide-react"
// After:
import { X } from "lucide-react"
```

- [ ] **Step 4: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 5: Run full test suite**

```bash
npm test -- --run
```

Expected: all tests pass.

- [ ] **Step 6: Commit**

```bash
git add components/ui/poster-thumb.tsx components/dialog-search.tsx
git commit -m "feat(ui): extract PosterThumb to shared component with 404-fallback onError state"
```

---

## Task 9: Add template combobox to `components/poster-editor-dialog.tsx`

**Files:**
- Modify: `components/poster-editor-dialog.tsx`

**Skills:** `shadcn`, `tanstack-query`

- [ ] **Step 1: Load skills**

Read `.agents/skills/shadcn/SKILL.md` and `.agents/skills/tanstack-query/SKILL.md` in full.

- [ ] **Step 2: Add new imports**

At the top of `components/poster-editor-dialog.tsx`, add to the existing import block:

```ts
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Field } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { PosterThumb } from "@/components/ui/poster-thumb"

Add `ChevronsUpDown` to the **existing** lucide-react import line:

```ts
// Before:
import { Ban, Check, Upload } from "lucide-react"
// After:
import { Ban, Check, ChevronsUpDown, Upload } from "lucide-react"
```
```

- [ ] **Step 3: Add TemplateEntry type and state**

After the existing `PosterInfoResponse` type definition, add:

```ts
type TemplateEntry = {
  id: string
  name: string
  description?: string
  error?: string
}
```

Inside the `PosterEditorDialog` component, after the existing state declarations (e.g. near `previewKey`), add:

```ts
const [selectedTemplateId, setSelectedTemplateId] = React.useState("")
const [templateOpen, setTemplateOpen] = React.useState(false)
```

- [ ] **Step 4: Add templates query**

Inside the component, after the existing `useQuery` calls, add:

```ts
const { data: templatesData, isLoading: templatesLoading } = useQuery({
  queryKey: ["templates"],
  queryFn: () =>
    fetch("/api/templates")
      .then((r) => r.json() as Promise<{ templates: TemplateEntry[] }>)
      .then((d) => d.templates),
  staleTime: 5 * 60 * 1000,
})
const templates = templatesData ?? []
const selectedTemplate = templates.find((t) => t.id === selectedTemplateId)
```

- [ ] **Step 5: Add templateId to the previewMutation POST body**

In `previewMutation.mutationFn`, find the `body: JSON.stringify({...})` call and add `templateId` and `title`:

```ts
body: JSON.stringify({
  image: { source: "upload", uploadKey },
  logo,
  ...(selectedTemplateId ? { templateId: selectedTemplateId, title: dirTitle } : {}),
}),
```

- [ ] **Step 6: Add the template combobox UI section**

In the JSX, locate the `<DialogFooter>` element. Add the template `<Field>` block as the first child inside `<DialogFooter>`, before the error message and action buttons:

```tsx
<DialogFooter className="p-4 sm:p-5 shrink-0 flex-col gap-3">
  {/* Template selector */}
  <Field className="w-full">
    <Label>Template</Label>
    {templatesLoading ? (
      <Skeleton className="h-9 w-full" />
    ) : (
      <Popover open={templateOpen} onOpenChange={setTemplateOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={templateOpen}
            className="w-full justify-between"
          >
            <span className="truncate">
              {selectedTemplate?.name ?? "No template"}
            </span>
            <ChevronsUpDown data-icon="inline-end" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
          <Command>
            <CommandInput placeholder="Search templates..." />
            <CommandList>
              <CommandEmpty>No templates found.</CommandEmpty>
              <CommandGroup>
                <CommandItem
                  value="No template"
                  data-checked={selectedTemplateId === ""}
                  onSelect={() => {
                    setSelectedTemplateId("")
                    setTemplateOpen(false)
                  }}
                >
                  No template
                </CommandItem>
                {templates.map((t) => (
                  <CommandItem
                    key={t.id}
                    value={t.name}
                    disabled={!!t.error}
                    data-checked={selectedTemplateId === t.id}
                    onSelect={() => {
                      setSelectedTemplateId(t.id)
                      setTemplateOpen(false)
                    }}
                  >
                    <PosterThumb
                      url={`/api/templates/${encodeURIComponent(t.id)}/thumb`}
                      title={t.name}
                    />
                    <div className="flex flex-col min-w-0">
                      <span className="truncate">{t.name}</span>
                      {(t.description || t.error) && (
                        <span
                          className={cn(
                            "text-xs truncate",
                            t.error ? "text-destructive" : "text-muted-foreground",
                          )}
                        >
                          {t.error ?? t.description}
                        </span>
                      )}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    )}
  </Field>

  {errorMessage && (
    <p className="text-sm text-destructive w-full text-right">{errorMessage}</p>
  )}
  <div className="flex gap-2 justify-end">
    <Button variant="outline" onClick={() => onOpenChange(false)}>
      Cancel
    </Button>
    <Button
      disabled={selectedImage === null || croppedAreaPixels === null || phase === "generating" || phase === "saving"}
      onClick={() => previewMutation.mutate()}
    >
      {phase === "generating" && <Spinner data-icon="inline-start" />}
      Generate Preview
    </Button>
    <Button
      disabled={phase !== "previewed"}
      onClick={() => saveMutation.mutate()}
    >
      {phase === "saving" && <Spinner data-icon="inline-start" />}
      Save
    </Button>
  </div>
</DialogFooter>
```

> Keep all existing button JSX unchanged — only the `DialogFooter` wrapper and the new `<Field>` block above them change.

- [ ] **Step 7: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 8: Run full test suite**

```bash
npm test -- --run
```

Expected: all tests pass.

- [ ] **Step 9: Commit**

```bash
git add components/poster-editor-dialog.tsx
git commit -m "feat(editor-dialog): add template combobox selector (Popover+Command) above Generate Preview"
```

---

## Final check

- [ ] **Run full test suite one last time**

```bash
npm test -- --run
```

Expected: all tests pass.

- [ ] **Typecheck**

```bash
npm run typecheck
```

Expected: no errors.
