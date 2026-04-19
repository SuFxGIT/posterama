// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn() },
}))

import { runTemplate } from "@/lib/template-engine"
import type { Template } from "@/lib/template-loader"
import type { TemplateContext } from "@/lib/template-context"

beforeEach(() => { vi.clearAllMocks() })

// Minimal valid Template fixture
function makeTemplate(overrides: Partial<Template> = {}): Template {
  return {
    id: "local/test",
    name: "Test",
    stepCount: 0,
    steps: [],
    ...overrides,
  }
}

const BASE_CTX: TemplateContext = {
  logoPath: "/tmp/logo.png",
  posterWidth: 1000,
  posterHeight: 1500,
  templateResources: "/config/templates/local/test/resources",
  hasLogo: true,
  title: "The Bear",
  status: "Returning Series",
  voteAverage: 8.7,
  voteAverageRounded: 8.7,
  isTv: true,
  isMovie: false,
  isCollection: false,
  seasonCount: 3,
  isSeason: false,
  seasonNumber: null,
  seasonName: null,
}

// ─── Base normalization ───────────────────────────────────────────────────────

describe("base normalization", () => {
  it("prepends resize/crop args when skipBaseNormalization is not set", async () => {
    const args = await runTemplate(makeTemplate(), BASE_CTX, "/tmp/poster.jpg")
    expect(args[0]).toBe("/tmp/poster.jpg")
    expect(args).toContain("-resize")
    expect(args).toContain("1000x1500^")
    expect(args).toContain("-extent")
    expect(args).toContain("+repage")
  })

  it("does NOT prepend resize args when skipBaseNormalization: true", async () => {
    const args = await runTemplate(
      makeTemplate({ skipBaseNormalization: true }),
      BASE_CTX,
      "/tmp/poster.jpg",
    )
    expect(args).not.toContain("/tmp/poster.jpg")
    expect(args).not.toContain("-resize")
  })

  it("returns only base args when no steps", async () => {
    const args = await runTemplate(makeTemplate(), BASE_CTX, "/tmp/poster.jpg")
    expect(args).toEqual([
      "/tmp/poster.jpg",
      "-resize", "1000x1500^",
      "-gravity", "center",
      "-extent", "1000x1500",
      "+repage",
    ])
  })
})

// ─── Steps ────────────────────────────────────────────────────────────────────

describe("steps — condition evaluation", () => {
  it("includes step when condition is truthy", async () => {
    const template = makeTemplate({
      steps: [{ name: "s", condition: "isTv", args: ["-stroke", "red"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("-stroke")
    expect(args).toContain("red")
  })

  it("skips step when condition is falsy", async () => {
    const template = makeTemplate({
      steps: [{ name: "s", condition: "isMovie", args: ["-stroke", "red"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).not.toContain("-stroke")
  })

  it("includes step with no condition", async () => {
    const template = makeTemplate({
      steps: [{ name: "s", args: ["-stroke", "blue"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("-stroke")
    expect(args).toContain("blue")
  })
})

describe("steps — stepOverrides", () => {
  it("force-enables a step with override true, regardless of condition", async () => {
    const template = makeTemplate({
      steps: [{ name: "movie-step", condition: "isMovie", args: ["-fill", "gold"] }],
      stepCount: 1,
    })
    // BASE_CTX has isMovie=false, so condition would be false — override forces it on
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg", { "movie-step": true })
    expect(args).toContain("-fill")
    expect(args).toContain("gold")
  })

  it("force-disables a step with override false, regardless of condition", async () => {
    const template = makeTemplate({
      steps: [{ name: "tv-step", condition: "isTv", args: ["-fill", "silver"] }],
      stepCount: 1,
    })
    // BASE_CTX has isTv=true, so condition would be true — override forces it off
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg", { "tv-step": false })
    expect(args).not.toContain("-fill")
  })
})

// ─── Interpolation ────────────────────────────────────────────────────────────

describe("{{expr}} interpolation", () => {
  it("replaces {{expr}} with evaluated value", async () => {
    const template = makeTemplate({
      steps: [{ name: "s", args: ["-annotate", "+0+0", "{{title}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("The Bear")
  })

  it("coerces null to empty string", async () => {
    const template = makeTemplate({
      steps: [{ name: "s", args: ["{{seasonName}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, { ...BASE_CTX, seasonName: null }, "/tmp/p.jpg")
    expect(args).toContain("")
  })

  it("skips step and continues when interpolation throws", async () => {
    const template = makeTemplate({
      steps: [
        { name: "bad", args: ["{{[invalid expr}}"] },
        { name: "good", args: ["-noop"] },
      ],
      stepCount: 2,
    })
    // "bad" step fails, "good" step still runs
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("-noop")
  })
})

// ─── Variables ────────────────────────────────────────────────────────────────

describe("variable resolution", () => {
  it("resolves map variable using source expression as key", async () => {
    const template = makeTemplate({
      variables: {
        borderColor: {
          type: "map",
          source: "status",
          mappings: { "Returning Series": "#00FF00", "Ended": "#FF0000" },
          default: "#FFFF00",
        },
      },
      steps: [{ name: "s", args: ["{{borderColor}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("#00FF00")
  })

  it("falls back to map default when key not in mappings", async () => {
    const template = makeTemplate({
      variables: {
        borderColor: {
          type: "map",
          source: "status",
          mappings: { "Ended": "#FF0000" },
          default: "#FFFF00",
        },
      },
      steps: [{ name: "s", args: ["{{borderColor}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("#FFFF00") // "Returning Series" not in mappings
  })

  it("falls back to default when source evaluates to null", async () => {
    const template = makeTemplate({
      variables: {
        borderColor: {
          type: "map",
          source: "status",
          mappings: { "Ended": "#FF0000" },
          default: "#FFFF00",
        },
      },
      steps: [{ name: "s", args: ["{{borderColor}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, { ...BASE_CTX, status: null }, "/tmp/p.jpg")
    expect(args).toContain("#FFFF00")
  })

  it("applies prefix to resolved map value", async () => {
    const template = makeTemplate({
      variables: {
        overlayPath: {
          type: "map",
          source: "status",
          mappings: { "Returning Series": "border-green.png" },
          default: "border-yellow.png",
          prefix: "/res/overlays/",
        },
      },
      steps: [{ name: "s", args: ["{{overlayPath}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("/res/overlays/border-green.png")
  })

  it("uses empty-string mapping value rather than falling back to default", async () => {
    const template = makeTemplate({
      variables: {
        overlay: {
          type: "map",
          source: "status",
          mappings: { "Returning Series": "" },
          default: "fallback.png",
        },
      },
      steps: [{ name: "s", args: ["{{overlay}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    // empty string is a valid explicit mapping; must not fall back to "fallback.png"
    expect(args).toContain("")
    expect(args).not.toContain("fallback.png")
  })

  it("resolves expr variable and makes it available in steps", async () => {
    const template = makeTemplate({
      variables: {
        label: { type: "expr", value: "'★ ' + voteAverageRounded" },
      },
      steps: [{ name: "s", args: ["{{label}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("★ 8.7")
  })

  it("later variable can reference earlier variable", async () => {
    const template = makeTemplate({
      variables: {
        base: { type: "expr", value: "'hello'" },
        derived: { type: "expr", value: "base + ' world'" },
      },
      steps: [{ name: "s", args: ["{{derived}}"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("hello world")
  })

  it("resolves failing variable to null and continues", async () => {
    const template = makeTemplate({
      variables: {
        bad: { type: "expr", value: "thisDoesNotExist.property" },
      },
      steps: [{ name: "s", condition: "bad == null", args: ["-noop"] }],
      stepCount: 1,
    })
    const args = await runTemplate(template, BASE_CTX, "/tmp/p.jpg")
    expect(args).toContain("-noop")
  })
})

// ─── Transforms ───────────────────────────────────────────────────────────────

describe("jexl transforms", () => {
  async function evalTransform(expr: string, ctx = BASE_CTX): Promise<string[]> {
    const template = makeTemplate({
      steps: [{ name: "s", args: [`{{${expr}}}`] }],
      stepCount: 1,
    })
    return runTemplate(template, ctx, "/tmp/p.jpg")
  }

  it("upper", async () => {
    const args = await evalTransform("title|upper")
    expect(args).toContain("THE BEAR")
  })

  it("lower", async () => {
    const args = await evalTransform("title|lower")
    expect(args).toContain("the bear")
  })

  it("trim", async () => {
    const args = await evalTransform("title|trim", { ...BASE_CTX, title: "  hello  " })
    expect(args).toContain("hello")
  })

  it("truncate(N)", async () => {
    const args = await evalTransform("title|truncate(3)")
    expect(args).toContain("The…")
  })

  it("truncate does not truncate if under limit", async () => {
    const args = await evalTransform("title|truncate(100)")
    expect(args).toContain("The Bear")
  })

  it("round", async () => {
    const args = await evalTransform("voteAverage|round", { ...BASE_CTX, voteAverage: 8.7 })
    expect(args).toContain("9")
  })

  it("floor", async () => {
    const args = await evalTransform("voteAverage|floor", { ...BASE_CTX, voteAverage: 8.9 })
    expect(args).toContain("8")
  })

  it("ceil", async () => {
    const args = await evalTransform("voteAverage|ceil", { ...BASE_CTX, voteAverage: 8.1 })
    expect(args).toContain("9")
  })

  it("abs", async () => {
    const args = await evalTransform("voteAverage|abs", { ...BASE_CTX, voteAverage: -5 })
    expect(args).toContain("5")
  })

  it("default(x) returns value when not null/empty", async () => {
    const args = await evalTransform("title|default('Unknown')")
    expect(args).toContain("The Bear")
  })

  it("default(x) returns fallback when null", async () => {
    const args = await evalTransform("title|default('Unknown')", { ...BASE_CTX, title: null })
    expect(args).toContain("Unknown")
  })

  it("year extracts 4-char year from date string", async () => {
    const args = await evalTransform("firstAirDate|year", { ...BASE_CTX, firstAirDate: "2022-06-23" })
    expect(args).toContain("2022")
  })

  it("year returns empty string on null", async () => {
    const args = await evalTransform("firstAirDate|year", { ...BASE_CTX, firstAirDate: null })
    expect(args).toContain("")
  })

  it("join(sep) joins array with separator", async () => {
    const args = await evalTransform("genreList|join(' / ')", { ...BASE_CTX, genreList: ["Action", "Drama"] })
    expect(args).toContain("Action / Drama")
  })

  it("join returns empty string on empty array", async () => {
    const args = await evalTransform("genreList|join(' / ')", { ...BASE_CTX, genreList: [] })
    expect(args).toContain("")
  })

  it("words converts integer to English words", async () => {
    const args = await evalTransform("seasonCount|words", { ...BASE_CTX, seasonCount: 2 })
    expect(args).toContain("two")
  })

  it("words returns null on null input", async () => {
    const args = await evalTransform("seasonCount|words", { ...BASE_CTX, seasonCount: null })
    expect(args).toContain("")
  })

  it("ordinal converts integer to ordinal", async () => {
    const args = await evalTransform("seasonCount|ordinal", { ...BASE_CTX, seasonCount: 2 })
    expect(args).toContain("2nd")
  })

  it("wordsOrdinal converts integer to ordinal words", async () => {
    const args = await evalTransform("seasonCount|wordsOrdinal", { ...BASE_CTX, seasonCount: 1 })
    expect(args).toContain("first")
  })
})
