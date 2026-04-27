# Git Safe Directory Fix — Design Spec

**Date:** 2026-04-27

---

## Problem

Git 2.35.2+ raises `fatal: detected dubious ownership` when the process UID
does not match the owner UID of the repository directory. In both the dev and
prod Docker images the `/config` volume is mounted from the host, so the host
user's UID commonly differs from the container process UID (root in dev, UID 99
in prod). Every `simpleGit` pull on a pre-existing volume-mounted repo fails with this error. Clone is unaffected because git creates the directory and immediately owns it.

---

## Root Cause

Infrastructure-level: the container's git process and the host volume owner have
different UIDs. This is a container environment concern, not application logic.

---

## Fix

Add one line to each Dockerfile that sets `safe.directory = *` in the
system-level git config (`/etc/gitconfig`). This tells git to trust all
directories regardless of ownership — correct behaviour for a container whose
only git operations are against trusted repos cloned by the app itself.

```dockerfile
RUN git config --system --add safe.directory '*'
```

- **`Dockerfile`** (prod, runner stage): add immediately after the `apt-get`
  install step that installs git, **before** the `USER 99` directive.
  `git config --system` writes to `/etc/gitconfig` and requires root — it must
  run while the image is still building as root.
- **`Dockerfile.dev`**: add after the `apt-get` install step. The dev image has
  no `USER` directive so it runs as root throughout.

---

## Revert Inline Code Change

Commit `75587e7` added a per-call workaround in `lib/template-repos.ts`:

```ts
const git = simpleGit({ baseDir: repoDir, config: [`safe.directory=${repoDir}`] })
```

This is the wrong layer (application code for an infrastructure concern) and
only covered the pull path. It must be reverted:

```ts
const git = simpleGit(repoDir)
```

The comment added alongside it is also removed.

---

## Why Not the Code Approach

- Only covers paths explicitly annotated — future `simpleGit` calls need the
  same treatment or the bug silently re-appears.
- Passes a git config flag as application logic, mixing concerns.
- `safe.directory = *` in a container is standard practice; the container only
  ever runs trusted code and clones trusted repos.

---

## Security

`safe.directory = *` applies only inside the container filesystem. The
container does not expose git to external input and does not run git on
arbitrary user-supplied paths. The risk surface is the same as running git
normally inside a container, which is the existing behaviour.

---

## Testing

- Build both images and confirm the `git config --system --list` output
  includes `safe.directory=*`.
- Trigger a template-repo sync on a collection with a volume-mounted repo and
  confirm no `dubious ownership` error in the logs.
- `npm run typecheck && npx vitest run` — no regressions (the revert is a
  trivial one-liner change).

---

## Files Changed

| File | Change |
|------|--------|
| `Dockerfile` | Add `RUN git config --system --add safe.directory '*'` in runner stage |
| `Dockerfile.dev` | Add `RUN git config --system --add safe.directory '*'` |
| `lib/template-repos.ts` | Revert `75587e7`: restore `simpleGit(repoDir)`, remove added comment |
