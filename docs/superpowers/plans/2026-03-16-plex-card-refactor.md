# Plex Card Refactor Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move `plex-recently-added` out of `SyncCard` into its own `PlexCard`, and eliminate duplicated card-chrome markup by extracting a shared `TaskCard` wrapper.

**Architecture:** Single-file change to `app/schedule/page.tsx`. Extract a local `TaskCard` component (icon + title + Separator + children), refactor `SyncCard` and `ClearThumbnailsCard` to use it, add a new `PlexCard` using it. Page renders Metadata → Plex → Image Cache.

**Tech Stack:** Next.js 16 App Router, TypeScript, shadcn/ui (radix-lyra preset), Tailwind v4, lucide-react

**Spec:** `docs/superpowers/specs/2026-03-16-plex-card-refactor-design.md`

---

## File Map

| File | Action |
|------|--------|
| `app/schedule/page.tsx` | Modify — all changes live here |

---

### Task 1: Add `Tv` icon import

**Skills:** `shadcn`

**Files:**
- Modify: `app/schedule/page.tsx` (import line ~L5)

- [ ] **Step 1: Load skills** — Read the `shadcn` skill in full before proceeding.

- [ ] **Step 2: Add `Tv` to the lucide-react import**

  In `app/schedule/page.tsx`, find the existing lucide-react import:
  ```tsx
  import { Image as ImageIcon, Play, RefreshCw, RotateCcw, Rss, Tag, Trash2, X } from "lucide-react"
  ```
  Add `Tv` to the list (keep alphabetical order — insert between `Tag` and `Trash2`):
  ```tsx
  import { Image as ImageIcon, Play, RefreshCw, RotateCcw, Rss, Tag, Trash2, Tv, X } from "lucide-react"
  ```

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 4: Commit**

  ```
  git add app/schedule/page.tsx
  git commit -m "chore: add Tv icon import for PlexCard"
  ```

---

### Task 2: Extract `TaskCard` component

**Skills:** `shadcn`

**Files:**
- Modify: `app/schedule/page.tsx` (after `CacheStatsRow`, before `SyncCard` — ~L230)

- [ ] **Step 1: Load skills** — Read the `shadcn` skill in full before proceeding.
  *(Skip if already read in Task 1.)*

- [ ] **Step 2: Insert `TaskCard` component**

  Add the following immediately before the `// ---------- SyncCard` comment block:

  ```tsx
  // ---------- TaskCard (shared card chrome) ----------

  function TaskCard({
    icon: Icon,
    title,
    children,
  }: {
    icon: React.ElementType
    title: string
    children: React.ReactNode
  }) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Icon className="size-4" aria-hidden="true" />
            {title}
          </CardTitle>
        </CardHeader>
        <Separator />
        <CardContent>
          <div className="flex flex-col gap-6">
            {children}
          </div>
        </CardContent>
      </Card>
    )
  }
  ```

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 4: Commit**

  ```
  git add app/schedule/page.tsx
  git commit -m "refactor: extract TaskCard shared card chrome"
  ```

---

### Task 3: Refactor `SyncCard` to use `TaskCard`, remove `plexWatcherTask`

**Skills:** `shadcn`

**Files:**
- Modify: `app/schedule/page.tsx` (`SyncCard` component, ~L250–L340)

- [ ] **Step 1: Load skills** — Read the `shadcn` skill in full before proceeding.
  *(Skip if already read.)*

- [ ] **Step 2: Remove `plexWatcherTask` from `SyncCardProps`**

  In the `SyncCardProps` type, delete the `plexWatcherTask` line:
  ```tsx
  // Remove:
  plexWatcherTask: ScheduledTaskResponse | undefined
  ```

- [ ] **Step 3: Remove `plexWatcherTask` from the `SyncCard` function signature**

  In the destructured parameters of `function SyncCard(...)`, remove `plexWatcherTask`.

- [ ] **Step 4: Replace the `SyncCard` return value**

  Replace the entire `return (...)` block in `SyncCard` — which currently opens with `<Card>` — so it uses `TaskCard` instead:

  ```tsx
  return (
    <TaskCard icon={Tag} title="Metadata">
      <TaskSection
        task={syncTask}
        icon={RefreshCw}
        description={SYNC_DESCRIPTIONS["library-sync"]!}
        isCancelling={isCancelling && cancelVariables === syncTask.id}
        onRun={onRun}
        onCancel={onCancel}
        onPatch={onPatch}
      />
      <Separator />
      <TaskSection
        task={resyncTask}
        icon={RotateCcw}
        description={SYNC_DESCRIPTIONS["library-resync"]!}
        isCancelling={isCancelling && cancelVariables === resyncTask.id}
        onRun={onRun}
        onCancel={onCancel}
        onPatch={onPatch}
      />
      {tmdbCache && (
        <>
          <Separator />
          <CacheStatsRow
            stat={tmdbCache}
            onFlush={onFlushTmdb}
            isFlushing={isFlushingTmdb}
          />
        </>
      )}
    </TaskCard>
  )
  ```

  Note: The `plexWatcherTask` conditional block (`{plexWatcherTask && (...)}`) is deleted entirely. The `Card`, `CardHeader`, `CardTitle`, and `CardContent` imports are still used by `TaskCard` so leave them in place.

- [ ] **Step 5: Remove `plexWatcherTask` from the `SyncCard` call site in `SchedulePage`**

  In the JSX of `SchedulePage`, remove the `plexWatcherTask` prop from the `<SyncCard ...>` call:
  ```tsx
  // Remove this line:
  plexWatcherTask={plexWatcherTask}
  ```

- [ ] **Step 6: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 7: Commit**

  ```
  git add app/schedule/page.tsx
  git commit -m "refactor: migrate SyncCard to TaskCard, remove plexWatcherTask prop"
  ```

---

### Task 4: Refactor `ClearThumbnailsCard` to use `TaskCard`

**Skills:** `shadcn`

**Files:**
- Modify: `app/schedule/page.tsx` (`ClearThumbnailsCard` component, ~L345–L390)

- [ ] **Step 1: Load skills** — Read the `shadcn` skill in full before proceeding.
  *(Skip if already read.)*

- [ ] **Step 2: Replace the `ClearThumbnailsCard` return value**

  Replace the entire `return (...)` block — which currently opens with `<Card>` — so it uses `TaskCard`:

  ```tsx
  return (
    <TaskCard icon={ImageIcon} title="Image Cache">
      <TaskSection
        task={task}
        icon={Trash2}
        description="Delete all cached WebP thumbnails. They will be regenerated automatically on next view."
        isCancelling={isCancelling}
        onRun={onRun}
        onCancel={onCancel}
        onPatch={onPatch}
      />
    </TaskCard>
  )
  ```

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 4: Commit**

  ```
  git add app/schedule/page.tsx
  git commit -m "refactor: migrate ClearThumbnailsCard to TaskCard"
  ```

---

### Task 5: Add `PlexCard` and update page render

**Skills:** `shadcn`

**Files:**
- Modify: `app/schedule/page.tsx` (add `PlexCard` after `SyncCard`; update `SchedulePage` render and `SyncCard` call site)

- [ ] **Step 1: Load skills** — Read the `shadcn` skill in full before proceeding.
  *(Skip if already read.)*

- [ ] **Step 2: Add `PlexCard` component**

  Insert the following immediately before the `// ---------- ClearThumbnailsCard` comment:

  ```tsx
  // ---------- PlexCard ----------

  function PlexCard({
    task,
    isCancelling,
    onRun,
    onCancel,
    onPatch,
  }: {
    task: ScheduledTaskResponse
    isCancelling: boolean
    onRun: (id: string) => void
    onCancel: (id: string) => void
    onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string }) => void
  }) {
    return (
      <TaskCard icon={Tv} title="Plex">
        <TaskSection
          task={task}
          icon={Rss}
          description={SYNC_DESCRIPTIONS["plex-recently-added"]!}
          isCancelling={isCancelling}
          onRun={onRun}
          onCancel={onCancel}
          onPatch={onPatch}
        />
      </TaskCard>
    )
  }
  ```

- [ ] **Step 3: Add `PlexCard` to the page render**

  After `</SyncCard>` (or `)}` closing the `syncTask && resyncTask` guard) and before `{clearTask && ...}`, add:

  ```tsx
  {plexWatcherTask && (
    <PlexCard
      task={plexWatcherTask}
      isCancelling={cancelMutation.isPending && cancelMutation.variables === plexWatcherTask.id}
      onRun={(id) => runNowMutation.mutate(id)}
      onCancel={(id) => cancelMutation.mutate(id)}
      onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
    />
  )}
  ```

- [ ] **Step 4: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 5: Run lint**

  ```bash
  npm run lint
  ```
  Expected: no errors.

- [ ] **Step 6: Commit**

  ```
  git add app/schedule/page.tsx
  git commit -m "feat: add PlexCard with plex-recently-added task"
  ```

---

### Task 6: Visual verification

**Skills:** none

**Files:** none

- [ ] **Step 1: Start the dev server and open the Tasks page**

  Navigate to `http://localhost:5174/schedule`. Verify:
  - **Metadata** card shows Library Quick Sync + Library Re-Sync + TMDB cache stats (no Plex section).
  - **Plex** card appears between Metadata and Image Cache, containing only "Plex Recently Added".
  - **Image Cache** card is unchanged.
  - All schedule selectors, Run Now buttons, and cancel flows work as before.

- [ ] **Step 2: Confirm no Plex section in Metadata card**

  If `plex-recently-added` is enabled/configured, confirm it no longer appears inside the Metadata card.

- [ ] **Step 3: Final commit**

  If any cosmetic fixes were needed during verification, commit them:
  ```
  git add app/schedule/page.tsx
  git commit -m "fix: visual corrections after PlexCard extraction"
  ```
