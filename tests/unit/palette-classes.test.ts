import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// raw tailwind palette classes (text-green-600, bg-red-50, ...) never reach tests/unit/contrast.test.ts,
// which only sees tokens, so they are how 1.4.3 failures got in; status colour goes through
// --success / --warning / --info / --destructive and their -surface tokens instead

const HUES =
  "red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone"
const UTILITIES =
  "text|bg|border|ring|fill|stroke|from|to|via|outline|decoration|divide|placeholder|caret|accent|shadow"
const PALETTE = () =>
  new RegExp(
    `(?<![\\w-])(?:[a-z-]+:)*(?:${UTILITIES})-(?:${HUES})-\\d{2,3}(?:\\/\\d+)?(?![\\w-])`,
    "g"
  )

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) return sources(p)
    return /\.(tsx|ts)$/.test(e.name) ? [p] : []
  })
}

function offenders(path: string): string[] {
  return [...readFileSync(path, "utf8").matchAll(PALETTE())].map((m) => m[0])
}

// files not yet moved onto the status tokens; delete an entry when its file is migrated
const PENDING = new Set<string>(["components/tools/acl-generator/rule-list.tsx"])

const files = ["components", "app", "lib"].flatMap(sources)

describe("raw palette classes", () => {
  it("the scan matches every shape such a class is written in", () => {
    const sample = [
      "text-green-600",
      "dark:text-green-400",
      "bg-red-500/10",
      "hover:border-amber-300",
      "dark:hover:bg-slate-800/50",
    ].join(" ")
    expect(sample.match(PALETTE())).toHaveLength(5)
    expect("text-success bg-success-surface text-foreground text-2xl".match(PALETTE())).toBeNull()
  })

  it("appear in no file outside the pending list", () => {
    const leaked = files.filter((f) => !PENDING.has(f) && offenders(f).length > 0)
    expect(
      leaked.map((f) => `${f}: ${offenders(f).join(" ")}`),
      "use a status token (text-success, bg-warning-surface, ...) instead"
    ).toEqual([])
  })

  it("the pending list only names files that still need migrating", () => {
    const done = [...PENDING].filter((f) => offenders(f).length === 0)
    expect(done, "migrated: delete these from PENDING").toEqual([])
  })
})
