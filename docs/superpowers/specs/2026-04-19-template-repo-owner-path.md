# Template Repo Owner-Namespaced Path — Design Spec

## 1. Problem

`deriveDirName` currently extracts only the last URL path segment as the `dirName`
(e.g. `https://github.com/Alsharad/poster-templates` → `"poster-templates"`).
This discards the owner, meaning two repos from different authors with the same
name would collide on disk and in the DB.

---

## 2. Solution

Use `owner/reponame` as the `dirName` — the last two non-empty path segments of
the URL (with `.git` stripped from the repo segment). This matches GitHub's natural
namespace and makes collisions impossible for repos that differ by owner.

### Examples

| URL | Old dirName | New dirName |
|-----|-------------|-------------|
| `https://github.com/Alsharad/poster-templates` | `poster-templates` | `alsharad/poster-templates` |
| `https://github.com/Alice/dark-theme.git` | `dark-theme` | `alice/dark-theme` |
| `https://gitlab.com/myorg/mygroup/templates` | `templates` | `mygroup/templates` |

`deriveUniqueDirName` appends `-2`, `-3` etc. to the **repo segment** of `owner/reponame`,
producing `"owner/repo-2"`, `"owner/repo-3"` etc. (not `"owner-2/repo"`). Since
`dirname("owner/repo-2") === "owner"`, the `mkdirSync` owner-dir step in `syncTemplateRepo`
still creates the correct parent directory. This is only an edge case — identical
`owner/reponame` from two different malformed URLs.

---

## 3. Disk Layout

```
/config/templates/repos/
  alsharad/
    poster-templates/        ← git repo root (.git lives here)
      DarkMatte/
        template.yml
        resources/
```

The `syncTemplateRepo` function must create the parent directory
(`/config/templates/repos/alsharad/`) with `mkdirSync(..., { recursive: true })`
before cloning.

`deleteTemplateRepo` already calls `rmSync(join(TEMPLATES_REPOS_DIR, repo.dirName), ...)`
— since `dirName` is now `"alsharad/poster-templates"`, it removes the leaf repo
directory. The parent owner directory (`alsharad/`) is intentionally left in place
(other repos from the same owner may exist). This is correct behaviour.

---

## 4. Template ID Format

| Source | ID format | Example |
|--------|-----------|---------|
| Local template | `local/<name>` | `local/my-template` |
| Single-template repo | `repos/<owner>/<reponame>` | `repos/alice/dark-theme` |
| Multi-template repo | `repos/<owner>/<reponame>/<template>` | `repos/alsharad/poster-templates/DarkMatte` |

`TEMPLATE_ID_REGEX` must be updated to allow 4 segments for the multi-template case.

---

## 5. File Changes

### `lib/template-repos.ts`

`deriveDirName(url)`:
- Normalise SSH-style URLs first: replace `git@<host>:` → `https://<host>/` so the
  rest of the logic is uniform
- Strip query string and fragment: `url.split('?')[0].split('#')[0]`
- Strip trailing slashes
- Remove scheme (`https://`, `git://`, `ssh://`, etc.)
- Split on `/`, filter empty strings → path segments
- Skip the host (index 0), take the last two segments: `owner = segments.at(-2)`, `repo = segments.at(-1)`
- Strip `.git` from `repo`
- Lowercase, sanitize each segment individually (replace `[^\w-]` → `-`, collapse `-`, trim `-`)
- Return `"<owner>/<repo>"` — or empty string if either segment is missing after sanitization

`syncTemplateRepo(repo)`:
- Before clone: `mkdirSync(dirname(repoDir), { recursive: true })`
- `repoDir = join(TEMPLATES_REPOS_DIR, repo.dirName)` — unchanged, works with sub-path

### `lib/template-loader.ts`

`TEMPLATE_ID_REGEX`:
```
/^(local\/[\w-]+|repos\/[\w-]+\/[\w-]+(\/[\w-]+)?)$/
```
(4 segments max: `repos/<owner>/<reponame>/<template>`)

`listTemplates()` repos branch — add one extra level of traversal. The current code iterates
a `[[prefix, dir], ...]` array covering both `local` and `repos` in one loop body — **only the
`repos` branch gains a level; the `local` branch is unchanged.**

New repos scan structure:
```
repos/<owner>/           ← level 1: scan owner dirs  (new level)
  <reponame>/            ← level 2: scan repo dirs (git repo root)
    template.yml         → single-template repo: id = repos/<owner>/<reponame>
    <template>/          ← level 3: scan template dirs (was level 2)
      template.yml       → multi-template repo: id = repos/<owner>/<reponame>/<template>
```

The local branch continues to work as before (`local/<name>`).

### `lib/__tests__/template-repos.test.ts`

Update `deriveDirName` test expectations to use two-segment results.
Add tests for the new segment extraction behaviour.

### `lib/__tests__/template-loader.test.ts`

Update fixture IDs from `repos/<reponame>/<template>` → `repos/<owner>/<reponame>/<template>`,
and update the regex tests for the new 4-segment format.

### `app/templates/page.tsx`

`TemplateCard` derives the repo badge label as:
```ts
const repoDir = isLocal ? null : template.id.split("/")[1] ?? null
```
After the change, segment 1 is the **owner** — the badge would show only `"alsharad"` instead of
`"alsharad/poster-templates"`. Fix:
```ts
const repoDir = isLocal ? null : (template.id.split("/").slice(1, 3).join("/") || null)
```
This correctly shows `"alsharad/poster-templates"` for a multi-template repo and
`"alsharad/single-template"` for a single-template repo.

---

## 6. Migration

No DB migration needed — `dirName` is a free-text column with no format constraint.
Existing rows with old flat `dirName` values simply become stale; users delete and
re-add the repo through the UI. This is acceptable since the feature is pre-production.

---

## 7. Error Handling

- If the URL has fewer than two path segments after the host (e.g. `https://github.com/`
  with no owner or repo), `deriveDirName` returns `""`. The API route already rejects
  empty `baseName` with a 400.
- The owner directory left on disk after `deleteTemplateRepo` is harmless — it's empty
  and will be reused if the same owner's repo is re-added.

---

## 8. Testing

- All existing unit tests for `deriveDirName` and `deriveUniqueDirName` pass after
  expectations are updated.
- New `deriveUniqueDirName` tests: collision produces `"alice/dark-theme-2"`; a second
  collision produces `"alice/dark-theme-3"`; no collision returns the base unchanged.
- New `deriveDirName` tests cover:
  - Standard HTTPS: `https://github.com/Alice/dark-theme` → `"alice/dark-theme"`
  - `.git` suffix: `https://github.com/Alice/dark-theme.git` → `"alice/dark-theme"`
  - Trailing slash: `https://github.com/Alice/dark-theme/` → `"alice/dark-theme"`
  - SSH colon-style: `git@github.com:Alsharad/poster-templates.git` → `"alsharad/poster-templates"`
  - Too few segments (only host + one part): `https://github.com/only-repo` → `""`
  - Bare host: `https://github.com/` → `""`
- `TEMPLATE_ID_REGEX` tests updated for new format.
- `listTemplates()` mock tests updated with new ID fixtures.
- No new integration tests needed — pure refactor of existing logic.
