import { join } from "path"
import { existsSync, rmSync } from "fs"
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
  // Remove scheme (e.g. "https://") to isolate host + path
  const withoutScheme = url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
  // Split into [host, ...pathSegments]; skip the host (index 0)
  const pathParts = withoutScheme.split("/").slice(1)
  const stripped = pathParts.join("/").replace(/\/+$/, "")
  const lastSegment = stripped.split("/").filter(Boolean).at(-1) ?? ""
  const withoutGit = lastSegment.replace(/\.git$/, "")
  return withoutGit.toLowerCase().replace(/[^\w-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "")
}

export function deriveUniqueDirName(url: string, existingDirNames: string[]): string {
  const base = deriveDirName(url)
  if (!existingDirNames.includes(base)) return base
  let counter = 2
  while (existingDirNames.includes(`${base}-${counter}`)) counter++
  return `${base}-${counter}`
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
  try {
    if (!existsSync(repoDir)) {
      const git = simpleGit()
      await git.clone(repo.url, repoDir, ["--depth", "1"])
    } else {
      const git = simpleGit(repoDir)
      await git.pull()
    }
    db.update(templateRepos)
      .set({ lastSyncedAt: Date.now(), lastSyncError: null })
      .where(eq(templateRepos.id, repo.id))
      .run()
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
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
