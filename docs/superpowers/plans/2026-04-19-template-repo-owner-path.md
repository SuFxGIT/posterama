# Template Repo Owner-Namespaced Path Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix `deriveDirName` to return `owner/reponame` (two segments) instead of just `reponame`, update the template loader's regex and scanner to support the new 4-segment ID format, and fix the badge label in the templates page.

**Architecture:** Pure refactor of two library files (`lib/template-repos.ts`, `lib/template-loader.ts`) and one UI component (`app/templates/page.tsx`). No DB migration. Tests in `lib/__tests__/template-repos.test.ts` and `lib/__tests__/template-loader.test.ts` are updated alongside the implementation.

**Tech Stack:** TypeScript 5 strict, Node.js `fs`, `simple-git`, vitest

---

## File Map

| File | Change |
|------|--------|
| `lib/template-repos.ts` | `deriveDirName` returns 2 segments; `syncTemplateRepo` mkdirs owner dir before clone |
| `lib/template-loader.ts` | `TEMPLATE_ID_REGEX` extended to 4 segments; `listTemplates()` repos branch scans 3 levels |
| `app/templates/page.tsx` | Badge label fixed from `split("/")[1]` to `slice(1,3).join("/")` |
| `lib/__tests__/template-repos.test.ts` | Update expectations + add new test cases |
| `lib/__tests__/template-loader.test.ts` | Update regex + listTemplates tests for new ID format |

---

### Task 1: Update `deriveDirName` tests

**Skills:** none

**Files:**
- Modify: `lib/__tests__/template-repos.test.ts`

Update existing expectations and add new test cases for the 2-segment output. No implementation yet.

- [ ] **Step 1: Replace the `deriveDirName` describe block**

In `lib/__tests__/template-repos.test.ts`, replace the entire `describe("deriveDirName", ...)` block (lines 39–57) with:

```typescript
describe("deriveDirName", () => {
  it("returns owner/repo from a standard HTTPS URL", () => {
    expect(deriveDirName("https://github.com/Alice/dark-theme")).toBe("alice/dark-theme")
  })
  it("strips .git suffix from the repo segment", () => {
    expect(deriveDirName("https://github.com/Alice/dark-theme.git")).toBe("alice/dark-theme")
  })
  it("strips trailing slashes", () => {
    expect(deriveDirName("https://github.com/Alice/dark-theme/")).toBe("alice/dark-theme")
  })
  it("lowercases both segments", () => {
    expect(deriveDirName("https://github.com/MyOrg/MyTemplates")).toBe("myorg/mytemplates")
  })
  it("normalises SSH colon-style URLs", () => {
    expect(deriveDirName("git@github.com:Alsharad/poster-templates.git")).toBe("alsharad/poster-templates")
  })
  it("returns empty string when URL has only one path segment after host", () => {
    expect(deriveDirName("https://github.com/only-repo")).toBe("")
  })
  it("returns empty string for a bare host URL", () => {
    expect(deriveDirName("https://github.com/")).toBe("")
  })
  it("strips query strings before processing", () => {
    expect(deriveDirName("https://github.com/Alice/dark-theme?tab=readme")).toBe("alice/dark-theme")
  })
  it("strips fragments before processing", () => {
    expect(deriveDirName("https://github.com/Alice/dark-theme#readme")).toBe("alice/dark-theme")
  })
})
```

- [ ] **Step 2: Replace the `deriveUniqueDirName` describe block**

Replace the existing `describe("deriveUniqueDirName", ...)` block (lines 62–73) with:

```typescript
describe("deriveUniqueDirName", () => {
  it("returns base name when no collision", () => {
    expect(deriveUniqueDirName("https://github.com/alice/repo", [])).toBe("alice/repo")
  })
  it("appends -2 on first collision (suffix on repo segment, not owner)", () => {
    expect(deriveUniqueDirName("https://github.com/alice/repo", ["alice/repo"])).toBe("alice/repo-2")
  })
  it("increments until unique", () => {
    expect(
      deriveUniqueDirName("https://github.com/alice/repo", ["alice/repo", "alice/repo-2", "alice/repo-3"])
    ).toBe("alice/repo-4")
  })
})
```

- [ ] **Step 3: Run the new tests — expect failures**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/template-repos.test.ts 2>&1 | tail -30
```

Expected: multiple FAIL — `deriveDirName` still returns single segment.

- [ ] **Step 4: Commit failing tests**

```bash
git add lib/__tests__/template-repos.test.ts
git commit -m "test(template-repos): update deriveDirName/deriveUniqueDirName for owner/repo format"
```

---

### Task 2: Implement `deriveDirName` and `deriveUniqueDirName`

**Skills:** none

**Files:**
- Modify: `lib/template-repos.ts`

Replace the two helper functions only. Do not touch DB helpers or git operations yet.

- [ ] **Step 1: Replace `deriveDirName` and `deriveUniqueDirName`**

In `lib/template-repos.ts`, replace lines 15–32 (the two exported functions) with:

```typescript
export function deriveDirName(url: string): string {
  // Normalise SSH colon-style: git@github.com:owner/repo.git → https://github.com/owner/repo.git
  let normalised = url.replace(/^git@([^:]+):/, "https://$1/")
  // Strip query string and fragment
  normalised = normalised.split("?")[0]!.split("#")[0]!
  // Strip trailing slashes
  normalised = normalised.replace(/\/+$/, "")
  // Remove scheme (https://, git://, ssh://, etc.)
  const withoutScheme = normalised.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
  // Split into segments, drop the host (index 0), keep path segments
  const segments = withoutScheme.split("/").filter(Boolean).slice(1)
  if (segments.length < 2) return ""
  const owner = segments.at(-2)!
  const repo = segments.at(-1)!.replace(/\.git$/, "")
  const sanitize = (s: string) =>
    s.toLowerCase().replace(/[^\w-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "")
  const ownerClean = sanitize(owner)
  const repoClean = sanitize(repo)
  if (!ownerClean || !repoClean) return ""
  return `${ownerClean}/${repoClean}`
}

export function deriveUniqueDirName(url: string, existingDirNames: string[]): string {
  const base = deriveDirName(url)
  if (!existingDirNames.includes(base)) return base
  // Split at last "/" to append suffix to repo segment only: "alice/repo-2"
  const slashIdx = base.lastIndexOf("/")
  const ownerPart = base.slice(0, slashIdx + 1)   // "alice/"
  const repoPart  = base.slice(slashIdx + 1)       // "repo"
  let counter = 2
  while (existingDirNames.includes(`${ownerPart}${repoPart}-${counter}`)) counter++
  return `${ownerPart}${repoPart}-${counter}`
}
```

- [ ] **Step 2: Run template-repos tests — expect pass**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/template-repos.test.ts 2>&1 | tail -20
```

Expected: all PASS.

- [ ] **Step 3: Run full test suite — expect no regressions**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run 2>&1 | tail -20
```

Expected: same pass count as before (165 tests); the `deriveUniqueDirName` tests may now fail in `template-repos.test.ts` — those are the only expected failures since the old tests expected single-segment output. All other suites green.

- [ ] **Step 4: Commit**

```bash
git add lib/template-repos.ts
git commit -m "feat(template-repos): deriveDirName returns owner/repo two-segment format"
```

---

### Task 3: Add `mkdirSync` for owner dir in `syncTemplateRepo`

**Skills:** none

**Files:**
- Modify: `lib/template-repos.ts`

`repoDir` is now `repos/alsharad/poster-templates` — the parent `repos/alsharad/` must be created before `git.clone` is called.

- [ ] **Step 1: Add `mkdirSync` import**

In `lib/template-repos.ts`, update the `fs` import on line 2 from:

```typescript
import { existsSync, rmSync } from "fs"
```

to:

```typescript
import { existsSync, mkdirSync, rmSync } from "fs"
```

- [ ] **Step 2: Add `dirname` import**

Update the `path` import on line 1 from:

```typescript
import { join } from "path"
```

to:

```typescript
import { dirname, join } from "path"
```

- [ ] **Step 3: Add `mkdirSync` call before clone**

In `syncTemplateRepo`, locate the clone branch (currently `if (!existsSync(repoDir)) {`). Add one line before `git.clone`:

```typescript
export async function syncTemplateRepo(repo: TemplateRepo): Promise<void> {
  const repoDir = join(TEMPLATES_REPOS_DIR, repo.dirName)
  try {
    if (!existsSync(repoDir)) {
      mkdirSync(dirname(repoDir), { recursive: true })
      const git = simpleGit()
      await git.clone(repo.url, repoDir, ["--depth", "1"])
    } else {
```

- [ ] **Step 4: Run full test suite — expect all pass**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run 2>&1 | tail -20
```

Expected: all passing (no new failures introduced — `syncTemplateRepo` path is integration-only).

- [ ] **Step 5: Commit**

```bash
git add lib/template-repos.ts
git commit -m "feat(template-repos): mkdirSync owner dir before clone"
```

---

### Task 4: Update `TEMPLATE_ID_REGEX` tests

**Skills:** none

**Files:**
- Modify: `lib/__tests__/template-loader.test.ts`

Update the regex test suite before touching the implementation.

- [ ] **Step 1: Replace the `TEMPLATE_ID_REGEX` describe block**

In `lib/__tests__/template-loader.test.ts`, replace the entire `describe("TEMPLATE_ID_REGEX", ...)` block (lines 37–57) with:

```typescript
describe("TEMPLATE_ID_REGEX", () => {
  it("accepts local/<name>", () => {
    expect(TEMPLATE_ID_REGEX.test("local/my-template")).toBe(true)
  })
  it("accepts repos/<owner>/<reponame> (single-template repo)", () => {
    expect(TEMPLATE_ID_REGEX.test("repos/alice/dark-theme")).toBe(true)
  })
  it("accepts repos/<owner>/<reponame>/<template> (multi-template repo)", () => {
    expect(TEMPLATE_ID_REGEX.test("repos/alice/dark-theme/DarkMatte")).toBe(true)
  })
  it("rejects bare name without prefix", () => {
    expect(TEMPLATE_ID_REGEX.test("my-template")).toBe(false)
  })
  it("rejects five-segment repos path", () => {
    expect(TEMPLATE_ID_REGEX.test("repos/a/b/c/d")).toBe(false)
  })
  it("rejects path traversal", () => {
    expect(TEMPLATE_ID_REGEX.test("local/../etc/passwd")).toBe(false)
  })
  it("rejects local with two sub-segments", () => {
    expect(TEMPLATE_ID_REGEX.test("local/a/b")).toBe(false)
  })
  it("rejects repos with only owner segment", () => {
    expect(TEMPLATE_ID_REGEX.test("repos/alice")).toBe(false)
  })
})
```

- [ ] **Step 2: Update `listTemplates` mock tests**

In the `listTemplates` describe block, update the `"returns entry for local single-template"` test — it currently mocks `repos` as non-existent so IDs don't change. Add a new test for a multi-template repo scan:

```typescript
it("returns entries for repos multi-template repo", async () => {
  // repos/ exists; has one owner dir (alice) with one repo dir (dark-theme)
  // dark-theme has no root template.yml, but a sub-template DarkMatte/template.yml
  vi.mocked(fs.existsSync).mockImplementation((p) => {
    if (p === "/config/templates/local") return false
    if (p === "/config/templates/repos") return true
    if (String(p) === "/config/templates/repos/alice/dark-theme/template.yml") return false
    if (String(p) === "/config/templates/repos/alice/dark-theme/DarkMatte/template.yml") return true
    return false
  })
  vi.mocked(fs.readdirSync)
    // owner dirs
    .mockReturnValueOnce([{ name: "alice", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0]])
    // repo dirs under alice/
    .mockReturnValueOnce([{ name: "dark-theme", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0]])
    // template dirs under dark-theme/
    .mockReturnValueOnce([{ name: "DarkMatte", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0]])
  vi.mocked(readFile).mockResolvedValueOnce("")
  vi.mocked(loadYaml).mockReturnValueOnce({ name: "Dark Matte", steps: [] })

  const result = await listTemplates()
  expect(result).toHaveLength(1)
  expect(result[0]?.id).toBe("repos/alice/dark-theme/DarkMatte")
  expect(result[0]?.name).toBe("Dark Matte")
})
```

Also add a test for a single-template repo (root `template.yml`):

```typescript
it("returns entry for repos single-template repo", async () => {
  vi.mocked(fs.existsSync).mockImplementation((p) => {
    if (p === "/config/templates/local") return false
    if (p === "/config/templates/repos") return true
    if (String(p) === "/config/templates/repos/alice/solo-theme/template.yml") return true
    return false
  })
  vi.mocked(fs.readdirSync)
    // owner dirs
    .mockReturnValueOnce([{ name: "alice", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0]])
    // repo dirs under alice/
    .mockReturnValueOnce([{ name: "solo-theme", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0]])
  vi.mocked(readFile).mockResolvedValueOnce("")
  vi.mocked(loadYaml).mockReturnValueOnce({ name: "Solo Theme", steps: [] })

  const result = await listTemplates()
  expect(result).toHaveLength(1)
  expect(result[0]?.id).toBe("repos/alice/solo-theme")
  expect(result[0]?.name).toBe("Solo Theme")
})
```

- [ ] **Step 3: Run template-loader tests — expect failures on new tests**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/template-loader.test.ts 2>&1 | tail -30
```

Expected: new multi-template and single-template repo tests FAIL; existing tests may still pass.

- [ ] **Step 4: Commit failing tests**

```bash
git add lib/__tests__/template-loader.test.ts
git commit -m "test(template-loader): update TEMPLATE_ID_REGEX and listTemplates for owner/repo format"
```

---

### Task 5: Update `TEMPLATE_ID_REGEX` and `listTemplates` implementation

**Skills:** none

**Files:**
- Modify: `lib/template-loader.ts`

- [ ] **Step 1: Update `TEMPLATE_ID_REGEX`**

In `lib/template-loader.ts`, replace line 10:

```typescript
export const TEMPLATE_ID_REGEX = /^(local\/[\w-]+|repos\/[\w-]+(\/[\w-]+)?)$/
```

with:

```typescript
export const TEMPLATE_ID_REGEX = /^(local\/[\w-]+|repos\/[\w-]+\/[\w-]+(\/[\w-]+)?)$/
```

This allows:
- `repos/<owner>/<reponame>` (3 segments — single-template repo)
- `repos/<owner>/<reponame>/<template>` (4 segments — multi-template repo)

The old `repos/<name>` (2 segments) is now rejected — no existing data uses it since the feature is pre-production.

- [ ] **Step 2: Rewrite the repos branch of `listTemplates`**

In `lib/template-loader.ts`, replace the entire `for (const [prefix, dir] of roots)` loop body (lines 70–112, inside the loop) with:

```typescript
  for (const [prefix, dir] of roots) {
    if (!existsSync(dir)) continue

    let level1Dirs: string[]
    try {
      level1Dirs = (readdirSync(dir, { withFileTypes: true }) as Dirent[])
        .filter((e) => e.isDirectory() && !e.name.startsWith("."))
        .map((e) => e.name)
    } catch {
      continue
    }

    if (prefix === "local") {
      // local/<name>/template.yml
      for (const name of level1Dirs) {
        const id = `local/${name}`
        const ymlPath = join(dir, name, "template.yml")
        if (!existsSync(ymlPath)) continue
        try {
          const t = await loadTemplate(id)
          entries.push({ id, name: t.name, description: t.description, version: t.version, author: t.author, stepCount: t.stepCount })
        } catch (err) {
          logger.warn({ err, id }, "Failed to load template")
          entries.push({ id, name: id, error: err instanceof Error ? err.message : String(err) })
        }
      }
    } else {
      // repos/<owner>/<reponame>/[<template>/]template.yml
      for (const ownerName of level1Dirs) {
        const ownerPath = join(dir, ownerName)
        let repoDirs: string[]
        try {
          repoDirs = (readdirSync(ownerPath, { withFileTypes: true }) as Dirent[])
            .filter((e) => e.isDirectory() && !e.name.startsWith("."))
            .map((e) => e.name)
        } catch {
          continue
        }

        for (const repoName of repoDirs) {
          const repoPath = join(ownerPath, repoName)
          const rootYml = join(repoPath, "template.yml")

          if (existsSync(rootYml)) {
            // Single-template repo: id = repos/<owner>/<reponame>
            const id = `repos/${ownerName}/${repoName}`
            try {
              const t = await loadTemplate(id)
              entries.push({ id, name: t.name, description: t.description, version: t.version, author: t.author, stepCount: t.stepCount })
            } catch (err) {
              logger.warn({ err, id }, "Failed to load template")
              entries.push({ id, name: id, error: err instanceof Error ? err.message : String(err) })
            }
          } else {
            // Multi-template repo — scan one level deeper
            let templateDirs: string[]
            try {
              templateDirs = (readdirSync(repoPath, { withFileTypes: true }) as Dirent[])
                .filter((e) => e.isDirectory() && !e.name.startsWith("."))
                .map((e) => e.name)
            } catch {
              continue
            }
            for (const tName of templateDirs) {
              const tYml = join(repoPath, tName, "template.yml")
              if (!existsSync(tYml)) continue
              const id = `repos/${ownerName}/${repoName}/${tName}`
              try {
                const t = await loadTemplate(id)
                entries.push({ id, name: t.name, description: t.description, version: t.version, author: t.author, stepCount: t.stepCount })
              } catch (err) {
                logger.warn({ err, id }, "Failed to load template")
                entries.push({ id, name: id, error: err instanceof Error ? err.message : String(err) })
              }
            }
          }
        }
      }
    }
  }
```

- [ ] **Step 3: Run template-loader tests — expect all pass**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/template-loader.test.ts 2>&1 | tail -30
```

Expected: all PASS.

- [ ] **Step 4: Run full test suite — expect all pass**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run 2>&1 | tail -20
```

Expected: all passing.

- [ ] **Step 5: Commit**

```bash
git add lib/template-loader.ts
git commit -m "feat(template-loader): owner-namespaced repo IDs (4-segment format)"
```

---

### Task 6: Fix repo badge label in templates page

**Skills:** none

**Files:**
- Modify: `app/templates/page.tsx`

- [ ] **Step 1: Fix the `repoDir` derivation**

In `app/templates/page.tsx`, find this line (approximately line 87):

```typescript
  const repoDir = isLocal ? null : template.id.split("/")[1] ?? null
```

Replace with:

```typescript
  const repoDir = isLocal ? null : (template.id.split("/").slice(1, 3).join("/") || null)
```

This shows `"alice/dark-theme"` instead of just `"alice"` for both single-template repos (`repos/alice/dark-theme` → slice gives `["alice","dark-theme"]`) and multi-template repos (`repos/alice/dark-theme/DarkMatte` → slice still gives `["alice","dark-theme"]`).

- [ ] **Step 2: Typecheck**

```bash
cd /mnt/user/projects/git/posterama && npx tsc --noEmit 2>&1 | tail -20
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add app/templates/page.tsx
git commit -m "fix(templates): show owner/repo in badge instead of just owner"
```

---

### Task 7: Final verification

**Skills:** `verification-before-completion`

**Files:** none modified

- [ ] **Step 1: Run full test suite**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run 2>&1 | tail -20
```

Expected: all tests pass (at minimum 165 tests).

- [ ] **Step 2: Typecheck**

```bash
cd /mnt/user/projects/git/posterama && npx tsc --noEmit 2>&1
```

Expected: no errors.

- [ ] **Step 3: Lint**

```bash
cd /mnt/user/projects/git/posterama && npx eslint . --max-warnings=0 2>&1 | tail -20
```

Expected: no errors or warnings.

- [ ] **Step 4: Confirm git log**

```bash
cd /mnt/user/projects/git/posterama && git log --oneline -8
```

Expected: 6 commits from this feature visible in log.
