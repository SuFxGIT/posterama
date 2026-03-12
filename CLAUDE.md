# Posterama — Claude Guidelines

Posterama is a self-hosted media poster browser. Users register asset folders (movie/TV), and the app scans them for `<Title (YEAR)>/poster.*` structures, generates cached JPEG thumbnails via Sharp, and renders a virtualised poster grid.

---

## Stack

| Layer | Library |
|-------|---------|
| Framework | Next.js 16 (App Router, Turbopack) |
| Language | TypeScript 5 — strict mode |
| UI | shadcn/ui (radix-lyra preset) + Tailwind v4 |
| Icons | lucide-react |
| Data fetching | @tanstack/react-query v5 |
| Forms | react-hook-form + zod + @hookform/resolvers |
| ORM | drizzle-orm + better-sqlite3 |
| Virtualisation | @tanstack/react-virtual |
| Image processing | sharp |
| IDs | nanoid |

---

## Code Quality Principles

- **No DRY violations.** Extract shared logic before duplicating. If the same pattern appears in 2+ places, abstract it.
- **Cleanest implementation.** Fewest moving parts that satisfy the requirement. No future-proofing for hypothetical needs.
- **Consistent patterns throughout.** New code must match existing conventions — same data fetching style, same error handling, same naming.
- **No unnecessary abstractions.** Don't create helpers for one-off operations. Three similar lines is better than a premature utility.
- **Explicit state machines.** Use string union types over booleans when a value has named states (e.g. `"loading" | "loaded" | "error" | "missing"`, not `isLoading + isError + isMissing`).

---

## TypeScript

- Use strict types — no `any`, no type assertions unless unavoidable.
- Infer types from Zod schemas with `z.infer<typeof schema>`.
- Infer DB types from Drizzle schema with `typeof table.$inferSelect`.
- Async route params: `{ params }: { params: Promise<{ id: string }> }` — always `await params`.
- Use `as const` for constant arrays used as types (e.g. `POSTER_FILENAMES`).
- Discriminated union props for mode-based components (e.g. `mode: "add" | "edit"`).

---

## Database

- **Always use `getAssetFolderById(id)`** from `lib/db.ts` — never inline the Drizzle query.
- Add new reusable query helpers to `lib/db.ts`.
- `folder.path` must always come from the DB, never from request input.
- DB path: `process.env.DB_PATH ?? "/config/posterama.db"`.
- Migrations run automatically on startup via `drizzle-kit`.

---

## API Routes

```ts
export const dynamic = "force-dynamic"  // required on all API routes
```

- Params are a `Promise` — always `await params` before use.
- Return `NextResponse.json()` for JSON, `new NextResponse(null, { status })` for empty responses.
- Validate request bodies with Zod (`updateAssetFolderSchema.safeParse(body)`).
- Error responses: `{ error: "message" }` with appropriate HTTP status.
- Filesystem paths always constructed server-side from DB values — never from request input.
- Path traversal guard: reject titles containing `..`, `/`, `\`; verify with `startsWith(folder.path + sep)`.

---

## Poster / Filesystem

- Supported poster filenames (priority order): defined in `lib/posters.ts` as `POSTER_FILENAMES`.
  Currently: `poster.jpg`, `poster.jpeg`, `poster.png`, `poster.webp`.
- Use `POSTER_FILENAMES.some(name => existsSync(join(dir, name)))` for detection.
- Use `POSTER_FILENAMES.find(name => existsSync(join(dir, name)))` to resolve the actual file.
- Thumbnail cache: `/config/thumbs/{folderId}_{sha256(title).slice(0,16)}.jpg`.
- Cache env: `process.env.THUMBS_PATH ?? "/config/thumbs"`.
- Thumbnail spec: 300×450 JPEG, quality 80, mozjpeg, fit cover, position top.
- Cache headers: `Cache-Control: public, max-age=31536000, immutable`.

---

## React Components

### Data Fetching
```ts
const { data = [], isLoading, isError } = useQuery({
  queryKey: ["key", dep],
  queryFn: () => fetch("/api/...").then(r => r.json()),
  staleTime: 5 * 60 * 1000,
})
```
- Default `staleTime` is 1 minute (set in `components/providers.tsx`) — override per-query when needed.
- Always invalidate affected query keys after mutations: `qc.invalidateQueries({ queryKey: [...] })`.

### Forms
```ts
const form = useForm<FormValues>({
  resolver: zodResolver(schema),
  defaultValues: { ... },
})
```
- Always reset form state on dialog open/close.
- Use shadcn `FieldGroup` + `Field` + `FieldLabel` for form layout — not raw `div` with `space-y-*`.

### Client Components
- Use `"use client"` only when needed (event handlers, state, browser APIs).
- Server components do not need `"use client"` — they can fetch from DB directly.

---

## Styling

- **Semantic color tokens only.** Never raw Tailwind colors (`bg-blue-500`, `text-zinc-400`).
  Use `bg-background`, `text-foreground`, `text-muted-foreground`, `bg-muted`, `bg-card`, etc.
- **No manual `dark:` overrides.** The theme system handles dark mode via CSS variables.
- **`size-*` when width = height.** `size-4` not `w-4 h-4`.
- **`gap-*` not `space-x-*` / `space-y-*`** for spacing.
- **`truncate`** shorthand (not `overflow-hidden text-ellipsis whitespace-nowrap`).
- **`cn()`** for conditional classes — no manual template literal ternaries.
- **`rounded-lg`** for card surfaces (maps to `--radius` = 0.625rem in this theme).
- Icons inside `<Button>`: use `data-icon="inline-start"` or `data-icon="inline-end"` — no `size-*` on the icon.

---

## Virtualisation (poster-grid)

- `useVirtualizer` with `lanes: colCount` for native grid columns.
- `gap: CARD_GAP`, `paddingStart/End: GRID_PADDING` — do not add padding to the container element.
- Positioning: `position: absolute, top: 0, transform: translateY(${item.start}px)`.
- Horizontal offset: `item.lane * (cardWidth + CARD_GAP) + GRID_PADDING`.
- Use `useFlushSync: false` (React 19 requirement).
- Container width via `ResizeObserver` on the scroll element — handles sidebar toggle and window resize.
- Column count: `Math.max(2, Math.floor((available + CARD_GAP) / (MIN_CARD_WIDTH + CARD_GAP)))`.
- All layout constants live in `lib/posters.ts`.

---

## Naming Conventions

| Item | Convention | Example |
|------|-----------|---------|
| Components | PascalCase file + export | `PosterCard.tsx` |
| Pages / routes | lowercase `page.tsx` | `app/asset-folders/page.tsx` |
| Hooks | `use-kebab-case.ts` | `use-mobile.ts` |
| Lib / utils | `kebab-case.ts` | `db.ts`, `posters.ts` |
| Types / interfaces | PascalCase | `PosterItem`, `AssetFolder` |
| Constants | SCREAMING_SNAKE | `POSTER_FILENAMES`, `CARD_GAP` |
| Async fetchers (inline) | `fetchX` | `fetchPosters`, `fetchFolders` |

---

## Scripts

```bash
npm run dev       # development with Turbopack
npm run build     # production build
npm run typecheck # tsc --noEmit
npm run lint      # eslint
npm run format    # prettier --write
```

---

## Docker (dev)

- Base image: `node:24-slim` (glibc — required for native modules: better-sqlite3, sharp).
- Do **not** use Alpine (`node:*-alpine`) — musl libc breaks native modules.
- Anonymous Docker volumes for `node_modules` and `.next` persist across restarts.
- If switching Node.js major versions, wipe volumes: `docker compose -f docker-compose.dev.yml down -v`.
- App port: `3000` inside container, mapped to `5174` on host.
- Mounts: source code, `/config` (DB + thumbs), `/assets` (poster files).

---

## Skills

| Task | Skill |
|------|-------|
| UI implementation / shadcn components | `shadcn` |
| UI quality review | `web-design-guidelines` |
| Code cleanup / DRY review | `simplify` |
| TypeScript review | `reviewing-typescript-code` |
| Next.js App Router | `nextjs-app-router-fundamentals` |
| Next.js performance | `nextjs-performance` |
| Image optimisation | `optimize-images` |
| TanStack Query | `tanstack-query` |
| Drizzle ORM | `drizzle-orm` |
| Find a skill for any other task | `find-skills` |

Run `simplify` + `web-design-guidelines` before committing UI changes.
