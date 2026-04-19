// lib/template-engine.ts — server-only
import { Jexl } from "jexl"
import * as nw from "number-to-words"
import { logger } from "@/lib/logger"
import type { Template } from "@/lib/template-loader"
import type { TemplateContext } from "@/lib/template-context"

// Create a dedicated jexl instance with all transforms registered
const jexlEngine = new Jexl()

jexlEngine.addTransform("upper", (v: unknown) =>
  typeof v === "string" ? v.toUpperCase() : v,
)
jexlEngine.addTransform("lower", (v: unknown) =>
  typeof v === "string" ? v.toLowerCase() : v,
)
jexlEngine.addTransform("trim", (v: unknown) =>
  typeof v === "string" ? v.trim() : v,
)
jexlEngine.addTransform("truncate", (v: unknown, n: number) => {
  if (typeof v !== "string") return v
  return v.length > n ? v.slice(0, n) + "…" : v
})
jexlEngine.addTransform("round", (v: unknown) =>
  typeof v === "number" ? Math.round(v) : v,
)
jexlEngine.addTransform("floor", (v: unknown) =>
  typeof v === "number" ? Math.floor(v) : v,
)
jexlEngine.addTransform("ceil", (v: unknown) =>
  typeof v === "number" ? Math.ceil(v) : v,
)
jexlEngine.addTransform("abs", (v: unknown) =>
  typeof v === "number" ? Math.abs(v) : v,
)
jexlEngine.addTransform("default", (v: unknown, x: unknown) =>
  v === null || v === undefined || v === "" ? x : v,
)
jexlEngine.addTransform("year", (v: unknown) => {
  if (v === null || v === undefined) return ""
  const s = String(v)
  return s.length >= 4 ? s.slice(0, 4) : ""
})
jexlEngine.addTransform("join", (v: unknown, sep: string) => {
  if (!Array.isArray(v) || v.length === 0) return ""
  return v.join(sep)
})
jexlEngine.addTransform("words", (v: unknown) => {
  if (v === null || v === undefined) return null
  return nw.toWords(Number(v))
})
jexlEngine.addTransform("ordinal", (v: unknown) => {
  if (v === null || v === undefined) return null
  return nw.toOrdinal(Number(v))
})
jexlEngine.addTransform("wordsOrdinal", (v: unknown) => {
  if (v === null || v === undefined) return null
  return nw.toWordsOrdinal(Number(v))
})

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function evalExpr(expr: string, ctx: TemplateContext): Promise<unknown> {
  return jexlEngine.eval(expr, ctx as Record<string, unknown>)
}

const INTERPOLATE_RE = /\{\{(.+?)\}\}/g

function coerceToString(v: unknown): string {
  if (v === null || v === undefined) return ""
  if (Array.isArray(v)) return v.join(",")
  return String(v)
}

async function interpolateArg(arg: string, ctx: TemplateContext): Promise<string> {
  const matches = [...arg.matchAll(INTERPOLATE_RE)]
  if (matches.length === 0) return arg
  let result = arg
  for (const match of matches) {
    const [full, rawExpr] = match
    const val = await evalExpr(rawExpr.trim(), ctx)
    result = result.replace(full, coerceToString(val))
  }
  return result
}

// ─── runTemplate ─────────────────────────────────────────────────────────────

export async function runTemplate(
  template: Template,
  context: TemplateContext,
  posterPath: string,
  stepOverrides?: Record<string, boolean>,
): Promise<string[]> {
  const args: string[] = []

  // 1. Base normalization
  if (!template.skipBaseNormalization) {
    args.push(
      posterPath,
      "-resize", "1000x1500^",
      "-gravity", "center",
      "-extent", "1000x1500",
      "+repage",
    )
  }

  // 2. Resolve variables into a mutable context copy
  const ctx: TemplateContext = { ...context }
  if (template.variables) {
    for (const [name, varDef] of Object.entries(template.variables)) {
      try {
        if (varDef.type === "map") {
          let keyStr: string | null = null
          try {
            const key = await evalExpr(varDef.source, ctx)
            keyStr = key != null ? String(key) : null
          } catch {
            // source eval failed — fall through to default
          }
          let resolved = (keyStr !== null && keyStr !== "" && keyStr in varDef.mappings)
            ? varDef.mappings[keyStr]
            : varDef.default
          if (varDef.prefix) {
            const prefix = await interpolateArg(varDef.prefix, ctx)
            resolved = prefix + resolved
          }
          ctx[name] = resolved
        } else {
          ctx[name] = await evalExpr(varDef.value, ctx)
        }
      } catch (err) {
        logger.warn({ msg: "template_variable_eval_failed", name, err: String(err) })
        ctx[name] = null
      }
    }
  }

  // 3. Execute steps
  for (const step of template.steps) {
    try {
      let include: boolean
      if (stepOverrides !== undefined && step.name in stepOverrides) {
        include = stepOverrides[step.name]
      } else if (step.condition) {
        const result = await evalExpr(step.condition, ctx)
        include = Boolean(result)
      } else {
        include = true
      }
      if (!include) continue

      const resolvedArgs = await Promise.all(step.args.map((arg) => interpolateArg(arg, ctx)))
      args.push(...resolvedArgs)
    } catch (err) {
      logger.warn({ msg: "template_step_failed", step: step.name, err: String(err) })
    }
  }

  return args
}
