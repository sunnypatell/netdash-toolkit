// the licences of the packages the app is built with ask for a copy of their text in every copy of it
import { readFile, readdir, realpath, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("../../", import.meta.url))
const LICENSE_FILE = /^(licen[cs]e|copying|notice)([.-]|$)/i
// its styles are in the output, though it only runs at build time
const STYLES = ["tailwindcss", "tw-animate-css"]
// next brings these to build with, and none of them reach a visitor
const BUILD_ONLY = /^(@babel\/|@img\/|sharp$|browserslist$|caniuse-lite$|baseline-browser-mapping$)/

const manifest = async (dir) => JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"))

async function locate(name, from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const found = await realpath(path.join(dir, "node_modules", name)).catch(() => null)
    if (found) return found
    if (dir === path.dirname(dir)) return null
  }
}

const packages = new Map()
async function visit(name, from) {
  if (BUILD_ONLY.test(name)) return
  const dir = await locate(name, from)
  if (!dir || packages.has(dir)) return
  const { version, license, author, dependencies } = await manifest(dir)
  packages.set(dir, { name, version, license, author: author?.name ?? author })
  for (const dependency of Object.keys(dependencies ?? {})) await visit(dependency, dir)
}

for (const name of [...Object.keys((await manifest(ROOT)).dependencies), ...STYLES]) {
  await visit(name, ROOT)
}

const read = async (...parts) =>
  (await readFile(path.join(...parts), "utf8")).replaceAll("\r\n", "\n").trim()

for (const [dir, entry] of packages) {
  const files = (await readdir(dir)).filter((file) => LICENSE_FILE.test(file)).sort()
  entry.text = (await Promise.all(files.map((file) => read(dir, file)))).join("\n\n")
}

// some packages name their licence and leave the text out
const mit = (await read(ROOT, "LICENSE")).replace(/^[\s\S]*?(?=Permission is hereby granted)/, "")
const apache = [...packages.values()].find(({ text }) => /Apache License\s+Version 2\.0/.test(text))
const STANDARD = { MIT: mit, "Apache-2.0": apache.text }
function standard({ name, license, author }) {
  if (!STANDARD[license]) throw new Error(`${name} has no licence text, and says "${license}"`)
  return `Copyright (c) ${author ?? `the authors of ${name}`}\n\n${STANDARD[license]}`
}

// most share a text, and repeating it would make the file ten times as long
const byText = new Map([[await read(ROOT, "app/fonts/OFL.txt"), ["Atkinson Hyperlegible fonts"]]])
for (const entry of packages.values()) {
  const text = entry.text || standard(entry)
  byText.set(text, [...(byText.get(text) ?? []), `${entry.name} ${entry.version}`])
}

const sections = [...byText]
  .map(([text, names]) => `${names.sort().join("\n")}\n\n${text}`)
  .sort((a, b) => a.localeCompare(b, "en"))
const rule = `\n\n${"-".repeat(80)}\n\n`
const intro = "NetDash Toolkit is built with the software below. Each part keeps its own licence."
await writeFile(
  path.join(ROOT, "public/third-party-notices.txt"),
  `${[intro, ...sections].join(rule)}\n`
)
console.log(`[notices] ${packages.size} packages, ${byText.size} licence texts`)
