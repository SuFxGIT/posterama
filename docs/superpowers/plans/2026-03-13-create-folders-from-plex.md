# Create Empty Folders from Plex — Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow each asset folder to be assigned to Plex movie libraries, then create empty poster-stub directories from the media titles found in those libraries.

**Architecture:** Three-layer implementation — (1) DB schema + validators, (2) three server-side API routes that proxy calls to Plex, (3) UI changes across two pages and one dialog. All Plex communication is server-side. Folder names are derived from the parent directory of `Media[0].Part[0].file` in the Plex response.

**Tech Stack:** Next.js 16 App Router, Drizzle ORM + better-sqlite3, TanStack Query v5, react-hook-form + zod, shadcn/ui (Command + Popover for multi-select), lucide-react.

**Spec:** `docs/specs/2026-03-13-create-folders-from-plex-design.md`

---

## Chunk 1: Data Layer

### Task 1: DB Schema + Migrations

**Files:**
- Modify: `lib/schema.ts`
- Create: `drizzle/migrations/0002_plex_settings.sql`
- Create: `drizzle/migrations/0003_asset_folder_plex.sql`
- Modify: `drizzle/migrations/meta/_journal.json`

- [ ] **Step 1: Extend `lib/schema.ts`**

  Add `plexUrl` and `plexToken` to `settings`, and `plexLibraryKeys` to `assetFolders`:

  ```typescript
  // lib/schema.ts — full replacement
  import { sql } from "drizzle-orm"
  import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

  export const assetFolders = sqliteTable("asset_folders", {
    id: text("id").primaryKey(),
    label: text("label").notNull(),
    type: text("type", { enum: ["movie", "tv"] }).notNull(),
    path: text("path").notNull().unique(),
    plexLibraryKeys: text("plex_library_keys"),
    createdAt: integer("created_at").notNull().default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at").notNull().default(sql`(unixepoch() * 1000)`),
  })

  export type AssetFolder = typeof assetFolders.$inferSelect
  export type NewAssetFolder = typeof assetFolders.$inferInsert

  export const settings = sqliteTable("settings", {
    id: integer("id").primaryKey(),
    tmdbApiKey: text("tmdb_api_key"),
    fanartApiKey: text("fanart_api_key"),
    plexUrl: text("plex_url"),
    plexToken: text("plex_token"),
    updatedAt: integer("updated_at").notNull().default(sql`(unixepoch() * 1000)`),
  })

  export type Settings = typeof settings.$inferSelect
  ```

- [ ] **Step 2: Write migration `drizzle/migrations/0002_plex_settings.sql`**

  ```sql
  ALTER TABLE `settings` ADD `plex_url` text;
  ALTER TABLE `settings` ADD `plex_token` text;
  ```

- [ ] **Step 3: Write migration `drizzle/migrations/0003_asset_folder_plex.sql`**

  ```sql
  ALTER TABLE `asset_folders` ADD `plex_library_keys` text;
  ```

- [ ] **Step 4: Update `drizzle/migrations/meta/_journal.json`**

  Append two new entries in the `entries` array:

  ```json
  {
    "idx": 2,
    "version": "6",
    "when": 1741824000000,
    "tag": "0002_plex_settings",
    "breakpoints": true
  },
  {
    "idx": 3,
    "version": "6",
    "when": 1741824001000,
    "tag": "0003_asset_folder_plex",
    "breakpoints": true
  }
  ```

- [ ] **Step 5: Run typecheck to confirm schema compiles**

  ```bash
  npm run typecheck
  ```

  Expected: no errors in `lib/schema.ts`. (The `AssetFolder` type now has `plexLibraryKeys: string | null`.)

- [ ] **Step 6: Commit**

  ```bash
  git add lib/schema.ts drizzle/migrations/0002_plex_settings.sql drizzle/migrations/0003_asset_folder_plex.sql drizzle/migrations/meta/_journal.json
  git commit -m "feat: add plex_url/plex_token to settings and plex_library_keys to asset_folders"
  ```

---

### Task 2: Extend Validators + Update Asset-Folder API Routes

The `plexLibraryKeys` field flows as `string[]` over the wire but is stored as a JSON string in SQLite. Serialization/deserialization happens in the API routes, not in the validators.

**Files:**
- Modify: `lib/validators.ts`
- Modify: `app/api/asset-folders/route.ts`
- Modify: `app/api/asset-folders/[id]/route.ts`

- [ ] **Step 1: Extend `lib/validators.ts`**

  ```typescript
  import { z } from "zod"

  export const assetFolderTypeSchema = z.enum(["movie", "tv"])

  export const createAssetFolderSchema = z.object({
    label: z.string().min(1, "Label is required"),
    type: assetFolderTypeSchema,
    path: z.string().min(1, "Path is required"),
    plexLibraryKeys: z.array(z.string()).optional(),
  })

  export const updateAssetFolderSchema = z.object({
    label: z.string().min(1, "Label is required").optional(),
    type: assetFolderTypeSchema.optional(),
    plexLibraryKeys: z.array(z.string()).optional(),
  })

  export type CreateAssetFolderInput = z.infer<typeof createAssetFolderSchema>
  export type UpdateAssetFolderInput = z.infer<typeof updateAssetFolderSchema>

  export const updateSettingsSchema = z.object({
    tmdbApiKey: z.string().optional(),
    fanartApiKey: z.string().optional(),
    plexUrl: z.string().optional(),
    plexToken: z.string().optional(),
  })

  export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>
  ```

- [ ] **Step 2: Update `POST /api/asset-folders` to serialize `plexLibraryKeys`**

  In `app/api/asset-folders/route.ts`, change the POST handler body to:

  ```typescript
  const { label, type, path, plexLibraryKeys } = parsed.data
  const now = Date.now()

  const [folder] = db
    .insert(assetFolders)
    .values({
      id: nanoid(),
      label,
      type,
      path,
      plexLibraryKeys: plexLibraryKeys ? JSON.stringify(plexLibraryKeys) : null,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .all()
  ```

- [ ] **Step 3: Update `PATCH /api/asset-folders/[id]` to serialize `plexLibraryKeys`**

  In `app/api/asset-folders/[id]/route.ts`, change the PATCH handler:

  ```typescript
  const { plexLibraryKeys, ...rest } = parsed.data

  const [folder] = db
    .update(assetFolders)
    .set({
      ...rest,
      ...(plexLibraryKeys !== undefined
        ? { plexLibraryKeys: JSON.stringify(plexLibraryKeys) }
        : {}),
      updatedAt: Date.now(),
    })
    .where(eq(assetFolders.id, id))
    .returning()
    .all()
  ```

- [ ] **Step 4: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 5: Commit**

  ```bash
  git add lib/validators.ts app/api/asset-folders/route.ts app/api/asset-folders/[id]/route.ts
  git commit -m "feat: extend validators and asset-folder routes to support plexLibraryKeys"
  ```

---

## Chunk 2: API Routes

### Task 3: `POST /api/integrations/plex/test`

Static route — overshadows the dynamic `[name]/test` handler for the `plex` segment.

**Files:**
- Create: `app/api/integrations/plex/test/route.ts`

- [ ] **Step 1: Create the route**

  ```typescript
  // app/api/integrations/plex/test/route.ts
  export const dynamic = "force-dynamic"

  import { NextResponse } from "next/server"
  import { z } from "zod"

  const bodySchema = z.object({
    url: z.string().min(1),
    token: z.string().min(1),
  })

  export async function POST(request: Request) {
    try {
      const body: unknown = await request.json()
      const parsed = bodySchema.safeParse(body)
      if (!parsed.success) {
        return NextResponse.json({ error: "url and token are required" }, { status: 400 })
      }

      const { url, token } = parsed.data

      const res = await fetch(`${url}/identity`, {
        headers: {
          "X-Plex-Token": token,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(8000),
      })

      if (res.ok) return NextResponse.json({ ok: true })

      return NextResponse.json(
        { ok: false, message: `HTTP ${res.status}` },
        { status: 200 }
      )
    } catch {
      return NextResponse.json(
        { ok: false, message: "Could not reach server" },
        { status: 200 }
      )
    }
  }
  ```

  > Note: SSRF is an acceptable risk here — this is a self-hosted app where the user configures the Plex server URL themselves.

- [ ] **Step 2: Run typecheck**

  ```bash
  npm run typecheck
  ```

- [ ] **Step 3: Commit**

  ```bash
  git add app/api/integrations/plex/test/route.ts
  git commit -m "feat: add POST /api/integrations/plex/test route"
  ```

---

### Task 4: `GET /api/integrations/plex/libraries`

**Files:**
- Create: `app/api/integrations/plex/libraries/route.ts`

- [ ] **Step 1: Create the route**

  ```typescript
  // app/api/integrations/plex/libraries/route.ts
  export const dynamic = "force-dynamic"

  import { NextResponse } from "next/server"
  import { getSettings } from "@/lib/db"

  type PlexDirectory = {
    key: string
    type: string
    title: string
  }

  type PlexLibrarySectionsResponse = {
    MediaContainer: {
      Directory: PlexDirectory[]
    }
  }

  export async function GET() {
    try {
      const settings = getSettings()
      if (!settings?.plexUrl || !settings.plexToken) {
        return NextResponse.json({ error: "Plex not configured" }, { status: 400 })
      }

      const res = await fetch(`${settings.plexUrl}/library/sections`, {
        headers: {
          "X-Plex-Token": settings.plexToken,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(10000),
      })

      if (!res.ok) {
        return NextResponse.json(
          { error: `Plex returned HTTP ${res.status}` },
          { status: 502 }
        )
      }

      const data = (await res.json()) as PlexLibrarySectionsResponse
      const directories = data.MediaContainer?.Directory ?? []

      // Only movie libraries — TV paths have season subdirectory levels that
      // would produce wrong folder names for the poster stub convention.
      const libraries = directories
        .filter((d) => d.type === "movie")
        .map((d) => ({ key: d.key, title: d.title, type: d.type }))

      return NextResponse.json(libraries)
    } catch {
      return NextResponse.json({ error: "Failed to fetch Plex libraries" }, { status: 500 })
    }
  }
  ```

- [ ] **Step 2: Run typecheck**

  ```bash
  npm run typecheck
  ```

- [ ] **Step 3: Commit**

  ```bash
  git add app/api/integrations/plex/libraries/route.ts
  git commit -m "feat: add GET /api/integrations/plex/libraries route"
  ```

---

### Task 5: `POST /api/asset-folders/[id]/create-from-plex`

**Files:**
- Create: `app/api/asset-folders/[id]/create-from-plex/route.ts`

- [ ] **Step 1: Create the route**

  ```typescript
  // app/api/asset-folders/[id]/create-from-plex/route.ts
  export const dynamic = "force-dynamic"

  import { NextResponse } from "next/server"
  import path from "path"
  import fs from "fs/promises"
  import { getAssetFolderById, getSettings } from "@/lib/db"

  type PlexMetadata = {
    Media?: Array<{
      Part?: Array<{
        file?: string
      }>
    }>
  }

  type PlexAllResponse = {
    MediaContainer: {
      totalSize: number
      Metadata?: PlexMetadata[]
    }
  }

  const PAGE_SIZE = 200

  async function fetchAllItems(
    baseUrl: string,
    token: string,
    libraryKey: string
  ): Promise<string[]> {
    const names: string[] = []
    let offset = 0
    let total = Infinity

    while (offset < total) {
      const url = new URL(`${baseUrl}/library/sections/${libraryKey}/all`)
      url.searchParams.set("X-Plex-Container-Start", String(offset))
      url.searchParams.set("X-Plex-Container-Size", String(PAGE_SIZE))

      const res = await fetch(url.toString(), {
        headers: {
          "X-Plex-Token": token,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(30000),
      })

      if (!res.ok) {
        throw new Error(`Plex returned HTTP ${res.status} for library ${libraryKey}`)
      }

      const data = (await res.json()) as PlexAllResponse
      total = data.MediaContainer.totalSize
      const items = data.MediaContainer.Metadata ?? []

      for (const item of items) {
        const file = item.Media?.[0]?.Part?.[0]?.file
        if (!file) continue
        names.push(path.basename(path.dirname(file)))
      }

      offset += items.length
      // Guard against infinite loop if Plex returns empty page unexpectedly
      if (items.length === 0) break
    }

    return names
  }

  export async function POST(
    _request: Request,
    { params }: { params: Promise<{ id: string }> }
  ) {
    try {
      const { id } = await params

      const folder = getAssetFolderById(id)
      if (!folder) {
        return NextResponse.json({ error: "Not found" }, { status: 404 })
      }

      const libraryKeys = JSON.parse(folder.plexLibraryKeys ?? "[]") as string[]
      if (libraryKeys.length === 0) {
        return NextResponse.json({ error: "No Plex libraries assigned" }, { status: 400 })
      }

      const settings = getSettings()
      if (!settings?.plexUrl || !settings.plexToken) {
        return NextResponse.json({ error: "Plex not configured" }, { status: 400 })
      }

      // Collect all names from all assigned libraries
      const allNames: string[] = []
      for (const key of libraryKeys) {
        const names = await fetchAllItems(settings.plexUrl, settings.plexToken, key)
        allNames.push(...names)
      }

      // Deduplicate
      const uniqueNames = [...new Set(allNames)]

      let created = 0
      let skipped = 0

      for (const name of uniqueNames) {
        const dirPath = path.join(folder.path, name)
        try {
          await fs.mkdir(dirPath, { recursive: false })
          created++
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code
          if (code === "EEXIST") {
            skipped++
          } else {
            throw err
          }
        }
      }

      return NextResponse.json({ created, skipped })
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to create folders"
      return NextResponse.json({ error: message }, { status: 500 })
    }
  }
  ```

- [ ] **Step 2: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 3: Commit**

  ```bash
  git add app/api/asset-folders/[id]/create-from-plex/route.ts
  git commit -m "feat: add POST /api/asset-folders/[id]/create-from-plex route"
  ```

---

## Chunk 3: UI

### Task 6: Settings Page — Plex Section

**Files:**
- Modify: `app/settings/page.tsx`

Plex needs two fields (URL + token) so a new `PlexSection` component is written inline — not a variation of `IntegrationSection` which only handles a single key field. Follow all the same patterns (form, mutations, status-clearing effects, same button appearance states).

- [ ] **Step 1: Update `SettingsData` type and `fetchSettings`**

  At the top of `app/settings/page.tsx`, change:

  ```typescript
  type SettingsData = {
    tmdbApiKey: string | null
    fanartApiKey: string | null
    plexUrl: string | null
    plexToken: string | null
  }
  ```

- [ ] **Step 2: Update imports**

  Add `Server` to the lucide-react import line:

  ```typescript
  import { Check, XCircle, KeyRound, RefreshCw, Trash2, Server } from "lucide-react"
  ```

  Add `FieldLabel` to the field component import:

  ```typescript
  import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
  ```

- [ ] **Step 3: Add `PlexTestResult` type and `PlexSection` component**

  Insert after the `IntegrationSection` component (before `// ---------- Page ----------`):

  ```typescript
  // ---------- PlexSection ----------

  type PlexForm = { url: string; token: string }
  const plexSchema = z.object({
    url: z.string(),
    token: z.string(),
  })

  type PlexSectionProps = { initialUrl: string; initialToken: string }

  function PlexSection({ initialUrl, initialToken }: PlexSectionProps) {
    const qc = useQueryClient()
    const [lastTestedUrl, setLastTestedUrl] = React.useState("")
    const [lastTestedToken, setLastTestedToken] = React.useState("")

    const { register, handleSubmit, watch, formState: { errors }, reset } =
      useForm<PlexForm>({
        resolver: zodResolver(plexSchema),
        defaultValues: { url: initialUrl, token: initialToken },
      })

    React.useEffect(() => {
      reset({ url: initialUrl, token: initialToken })
    }, [initialUrl, initialToken, reset])

    const currentUrl = watch("url")
    const currentToken = watch("token")

    const saveMutation = useMutation({
      mutationFn: async (values: PlexForm) => {
        const res = await fetch("/api/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plexUrl: values.url, plexToken: values.token }),
        })
        if (!res.ok) throw new Error("Failed to save")
      },
      onSuccess: () => {
        toast.success("Plex settings saved")
        void qc.invalidateQueries({ queryKey: ["settings"] })
      },
      onError: () => { toast.error("Failed to save Plex settings") },
    })

    const testMutation = useMutation<TestResult, Error, PlexForm>({
      mutationFn: async (values) => {
        const res = await fetch("/api/integrations/plex/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: values.url, token: values.token }),
        })
        if (!res.ok) throw new Error("Test request failed")
        return res.json() as Promise<TestResult>
      },
      onMutate: (values) => {
        setLastTestedUrl(values.url)
        setLastTestedToken(values.token)
      },
    })

    const isPending = saveMutation.isPending || testMutation.isPending
    const isCurrentlyTested =
      currentUrl === lastTestedUrl && currentToken === lastTestedToken
    const showTestResult = isCurrentlyTested && testMutation.status !== "idle"

    React.useEffect(() => {
      if (!saveMutation.isSuccess) return
      const t = setTimeout(() => saveMutation.reset(), 3000)
      return () => clearTimeout(t)
    }, [saveMutation.isSuccess]) // eslint-disable-line react-hooks/exhaustive-deps

    React.useEffect(() => {
      if (!testMutation.isSuccess && !testMutation.isError) return
      const t = setTimeout(() => testMutation.reset(), 3000)
      return () => clearTimeout(t)
    }, [testMutation.isSuccess, testMutation.isError]) // eslint-disable-line react-hooks/exhaustive-deps

    const testOk =
      showTestResult && testMutation.isSuccess && testMutation.data?.ok === true
    const testFailed =
      showTestResult &&
      (testMutation.isError || (testMutation.isSuccess && !testMutation.data?.ok))

    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <p className="text-xs font-medium">Plex Media Server</p>
          <p className="text-xs text-muted-foreground">
            Connect to your Plex server to create poster-folder stubs from your library.
          </p>
        </div>

        <form onSubmit={handleSubmit((v) => saveMutation.mutate(v))}>
          <FieldGroup>
            <Field data-invalid={!!errors.url}>
              <FieldLabel htmlFor="plex-url">Server URL</FieldLabel>
              <Input
                id="plex-url"
                type="url"
                autoComplete="off"
                placeholder="http://192.168.1.10:32400"
                aria-invalid={!!errors.url}
                {...register("url")}
              />
              <FieldError errors={[errors.url]} />
            </Field>
            <Field data-invalid={!!errors.token}>
              <FieldLabel htmlFor="plex-token">Token</FieldLabel>
              <div className="flex gap-2">
                <Input
                  id="plex-token"
                  type="password"
                  autoComplete="off"
                  placeholder="Your Plex token"
                  className="flex-1"
                  aria-invalid={!!errors.token}
                  {...register("token")}
                />
                <Button
                  type="submit"
                  variant={saveMutation.isSuccess ? "success" : "outline"}
                  size="sm"
                  disabled={isPending || saveMutation.isSuccess}
                >
                  {saveMutation.isPending
                    ? "Saving…"
                    : saveMutation.isSuccess
                    ? <><Check data-icon="inline-start" />Saved</>
                    : "Save"}
                </Button>
                <Button
                  type="button"
                  variant={
                    testOk ? "success" : testFailed ? "destructive" : "outline"
                  }
                  size="sm"
                  disabled={isPending || !currentUrl || !currentToken || showTestResult}
                  onClick={() => testMutation.mutate({ url: currentUrl, token: currentToken })}
                >
                  {testMutation.isPending
                    ? "Testing…"
                    : testOk
                    ? <><Check data-icon="inline-start" />Connected</>
                    : testFailed
                    ? <><XCircle data-icon="inline-start" />Failed</>
                    : "Test"}
                </Button>
              </div>
              <FieldError errors={[errors.token]} />
            </Field>
          </FieldGroup>
        </form>

        {testFailed && (
          <p className="text-xs text-destructive">
            {testMutation.isSuccess
              ? (testMutation.data?.message ?? "Connection failed")
              : (testMutation.error?.message ?? "Connection failed")}
          </p>
        )}
      </div>
    )
  }
  ```

- [ ] **Step 4: Update the Page component**

  In `SettingsPage` (the default export), extract `plexUrl`/`plexToken` from `settingsData`:

  ```typescript
  const tmdbKey = settingsData?.tmdbApiKey ?? ""
  const fanartKey = settingsData?.fanartApiKey ?? ""
  const plexUrl = settingsData?.plexUrl ?? ""
  const plexToken = settingsData?.plexToken ?? ""
  ```

  Then add a new `<Card>` for Plex just below the Integrations card (and before Library Sync):

  ```tsx
  {/* Plex */}
  <Card>
    <CardHeader>
      <CardTitle className="flex items-center gap-2">
        <Server className="size-4" aria-hidden="true" />
        Plex
      </CardTitle>
      <CardDescription>
        Connect to your Plex Media Server to create poster-folder stubs from your libraries.
      </CardDescription>
    </CardHeader>
    <CardContent>
      {isLoading ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : (
        <PlexSection initialUrl={plexUrl} initialToken={plexToken} />
      )}
    </CardContent>
  </Card>
  ```

- [ ] **Step 5: Run typecheck**

  ```bash
  npm run typecheck
  ```

- [ ] **Step 6: Commit**

  ```bash
  git add app/settings/page.tsx
  git commit -m "feat: add Plex section to settings page"
  ```

---

### Task 7: Asset Folder Dialog — Plex Library Multi-Select

The multi-select requires `Command` and `Popover` shadcn components. Install them first.

**Files:**
- Run: `npx shadcn@latest add command popover` (adds `components/ui/command.tsx` and `components/ui/popover.tsx`)
- Modify: `components/asset-folder-dialog.tsx`

- [ ] **Step 1: Install shadcn Command and Popover components**

  ```bash
  npx shadcn@latest add command popover
  ```

  Expected: `components/ui/command.tsx` and `components/ui/popover.tsx` created.

- [ ] **Step 2: Add new imports to `components/asset-folder-dialog.tsx`**

  Add to imports:

  ```typescript
  import { Check, ChevronsUpDown } from "lucide-react"
  import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
  } from "@/components/ui/command"
  import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
  import { Badge } from "@/components/ui/badge"
  import { cn } from "@/lib/utils"
  import { useQuery } from "@tanstack/react-query"
  ```

  > Note: `useQuery` is already imported — confirm it's in the existing import and don't duplicate it.

- [ ] **Step 3: Add `PlexLibrary` type and fetch helper**

  In the `// ─── Types ───` section, add:

  ```typescript
  type PlexLibrary = { key: string; title: string; type: string }
  ```

  In the `// ─── API helpers ───` section, add:

  ```typescript
  async function fetchPlexLibraries(): Promise<PlexLibrary[]> {
    const res = await fetch("/api/integrations/plex/libraries")
    if (!res.ok) return []
    return res.json() as Promise<PlexLibrary[]>
  }

  async function fetchSettingsForDialog(): Promise<{ plexUrl: string | null; plexToken: string | null }> {
    const res = await fetch("/api/settings")
    if (!res.ok) return { plexUrl: null, plexToken: null }
    return res.json() as Promise<{ plexUrl: string | null; plexToken: string | null }>
  }
  ```

- [ ] **Step 4: Update form schemas to include `plexLibraryKeys`**

  The `addSchema` and `editSchema` already include `plexLibraryKeys` via the updated validators (Task 2). Update the extended `editSchema`:

  ```typescript
  const editSchema = updateAssetFolderSchema.extend({
    label: z.string().min(1, "Label is required"),
    type: z.enum(["movie", "tv"]),
    plexLibraryKeys: z.array(z.string()).default([]),
  })
  ```

  Update `AddFormValues` default values type:

  ```typescript
  // addSchema already has plexLibraryKeys?: string[] from Task 2
  // The form default for add mode:
  //   { label: "", type: "movie", path: "", plexLibraryKeys: [] }
  // The form default for edit mode:
  //   { label: folder.label, type: folder.type, plexLibraryKeys: JSON.parse(folder.plexLibraryKeys ?? "[]") }
  ```

- [ ] **Step 5: Update form `defaultValues` in the component**

  In `useForm`, change `defaultValues`:

  ```typescript
  const form = useForm<AddFormValues | EditFormValues>({
    resolver: zodResolver(isEdit ? editSchema : addSchema),
    defaultValues: isEdit
      ? {
          label: folder.label,
          type: folder.type,
          plexLibraryKeys: JSON.parse(folder.plexLibraryKeys ?? "[]") as string[],
        }
      : { label: "", type: "movie", path: "", plexLibraryKeys: [] },
  })
  ```

  Also update the `form.reset()` call in the `useEffect`:

  ```typescript
  form.reset(
    isEdit
      ? {
          label: folder.label,
          type: folder.type,
          plexLibraryKeys: JSON.parse(folder.plexLibraryKeys ?? "[]") as string[],
        }
      : { label: "", type: "movie", path: "", plexLibraryKeys: [] }
  )
  ```

- [ ] **Step 6: Add Plex library queries inside `AssetFolderDialog`**

  After the existing `subdirs` query, add:

  ```typescript
  const { data: settingsForPlex } = useQuery({
    queryKey: ["settings-plex-check"],
    queryFn: fetchSettingsForDialog,
    enabled: open,
  })

  const plexConfigured = !!(settingsForPlex?.plexUrl && settingsForPlex.plexToken)

  const { data: plexLibraries = [] } = useQuery({
    queryKey: ["plex-libraries"],
    queryFn: fetchPlexLibraries,
    enabled: open && plexConfigured,
  })
  ```

- [ ] **Step 7: Add `libraryOpen` state and `plexKeys` form watch**

  In the component body, after existing state/variables:

  ```typescript
  const [libraryPopoverOpen, setLibraryPopoverOpen] = React.useState(false)
  const selectedKeys = (form.watch("plexLibraryKeys") ?? []) as string[]
  ```

- [ ] **Step 8: Add Plex Libraries field to the form JSX**

  In the `<DialogContent>` form, add a new `<Field>` after the existing type field and before the `<DialogFooter>`:

  ```tsx
  {/* Plex Libraries */}
  <Field>
    <FieldLabel>Plex Libraries</FieldLabel>
    {!plexConfigured ? (
      <p className="text-xs text-muted-foreground">
        Configure Plex in Settings to assign libraries.
      </p>
    ) : (
      <Popover open={libraryPopoverOpen} onOpenChange={setLibraryPopoverOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={libraryPopoverOpen}
            className="w-full justify-between font-normal"
          >
            {selectedKeys.length === 0 ? (
              <span className="text-muted-foreground">Select libraries…</span>
            ) : (
              <span className="flex flex-wrap gap-1">
                {selectedKeys.map((key) => {
                  const lib = plexLibraries.find((l) => l.key === key)
                  return (
                    <Badge key={key} variant="secondary" className="text-xs">
                      {lib?.title ?? key}
                    </Badge>
                  )
                })}
              </span>
            )}
            <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[300px] p-0">
          <Command>
            <CommandInput placeholder="Search libraries…" />
            <CommandList>
              <CommandEmpty>No libraries found.</CommandEmpty>
              <CommandGroup>
                {plexLibraries.map((lib) => (
                  <CommandItem
                    key={lib.key}
                    value={lib.key}
                    onSelect={() => {
                      const current = (form.getValues("plexLibraryKeys") ?? []) as string[]
                      const next = current.includes(lib.key)
                        ? current.filter((k) => k !== lib.key)
                        : [...current, lib.key]
                      form.setValue("plexLibraryKeys", next, { shouldDirty: true })
                    }}
                  >
                    <Check
                      className={cn(
                        "mr-2 size-4",
                        selectedKeys.includes(lib.key) ? "opacity-100" : "opacity-0"
                      )}
                      aria-hidden="true"
                    />
                    {lib.title}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    )}
  </Field>
  ```

- [ ] **Step 9: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 10: Commit**

  ```bash
  git add components/asset-folder-dialog.tsx components/ui/command.tsx components/ui/popover.tsx
  git commit -m "feat: add Plex library multi-select to asset folder dialog"
  ```

---

### Task 8: Asset Folders Page — Create Empty Folders Button

**Files:**
- Modify: `app/asset-folders/page.tsx`

- [ ] **Step 1: Add `FolderPlus` to the lucide-react import**

  Change the import line:

  ```typescript
  import { FolderOpen, FolderX, FolderPlus, Loader2, Plus, Pencil, Trash2, Film, Tv } from "lucide-react"
  ```

- [ ] **Step 2: Add `createTarget` state**

  After the existing `cleanTarget` state declaration, add:

  ```typescript
  const [createTarget, setCreateTarget] = React.useState<AssetFolder | null>(null)
  ```

- [ ] **Step 3: Add `createMutation`**

  After the `cleanMutation` block, add:

  ```typescript
  const createMutation = usePersistentMutation<{ created: number; skipped: number }>({
    storageKey: "posterama:pendingCreateFromPlex",
    mutationFn: async (id) => {
      const res = await fetch(`/api/asset-folders/${id}/create-from-plex`, { method: "POST" })
      if (!res.ok) {
        const err = (await res.json()) as { error: string }
        throw new Error(err.error)
      }
      return res.json() as Promise<{ created: number; skipped: number }>
    },
    onSuccess: ({ created }, id) => {
      toast.success(
        created > 0
          ? `Created ${created} folder${created === 1 ? "" : "s"}`
          : "No new folders to create"
      )
      void qc.invalidateQueries({ queryKey: ["posters", id] })
      setCreateTarget(null)
    },
    onError: () => { toast.error("Failed to create folders") },
  })
  ```

- [ ] **Step 4: Add the Create button to the folder row actions**

  In the actions group, insert between the Edit button (Pencil) and the Delete Empty Folders button (FolderX):

  Define a helper above the JSX return (or inline) to safely parse library keys:

  ```typescript
  function parsePlexKeys(raw: string | null): string[] {
    if (!raw) return []
    try { return JSON.parse(raw) as string[] } catch { return [] }
  }
  ```

  Then in the folder row actions group:

  ```tsx
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Create folders from Plex in "${folder.label}"`}
        onClick={() => setCreateTarget(folder)}
        className="size-8"
        disabled={
          createMutation.isPendingFor(folder.id) ||
          parsePlexKeys(folder.plexLibraryKeys).length === 0
        }
      >
        {createMutation.isPendingFor(folder.id)
          ? <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          : <FolderPlus className="size-4" aria-hidden="true" />}
      </Button>
    </TooltipTrigger>
    <TooltipContent>
      {parsePlexKeys(folder.plexLibraryKeys).length === 0
        ? "No Plex libraries assigned"
        : "Create Empty Folders from Plex"}
    </TooltipContent>
  </Tooltip>
  ```

- [ ] **Step 5: Add the Create confirmation AlertDialog**

  After the `cleanTarget` AlertDialog (before the `deleteTarget` AlertDialog), add:

  ```tsx
  {/* Create from Plex confirmation */}
  <AlertDialog open={!!createTarget} onOpenChange={(o) => { if (!o) setCreateTarget(null) }}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>
          Create empty folders in &ldquo;{createTarget?.label}&rdquo;?
        </AlertDialogTitle>
        <AlertDialogDescription>
          A subfolder will be created for each title in the assigned Plex libraries that
          doesn&apos;t already have one. Existing folders are not affected.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction
          onClick={() => createTarget && createMutation.mutate(createTarget.id)}
        >
          {createMutation.isPendingFor(createTarget?.id ?? "")
            ? "Creating…"
            : "Create Folders"}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
  ```

- [ ] **Step 6: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 7: Run lint**

  ```bash
  npm run lint
  ```

- [ ] **Step 8: Commit**

  ```bash
  git add app/asset-folders/page.tsx
  git commit -m "feat: add Create Empty Folders from Plex button to asset folders page"
  ```

---

## Final Review

- [ ] **Start dev server and smoke-test the full flow**

  ```bash
  npm run dev
  ```

  1. Open Settings → verify Plex card renders; test connection with invalid URL → "Could not reach server"
  2. Add Edit an asset folder → verify "Plex Libraries" field is disabled when Plex not configured
  3. Save Plex credentials → edit folder again → verify Plex Libraries multi-select populates
  4. Assign a library key to a folder → save → verify asset folders page shows enabled FolderPlus button
  5. Click FolderPlus → confirm dialog → verify `created`/`skipped` toast

- [ ] **Final typecheck**

  ```bash
  npm run typecheck && npm run lint
  ```
