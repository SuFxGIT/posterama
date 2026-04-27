# Git Safe Directory Fix — Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix `fatal: detected dubious ownership` when pulling template repos from volume-mounted paths by setting `safe.directory = *` in system git config inside both Docker images, and reverting the wrong-layer inline workaround.

**Architecture:** Two Dockerfile edits (one line each) + one revert in `lib/template-repos.ts`. No schema changes, no tests to write — the fix is infrastructure-level.

**Tech Stack:** Docker, git, simple-git

---

## Files Changed

| File | Change |
|------|--------|
| `Dockerfile` | Add `RUN git config --system --add safe.directory '*'` after apt-get in runner stage |
| `Dockerfile.dev` | Add `RUN git config --system --add safe.directory '*'` after apt-get |
| `lib/template-repos.ts` | Revert `75587e7`: restore `simpleGit(repoDir)`, remove added comment |

---

### Task 1: Add safe.directory to prod Dockerfile

**Skills:** none

**Files:**
- Modify: `Dockerfile` (runner stage, after the apt-get block)

- [ ] **Step 1: Add the git config line**

In `Dockerfile`, after the `apt-get` block (which installs git) and **before** the `USER 99` directive, add:

```dockerfile
# Allow git to operate on volume-mounted directories regardless of UID mismatch.
# safe.directory=* is correct for a container that only clones trusted repos.
RUN git config --system --add safe.directory '*'
```

The runner stage currently reads:

```dockerfile
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
      imagemagick \
      git \
      ca-certificates && \
    rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
```

Insert between the `apt-get` block and the `ENV` block:

```dockerfile
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
      imagemagick \
      git \
      ca-certificates && \
    rm -rf /var/lib/apt/lists/*

# Allow git to operate on volume-mounted directories regardless of UID mismatch.
# safe.directory=* is correct for a container that only clones trusted repos.
RUN git config --system --add safe.directory '*'

ENV NODE_ENV=production \
```

- [ ] **Step 2: Commit**

```bash
git add Dockerfile
git commit -m "fix: set git safe.directory=* in prod image to allow volume-mounted repo pulls"
```

---

### Task 2: Add safe.directory to dev Dockerfile

**Skills:** none

**Files:**
- Modify: `Dockerfile.dev`

- [ ] **Step 1: Add the git config line**

`Dockerfile.dev` currently reads:

```dockerfile
RUN apt-get update && apt-get install -y --no-install-recommends imagemagick git ca-certificates && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
```

Insert between the `apt-get` line and `COPY`:

```dockerfile
RUN apt-get update && apt-get install -y --no-install-recommends imagemagick git ca-certificates && rm -rf /var/lib/apt/lists/*

# Allow git to operate on volume-mounted directories regardless of UID mismatch.
RUN git config --system --add safe.directory '*'

COPY package*.json ./
```

- [ ] **Step 2: Commit**

```bash
git add Dockerfile.dev
git commit -m "fix: set git safe.directory=* in dev image to allow volume-mounted repo pulls"
```

---

### Task 3: Revert inline workaround in lib/template-repos.ts

**Skills:** none

**Files:**
- Modify: `lib/template-repos.ts`

- [ ] **Step 1: Restore simpleGit(repoDir) call**

Commit `75587e7` changed the pull path in `syncTemplateRepo` to:

```ts
      // Pass safe.directory so git accepts the repo even when the directory
      // owner differs from the running process (common with volume mounts in Docker).
      const git = simpleGit({ baseDir: repoDir, config: [`safe.directory=${repoDir}`] })
      // Fetch first, then hard-reset to origin so any local edits are discarded.
```

Revert to the clean form (remove the comment and restore the simple call):

```ts
      const git = simpleGit(repoDir)
      // Fetch first, then hard-reset to origin so any local edits are discarded.
```

- [ ] **Step 2: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 3: Run tests**

```bash
npx vitest run
```

Expected: all tests pass (250/250).

- [ ] **Step 4: Commit**

```bash
git add lib/template-repos.ts
git commit -m "revert: remove per-call safe.directory workaround, now handled at Dockerfile level"
```
