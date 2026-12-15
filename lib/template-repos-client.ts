// lib/template-repos-client.ts — browser fetch helpers for /api/template-repos
import type { TemplateRepo } from "@/lib/schema"

export async function fetchRepos(): Promise<TemplateRepo[]> {
  const res = await fetch("/api/template-repos")
  if (!res.ok) throw new Error("Failed to load repositories")
  const data = (await res.json()) as { repos: TemplateRepo[] }
  return data.repos
}

export async function addRepo(body: { url: string; label: string }): Promise<TemplateRepo> {
  const res = await fetch("/api/template-repos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const data = (await res.json()) as { error?: string }
    throw new Error(data.error ?? "Failed to add repository")
  }
  const data = (await res.json()) as { repo: TemplateRepo }
  return data.repo
}

export async function deleteRepo(id: string): Promise<void> {
  const res = await fetch(`/api/template-repos/${id}`, { method: "DELETE" })
  if (!res.ok && res.status !== 404) throw new Error("Failed to delete repository")
}

export async function syncRepo(id: string): Promise<TemplateRepo> {
  const res = await fetch(`/api/template-repos/${id}/sync`, { method: "POST" })
  const data = (await res.json()) as { repo: TemplateRepo; error?: string }
  if (!res.ok) throw new Error(data.error ?? "Sync failed")
  return data.repo
}

/** Compare repo URLs loosely: case, a trailing slash and ".git" don't matter. */
export function sameRepoUrl(a: string, b: string): boolean {
  const norm = (u: string) => u.trim().toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "")
  return norm(a) === norm(b)
}
