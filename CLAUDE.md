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
| Thumbnail generation | sharp (WebP cache) |
| Poster compositing | ImageMagick CLI (`execFile`) |
| IDs | nanoid |

---

## Code Behaviour Questions

When answering questions about what the code does (e.g. "does X create files?", "does Y call Z?"), **always read the actual file before answering**. Search thoroughly — both sync (`mkdirSync`, `writeFileSync`) and async (`mkdir`, `writeFile`) variants, named imports, aliased imports. Never answer from memory or a single failed search. A confident wrong answer is worse than saying "let me check".

**Always follow the full call chain.** When checking whether a feature exists, trace every layer: component → query → API route → lib. Stopping at the component and not finding a reference does not mean the feature doesn't exist — it may live one or two levels deeper. Example failure mode: concluding "member images are not fetched" after searching `poster-editor-dialog.tsx`, without checking the API route (`collection-images/route.ts`) that the component's query calls. Never claim a feature is absent until the entire call chain has been read.

---

## ⛔ HARD RULES — NON-NEGOTIABLE, NO EXCEPTIONS

These are absolute constraints. They are **not suggestions**. They cannot be skipped because a task seems simple, because requirements appear obvious, or because context has already been gathered. Violating any of these rules is always wrong.

1. **Never attempt to retrieve credentials, tokens, secrets, or sensitive config values from the system without explicit user approval.** If a task requires a URL, API key, token, or password — stop and ask the user to provide it directly. Do not read DBs, files, environment variables, or make network calls to obtain them autonomously.

2. **Load relevant skills before any implementation.** Check the Skills table first. Load every skill that applies using `read_file`. If no skill matches, use `find-skills` before proceeding. Reading a skill partially does not count — read it in full.

2. **Always run the full `brainstorming` skill process before writing any code.** This means: explore context → ask clarifying questions → propose approaches → present design → get user approval → write spec doc → spec review loop → user approves spec → invoke `writing-plans`. Every step is mandatory. Receiving a single answer to one question does not satisfy this. There are no exceptions for "simple" tasks.

3. **NEVER implement inline.** Do not write any implementation code directly in response to a user request, no matter how small or obvious the change appears. The only valid path to code is: skills → brainstorming → spec → `writing-plans` → approved plan → implementation. Skipping this because a task "seems simple" is always wrong.

3. **Never write implementation code until `writing-plans` has produced an approved plan.** The brainstorming skill terminates by invoking `writing-plans`. Implementation only begins after that plan is approved.

4. **Never invoke `writing-plans` or proceed to the implementation plan unless the user has explicitly said so.** After the spec is written and the user review gate is reached, stop and wait. Do not transition to planning automatically, even if the spec is approved and the next step seems obvious.

4. **No DRY violations.** Extract shared logic before duplicating.

5. **Cleanest implementation.** Fewest moving parts. No future-proofing.

6. **Consistency.** New code must match existing conventions — data fetching, error handling, naming, structure.

7. **Follow the shadcn radix-lyra preset.** All UI must be consistent with the preset's conventions. When in doubt, read the `shadcn` skill.

   When building **new UI**, use shadcn components as-is. The radix-lyra preset sets border-radius, spacing, shadows, and all visual properties globally via CSS variables — do not add manual Tailwind classes for things the theme already controls.

   When doing **refactors, cleanups, or bug fixes**, only change what was explicitly requested. Do not add, remove, or adjust cosmetic classes (`rounded-lg`, `shadow`, spacing, etc.) as a side effect. Unsolicited styling changes break the design and are never safe.

8. **Every task in a plan must name its skills.** When `writing-plans` produces a plan, each task block must contain a `**Skills:**` field listing every applicable skill from the table below, and a `Load skills` first step instructing the worker to read those skills in full. Use `none` only when no skill applies (and omit the load step in that case). Plans that skip this are invalid.

---

## MCP Servers

Configured in `.vscode/mcp.json`. Available to GitHub Copilot in VS Code.

| Server | Transport | Purpose |
|--------|-----------|---------|
| `context7` | stdio `npx @upstash/context7-mcp` | Live library docs (Next.js, Drizzle, TanStack Query, shadcn, etc.) |
| `sequential-thinking` | stdio `npx @modelcontextprotocol/server-sequential-thinking` | Multi-step reasoning and systematic analysis |

**Rules:**
- **Always use `sequential-thinking`** for any non-trivial task: feature design, debugging, architecture decisions, or anything requiring more than one step of reasoning. Invoke it **before** brainstorming and planning.
- **Always use `context7`** when working with any library in the stack (Next.js, Drizzle, TanStack Query, shadcn, sharp, zod, etc.). Never rely on training data for API specifics — always fetch live docs first. Invoke it **before writing any implementation code**.
- **Correct flow for any feature task:** `sequential-thinking` → skills (brainstorming → writing-plans) → `context7` (fetch docs) → implement.

## Scheduler — Task Mutex Groups

Tasks that write to the same data must be in a mutex group in `TASK_MUTEX_GROUPS` in `lib/scheduler.ts`. Tasks in the same group cannot run concurrently — the later one waits and then runs after the earlier one finishes.

| Group | Tasks | Shared resource |
|-------|-------|-----------------|
| `"library"` | `library-sync`, `library-resync` | `posterMatches`, `mediaItems`, `syncAllFolders` |

**Rule:** Any new task that calls `syncAllFolders`, `syncFolder`, or writes to `posterMatches`/`mediaItems` must be added to the `"library"` group. Tasks operating on unrelated data (thumb files, Plex state, collection mappings) need no group.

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

All skill files live under `.agents/skills/<skill-name>/SKILL.md`.

### 🗂️ Planning & Workflow

| Task | Skill | Path |
|------|-------|------|
| Planning / feature design | `brainstorming` | `.agents/skills/brainstorming/SKILL.md` |
| Writing implementation plans from specs | `writing-plans` | `.agents/skills/writing-plans/SKILL.md` |
| Executing an approved implementation plan | `executing-plans` | `.agents/skills/executing-plans/SKILL.md` |
| Executing plans with independent parallel tasks | `subagent-driven-development` | `.agents/skills/subagent-driven-development/SKILL.md` |
| Dispatching 2+ independent parallel tasks | `dispatching-parallel-agents` | `.agents/skills/dispatching-parallel-agents/SKILL.md` |

### 🎨 UI & Frontend

| Task | Skill | Path |
|------|-------|------|
| UI implementation / shadcn components | `shadcn` | `.agents/skills/shadcn/SKILL.md` |
| UI quality review | `web-design-guidelines` | `.agents/skills/web-design-guidelines/SKILL.md` |
| Distinctive / production-grade frontend UI | `frontend-design` | `.agents/skills/frontend-design/SKILL.md` |
| Image optimisation | `optimize-images` | `.agents/skills/optimize-images/SKILL.md` |
| ImageMagick CLI (resize, crop, composite, batch) | `imagemagick` | `.agents/skills/imagemagick/SKILL.md` |

### ⚡ Next.js

| Task | Skill | Path |
|------|-------|------|
| Next.js best practices (file conventions, RSC, metadata, error handling) | `next-best-practices` | `.agents/skills/next-best-practices/SKILL.md` |
| Next.js App Router fundamentals | `nextjs-app-router-fundamentals` | `.agents/skills/nextjs-app-router-fundamentals/SKILL.md` |
| Next.js App Router advanced patterns (streaming, parallel routes, RSC) | `nextjs-app-router-patterns` | `.agents/skills/nextjs-app-router-patterns/SKILL.md` |
| Next.js performance (Core Web Vitals, caching, bundle optimisation) | `nextjs-performance` | `.agents/skills/nextjs-performance/SKILL.md` |
| Next.js 16 Cache Components (PPR, `use cache`, cacheLife, cacheTag) | `next-cache-components` | `.agents/skills/next-cache-components/SKILL.md` |

### 🗄️ Data & Backend

| Task | Skill | Path |
|------|-------|------|
| TanStack Query | `tanstack-query` | `.agents/skills/tanstack-query/SKILL.md` |
| Drizzle ORM | `drizzle-orm` | `.agents/skills/drizzle-orm/SKILL.md` |
| Application logging | `application-logging` | `.agents/skills/application-logging/SKILL.md` |
| Cron / scheduled tasks | `cron-scheduling` | `.agents/skills/cron-scheduling/SKILL.md` |
| Plex Media Server integration | `plex` | `.agents/skills/plex/SKILL.md` |

### 🐳 Infrastructure

| Task | Skill | Path |
|------|-------|------|
| Docker containerization | `docker-expert` | `.agents/skills/docker-expert/SKILL.md` |
| Multi-stage Dockerfiles | `multi-stage-dockerfile` | `.agents/skills/multi-stage-dockerfile/SKILL.md` |

### 🔍 Quality & Testing

| Task | Skill | Path |
|------|-------|------|
| Debugging bugs / unexpected behavior | `systematic-debugging` | `.agents/skills/systematic-debugging/SKILL.md` |
| Test-driven development | `test-driven-development` | `.agents/skills/test-driven-development/SKILL.md` |
| Requesting a code review | `requesting-code-review` | `.agents/skills/requesting-code-review/SKILL.md` |
| Receiving code review feedback | `receiving-code-review` | `.agents/skills/receiving-code-review/SKILL.md` |
| Verifying work before claiming completion | `verification-before-completion` | `.agents/skills/verification-before-completion/SKILL.md` |
| Finishing / merging a development branch | `finishing-a-development-branch` | `.agents/skills/finishing-a-development-branch/SKILL.md` |

### 🛠️ Agent & Skills Meta

| Task | Skill | Path |
|------|-------|------|
| VS Code agent customization files | `agent-customization` | `.agents/skills/agent-customization/SKILL.md` |
| Creating or editing skills | `writing-skills` | `.agents/skills/writing-skills/SKILL.md` |
| Establishing skill workflows at session start | `using-superpowers` | `.agents/skills/using-superpowers/SKILL.md` |
| Find a skill for any other task | `find-skills` | `.agents/skills/find-skills/SKILL.md` |
