// fails the docs build when prose states a tool count the registry no longer backs. --fix corrects it
import { readdir, readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { categories, inCategory, isOffline, tools } from "./read-registry.mjs"

const ROOT = fileURLToPath(new URL("../../", import.meta.url))
const DOCS_DIR = path.join(ROOT, "docs/src/content/docs")
// written from the registry on every build, so it cannot drift
const GENERATED_DIR = path.join(DOCS_DIR, "tools")
const fix = process.argv.includes("--fix")

const total = tools.length
const offline = tools.filter(isOffline).length
const networked = total - offline
const saveable = tools.filter((tool) => tool.projectItemType).length
const perCategory = categories.map(({ id }) => inCategory(id).length)

// each pattern is anchored to words that only surround a tool count, so an rfc section number or a
// byte figure cannot match. a phrasing missing here goes unchecked
const RULES = [
  // "48 tools" and "48-tool", but "tool files" is another unit and "N tools whose" is a subset
  {
    label: "a total tool count",
    pattern: /\b(\d+)[ -]tools?\b(?!\s+(?:files?|whose)\b)/g,
    allowed: [total],
  },
  // "36 of the 48 tools". the second number has to be the tool count: "0 of 100" is a header score
  {
    label: "a subset of the tool count",
    pattern: /\b(\d+) of (?:the )?(\d+)\b/g,
    allowed: [total, offline, networked, saveable, ...perCategory],
    applies: (match) => Number(match[2]) === total,
  },
  {
    label: "an offline tool count",
    pattern: /\b(\d+) (?:of them never|offline|fully working)/g,
    allowed: [offline],
  },
  {
    label: "a networked tool count",
    pattern: /\b(\d+) networked tools?\b/g,
    allowed: [networked],
  },
  {
    label: "a category count",
    pattern: /\b(\d+) categories\b/g,
    allowed: [categories.length],
  },
  // a table row such as "| Measure | 9 |"
  ...categories.map(({ id, label }) => ({
    label: `the number of ${label} tools`,
    pattern: new RegExp(`(?<=\\|\\s*(?:\\[)?${label}[^|]*\\|\\s*)(\\d+)(?=\\s*\\|)`, "g"),
    allowed: [inCategory(id).length],
  })),
]

async function markdownFiles(dir) {
  const files = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (full !== GENERATED_DIR) files.push(...(await markdownFiles(full)))
    } else if (/\.mdx?$/.test(entry.name)) files.push(full)
  }
  return files.sort()
}

const problems = []
let fixed = 0
for (const file of [path.join(ROOT, "README.md"), ...(await markdownFiles(DOCS_DIR))]) {
  const original = await readFile(file, "utf8")
  let source = original
  for (const { label, pattern, allowed, applies } of RULES) {
    source = source.replace(pattern, (...match) => {
      const [text, found] = match
      if (allowed.includes(Number(found)) || (applies && !applies(match))) return text
      if (fix && allowed.length === 1) {
        fixed += 1
        return text.replace(found, String(allowed[0]))
      }
      const line = source.slice(0, match.at(-2)).split("\n").length
      const where = `${path.relative(ROOT, file)}:${line}`
      problems.push(`  ${where}  "${text}" is ${label}, and the registry has ${allowed.join(", ")}`)
      return text
    })
  }
  if (source !== original) await writeFile(file, source)
}

if (problems.length > 0) {
  console.error(`[docs] ${problems.length} tool counts disagree with the registry:`)
  for (const problem of problems) console.error(problem)
  console.error("run `pnpm --dir docs check:counts --fix`, then read the sentences it changed")
  process.exit(1)
}
if (fixed > 0) console.log(`[docs] corrected ${fixed} tool counts`)
console.log(
  `[docs] tool counts agree with the registry (${total} tools, ${offline} offline, ` +
    `${networked} networked, ${saveable} saveable, ${categories.length} categories)`
)
