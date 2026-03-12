# Posterama — Claude Guidelines

Posterama is a self-hosted media poster browser. Users register asset folders (movie/TV), and the app scans them for `<Title (YEAR)>/poster.*` structures, generates cached WebP thumbnails via Sharp, and renders a virtualised poster grid.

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

## Principles

- **Always use relevant skills.** Before implementing anything, check the Skills table and load the appropriate skill(s). If no relevant skill is listed, use `find-skills` to find one before proceeding.
- **Always brainstorm before building.** Use the `brainstorming` skill when planning features, designing components, or making architectural decisions.
- **No DRY violations.** Extract shared logic before duplicating.
- **Cleanest implementation.** Fewest moving parts. No future-proofing.
- **Consistency.** New code must match existing conventions — data fetching, error handling, naming, structure.
- **Follow the shadcn radix-lyra preset.** All UI must be consistent with the preset's conventions. When in doubt, read the `shadcn` skill.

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
| Planning / feature design | `brainstorming` |
| UI implementation / shadcn components | `shadcn` |
| UI quality review | `web-design-guidelines` |
| TypeScript review | `reviewing-typescript-code` |
| Next.js App Router | `nextjs-app-router-fundamentals` |
| Next.js performance | `nextjs-performance` |
| Image optimisation | `optimize-images` |
| TanStack Query | `tanstack-query` |
| Drizzle ORM | `drizzle-orm` |
| Find a skill for any other task | `find-skills` |
