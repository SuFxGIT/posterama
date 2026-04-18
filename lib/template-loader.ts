import { join } from "path"
import { existsSync, readdirSync } from "fs"
import type { Dirent } from "fs"
import { readFile } from "fs/promises"
import { load as loadYaml } from "js-yaml"
import { z } from "zod"
import { TEMPLATES_DIR, TEMPLATES_LOCAL_DIR, TEMPLATES_REPOS_DIR } from "@/lib/constants"
import { logger } from "@/lib/logger"

export const TEMPLATE_ID_REGEX = /^(local\/[\w-]+|repos\/[\w-]+(\/[\w-]+)?)$/

// Zod schema — mirrors engine spec §5. Engine spec implementer extends this file with
// context/rendering logic; do NOT duplicate this schema in template-engine.ts.
const stepSchema = z.object({
  name: z.string(),
  condition: z.string().optional(),
  args: z.array(z.string()).min(1),
})

const templateSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  version: z.string().optional(),
  author: z.string().optional(),
  skipBaseNormalization: z.boolean().optional(),
  variables: z.record(z.string(), z.unknown()).optional(),
  steps: z
    .array(stepSchema)
    .refine(
      (steps) => new Set(steps.map((s) => s.name)).size === steps.length,
      { message: "Step names must be unique" }
    ),
})

export type Template = z.infer<typeof templateSchema> & { id: string; stepCount: number }

export async function loadTemplate(id: string): Promise<Template> {
  if (!TEMPLATE_ID_REGEX.test(id)) throw new Error(`Invalid template ID: ${id}`)
  const ymlPath = join(TEMPLATES_DIR, id, "template.yml")
  let raw: string
  try {
    raw = await readFile(ymlPath, "utf-8")
  } catch {
    throw new Error(`Template not found: ${id}`)
  }
  const parsed = loadYaml(raw)
  const result = templateSchema.parse(parsed)
  return { ...result, id, stepCount: result.steps.length }
}

export async function listTemplates(): Promise<
  { id: string; name: string; description?: string; version?: string; author?: string; stepCount?: number; error?: string }[]
> {
  const entries: { id: string; name: string; description?: string; version?: string; author?: string; stepCount?: number; error?: string }[] = []

  const roots: [string, string][] = [
    ["local", TEMPLATES_LOCAL_DIR],
    ["repos", TEMPLATES_REPOS_DIR],
  ]

  for (const [prefix, dir] of roots) {
    if (!existsSync(dir)) continue

    let subdirs: string[]
    try {
      subdirs = (readdirSync(dir, { withFileTypes: true }) as Dirent[])
        .filter((e) => e.isDirectory() && !e.name.startsWith("."))
        .map((e) => e.name)
    } catch {
      continue
    }

    for (const name of subdirs) {
      const subPath = join(dir, name)
      const topYml = join(subPath, "template.yml")

      if (existsSync(topYml)) {
        // Root template.yml — single template; subdirs not scanned further
        const id = `${prefix}/${name}`
        try {
          const t = await loadTemplate(id)
          entries.push({ id, name: t.name, description: t.description, version: t.version, author: t.author, stepCount: t.stepCount })
        } catch (err) {
          logger.warn({ err, id }, "Failed to load template")
          entries.push({ id, name: id, error: err instanceof Error ? err.message : String(err) })
        }
      } else if (prefix === "repos") {
        // Multi-template repo — scan one level deeper
        let subTemplates: string[]
        try {
          subTemplates = (readdirSync(subPath, { withFileTypes: true }) as Dirent[])
            .filter((e) => e.isDirectory() && !e.name.startsWith("."))
            .map((e) => e.name)
        } catch {
          continue
        }
        for (const tName of subTemplates) {
          const tYml = join(subPath, tName, "template.yml")
          if (!existsSync(tYml)) continue
          const id = `repos/${name}/${tName}`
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

  return entries
}
