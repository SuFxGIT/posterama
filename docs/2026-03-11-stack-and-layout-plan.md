# Posterama — Home Page Layout with Sidebar

## Context
Starting fresh Next.js rewrite of Posterama, a Docker container app for Plex server owners to browse and generate posters. Clean slate `main` branch. Goal for this session: scaffold the project with the agreed tech stack and build the home page layout with sidebar navigation.

## Tech Stack
| Concern | Choice |
|---|---|
| Framework | Next.js (App Router) + TypeScript |
| UI Components | shadcn/ui |
| Styling | Tailwind CSS v4 |
| Data Fetching | TanStack Query (React Query) |
| API | Next.js Route Handlers (`app/api/...`) |
| Client State | Zustand |
| Database | SQLite + Drizzle ORM |
| Validation | Zod |
| Forms | React Hook Form + Zod |
| Image Processing | ImageMagick (CLI via `sharp` or `child_process`) |

## Implementation Plan

### Phase 1 — Project Scaffold
1. Initialize Next.js with TypeScript and Tailwind:
   ```
   npx create-next-app@latest . --typescript --tailwind --app --eslint --src-dir --import-alias "@/*"
   ```
2. Install shadcn/ui and init:
   ```
   npx shadcn@latest init
   ```
3. Install additional deps:
   ```
   npm install @tanstack/react-query zustand drizzle-orm better-sqlite3 zod react-hook-form @hookform/resolvers
   npm install -D drizzle-kit @types/better-sqlite3
   ```

### Phase 2 — Project Structure
```
src/
  app/
    layout.tsx          # Root layout — wraps with providers + sidebar shell
    page.tsx            # Home → redirects to /posters or renders poster grid
    posters/
      page.tsx
    libraries/
      page.tsx
    templates/
      page.tsx
    settings/
      page.tsx
    api/                # Route Handlers live here
  components/
    AppSidebar.tsx      # Nav sidebar
    providers.tsx       # QueryClientProvider + ZustandProvider wrapper
  lib/
    db.ts               # Drizzle + SQLite connection
    queryClient.ts      # TanStack Query client singleton
```

### Phase 3 — Sidebar Navigation
Sidebar items:
- **Posters** (home / poster grid)
- **Libraries** (asset folder management)
- **Templates** (poster template browser)
- **Settings**

Use shadcn `Sidebar` component (from `sidebar.tsx`). Collapsible, icon + label per item. Active state from `usePathname()`.

### Phase 4 — Root Layout
`app/layout.tsx`:
- Wraps app in `<Providers>` (QueryClient, theme)
- Renders `<AppSidebar>` + `<main>` content area side by side
- Dark mode support via `next-themes`

### Phase 5 — Home Page
`app/page.tsx`:
- Placeholder poster grid with empty state
- Will be replaced with real data once API routes are wired

## Critical Files to Create
- `src/app/layout.tsx`
- `src/app/page.tsx`
- `src/components/AppSidebar.tsx`
- `src/components/providers.tsx`
- `src/lib/db.ts`
- `src/lib/queryClient.ts`
- `tailwind.config.ts`
- `drizzle.config.ts`

## Verification
- `npm run dev` starts without errors
- Sidebar renders with all nav items
- Navigating between routes highlights active item
- Dark/light theme toggle works
- No TypeScript errors (`npm run build`)
