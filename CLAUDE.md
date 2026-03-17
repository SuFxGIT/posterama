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

## ⛔ HARD RULES — NON-NEGOTIABLE, NO EXCEPTIONS

These are absolute constraints. They are **not suggestions**. They cannot be skipped because a task seems simple, because requirements appear obvious, or because context has already been gathered. Violating any of these rules is always wrong.

1. **Load relevant skills before any implementation.** Check the Skills table first. Load every skill that applies using `read_file`. If no skill matches, use `find-skills` before proceeding. Reading a skill partially does not count — read it in full.

2. **Always run the full `brainstorming` skill process before writing any code.** This means: explore context → ask clarifying questions → propose approaches → present design → get user approval → write spec doc → spec review loop → user approves spec → invoke `writing-plans`. Every step is mandatory. Receiving a single answer to one question does not satisfy this. There are no exceptions for "simple" tasks.

3. **Never write implementation code until `writing-plans` has produced an approved plan.** The brainstorming skill terminates by invoking `writing-plans`. Implementation only begins after that plan is approved.

4. **No DRY violations.** Extract shared logic before duplicating.

5. **Cleanest implementation.** Fewest moving parts. No future-proofing.

6. **Consistency.** New code must match existing conventions — data fetching, error handling, naming, structure.

7. **Follow the shadcn radix-lyra preset.** All UI must be consistent with the preset's conventions. When in doubt, read the `shadcn` skill.

8. **Use `usePersistentMutation` for any long-running or destructive operation.** Any mutation that (a) deletes or writes to disk, or (b) takes meaningful time to complete (e.g. library sync, thumbnail clearing, scheduled task runs) must use `usePersistentMutation` from `@/hooks/use-persistent-mutation` instead of `useMutation`. This keeps the loading state alive across browser refreshes — so the user always knows an operation is in progress even after a reload — and auto-retries interrupted operations on remount. Regular fast mutations (form saves, API key tests, settings toggles) use plain `useMutation`.

9. **Every task in a plan must name its skills.** When `writing-plans` produces a plan, each task block must contain a `**Skills:**` field listing every applicable skill from the table below, and a `Load skills` first step instructing the worker to read those skills in full. Use `none` only when no skill applies (and omit the load step in that case). Plans that skip this are invalid.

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
| Writing implementation plans from specs | `writing-plans` |
| Executing an approved implementation plan | `executing-plans` |
| UI implementation / shadcn components | `shadcn` |
| UI quality review | `web-design-guidelines` |
| Distinctive / production-grade frontend UI | `frontend-design` |
| Next.js App Router | `nextjs-app-router-fundamentals` |
| Next.js performance | `nextjs-performance` |
| Image optimisation | `optimize-images` |
| TanStack Query | `tanstack-query` |
| Drizzle ORM | `drizzle-orm` |
| Application logging | `application-logging` |
| Cron / scheduled tasks | `cron-scheduling` |
| Plex Media Server integration | `plex` |
| VS Code agent customization files | `agent-customization` |
| Establishing skill workflows at session start | `using-superpowers` |
| Find a skill for any other task | `find-skills` |
