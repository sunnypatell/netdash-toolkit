// writes notes.md: node scripts/release/release-notes.mjs <tag> <generated.md> <checksums.txt>
import { readFileSync, writeFileSync } from "node:fs"

const [tag, generatedFile, checksumsFile] = process.argv.slice(2)
const version = tag.slice(1)
const base = version.split("-")[0]

function changelogSection(name) {
  const [, rest] = readFileSync("CHANGELOG.md", "utf8").split(`\n## [${name}]`)
  if (rest === undefined) return ""
  const body = rest.slice(rest.indexOf("\n"))
  const end = body.search(/\n## \[|\n\[[^\]]+\]: /)
  return (end === -1 ? body : body.slice(0, end)).trim()
}

// a prerelease can be cut before the changelog heading is renamed
const changes = changelogSection(base) || changelogSection("Unreleased")
const install = readFileSync(".github/release-notes.md", "utf8")
  .replaceAll("@TAG@", tag)
  .replaceAll("@VERSION@", version)
  .replaceAll("@CHECKSUMS@", readFileSync(checksumsFile, "utf8").trim())

const sections = [changes, readFileSync(generatedFile, "utf8").trim(), install.trim()]
writeFileSync("notes.md", `${sections.filter(Boolean).join("\n\n")}\n`)
