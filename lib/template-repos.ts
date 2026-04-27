import { dirname, join } from "path"
import { existsSync, mkdirSync, rmSync } from "fs"
import { eq } from "drizzle-orm"
import simpleGit from "simple-git"
import { db } from "@/lib/db"
import { templateRepos } from "@/lib/schema"
import type { TemplateRepo, NewTemplateRepo } from "@/lib/schema"
import { TEMPLATES_REPOS_DIR } from "@/lib/constants"
import { logger } from "@/lib/logger"

// ---------------------------------------------------------------------------
// dirName helpers (exported for testing)
// ---------------------------------------------------------------------------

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
  const owner = segments[0]!
  const repo = segments[1]!.replace(/\.git$/, "")
  const sanitize = (s: string) =>
    s.toLowerCase().replace(/[^\w-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "")
  const ownerClean = sanitize(owner)
  const repoClean = sanitize(repo)
  if (!ownerClean || !repoClean) return ""
  return `${ownerClean}/${repoClean}`
}

export function deriveUniqueDirName(url: string, existingDirNames: string[]): string {
  const base = deriveDirName(url)
  if (!base) return ""
  if (!existingDirNames.includes(base)) return base
  // Split at last "/" to append suffix to repo segment only: "alice/repo-2"
  const slashIdx = base.lastIndexOf("/")
  const ownerPart = base.slice(0, slashIdx + 1)   // "alice/"
  const repoPart  = base.slice(slashIdx + 1)       // "repo"
  let counter = 2
  while (existingDirNames.includes(`${ownerPart}${repoPart}-${counter}`)) counter++
  return `${ownerPart}${repoPart}-${counter}`
}

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

export function getTemplateRepos(): TemplateRepo[] {
  return db.select().from(templateRepos).all()
}

export function getTemplateRepoById(id: string): TemplateRepo | undefined {
  return db.select().from(templateRepos).where(eq(templateRepos.id, id)).get()
}

export function insertTemplateRepo(data: NewTemplateRepo): TemplateRepo {
  return db.insert(templateRepos).values(data).returning().get()
}

export function deleteTemplateRepo(id: string): void {
  const repo = getTemplateRepoById(id)
  if (!repo) return
  db.delete(templateRepos).where(eq(templateRepos.id, id)).run()
  logger.info({ msg: "template_repo_deleted", repoId: id, url: repo.url, dirName: repo.dirName })
  const repoDir = join(TEMPLATES_REPOS_DIR, repo.dirName)
  try {
    rmSync(repoDir, { recursive: true, force: true })
  } catch (err) {
    logger.warn({ err, repoDir }, "Failed to remove repo directory from disk")
  }
}

// ---------------------------------------------------------------------------
// Git operations
// ---------------------------------------------------------------------------

export async function syncTemplateRepo(repo: TemplateRepo): Promise<void> {
  const repoDir = join(TEMPLATES_REPOS_DIR, repo.dirName)
  const isClone = !existsSync(repoDir)
  logger.info({ msg: "template_repo_sync_start", repoId: repo.id, url: repo.url, op: isClone ? "clone" : "pull" })
  const t0 = Date.now()
  try {
    if (isClone) {
      mkdirSync(dirname(repoDir), { recursive: true })
      const git = simpleGit()
      await git.clone(repo.url, repoDir, ["--depth", "1"])
    } else {
      // Pass safe.directory so git accepts the repo even when the directory
      // owner differs from the running process (common with volume mounts in Docker).
      const git = simpleGit({ baseDir: repoDir, config: [`safe.directory=${repoDir}`] })
      // Fetch first, then hard-reset to origin so any local edits are discarded.
      // This ensures synced files always reflect the remote exactly.
      await git.fetch(["--depth", "1"])
      const remoteRef = await git.revparse(["FETCH_HEAD"])
      await git.reset(["--hard", remoteRef.trim()])
    }
    db.update(templateRepos)
      .set({ lastSyncedAt: Date.now(), lastSyncError: null })
      .where(eq(templateRepos.id, repo.id))
      .run()
    logger.info({ msg: "template_repo_sync_ok", repoId: repo.id, url: repo.url, op: isClone ? "clone" : "pull", ms: Date.now() - t0 })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logger.error({ msg: "template_repo_sync_failed", repoId: repo.id, url: repo.url, op: isClone ? "clone" : "pull", ms: Date.now() - t0, err: message })
    db.update(templateRepos)
      .set({ lastSyncError: message })
      .where(eq(templateRepos.id, repo.id))
      .run()
    throw err
  }
}

export async function syncAllTemplateRepos(): Promise<void> {
  const repos = getTemplateRepos()
  for (const repo of repos) {
    try {
      await syncTemplateRepo(repo)
    } catch (err) {
      logger.error({ err, repoId: repo.id, url: repo.url }, "Template repo sync failed")
    }
  }
}
