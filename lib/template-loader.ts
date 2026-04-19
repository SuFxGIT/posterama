import { join } from "path"
import { existsSync, readdirSync } from "fs"
import type { Dirent } from "fs"
import { readFile } from "fs/promises"
import { load as loadYaml } from "js-yaml"
import { z } from "zod"
import { TEMPLATES_DIR, TEMPLATES_LOCAL_DIR, TEMPLATES_REPOS_DIR } from "@/lib/constants"
import { logger } from "@/lib/logger"

export const TEMPLATE_ID_REGEX = /^(local\/[\w-]+|repos\/[\w-]+\/[\w-]+(\/[\w-]+)?)$/

// Zod schema — mirrors engine spec §5. Engine spec implementer extends this file with
// context/rendering logic; do NOT duplicate this schema in template-engine.ts.
const variableSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("map"),
    source: z.string(),
    mappings: z.record(z.string(), z.string()),
    default: z.string(),
    prefix: z.string().optional(),
  }),
  z.object({
    type: z.literal("expr"),
    value: z.string(),
  }),
])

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
  variables: z.record(z.string(), variableSchema).optional(),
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

type TemplateEntry = { id: string; name: string; description?: string; version?: string; author?: string; stepCount?: number; error?: string }

async function tryLoadEntry(id: string): Promise<TemplateEntry> {
  try {
    const t = await loadTemplate(id)
    return { id, name: t.name, description: t.description, version: t.version, author: t.author, stepCount: t.stepCount }
  } catch (err) {
    logger.warn({ err, id }, "Failed to load template")
    return { id, name: id, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function listTemplates(): Promise<TemplateEntry[]> {
  const entries: TemplateEntry[] = []

  const roots: [string, string][] = [
    ["local", TEMPLATES_LOCAL_DIR],
    ["repos", TEMPLATES_REPOS_DIR],
  ]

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
        if (!existsSync(join(dir, name, "template.yml"))) continue
        entries.push(await tryLoadEntry(`local/${name}`))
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

          if (existsSync(join(repoPath, "template.yml"))) {
            // Single-template repo: id = repos/<owner>/<reponame>
            entries.push(await tryLoadEntry(`repos/${ownerName}/${repoName}`))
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
              if (!existsSync(join(repoPath, tName, "template.yml"))) continue
              entries.push(await tryLoadEntry(`repos/${ownerName}/${repoName}/${tName}`))
            }
          }
        }
      }
    }
  }

  return entries
}
