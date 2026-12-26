// refuses a tag the repo is not ready for: node scripts/release/check-release.mjs v4.0.0
import { appendFileSync, readFileSync } from "node:fs"
import { fail } from "./assets.mjs"

const tag = process.argv[2] ?? ""
const match = /^v((\d+\.\d+\.\d+)(-[0-9A-Za-z][0-9A-Za-z.-]*)?)$/.exec(tag)
if (!match) fail(`"${tag}" is not a release tag. Use vX.Y.Z or vX.Y.Z-rc.1`)
const [, version, base, suffix] = match

const packageVersion = JSON.parse(readFileSync("package.json", "utf8")).version
if (packageVersion !== base) {
  fail(`${tag} needs version ${base} in package.json, which says ${packageVersion}`)
}

const newest = JSON.parse(readFileSync("data/changelog.json", "utf8")).releases[0]?.version
if (newest !== base) {
  fail(`${tag} needs ${base} as the first entry in data/changelog.json, which has ${newest}`)
}

if (!suffix && !readFileSync("CHANGELOG.md", "utf8").includes(`\n## [${base}]`)) {
  fail(`${tag} needs a "## [${base}]" section in CHANGELOG.md`)
}

if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`)
console.log(`${tag} matches the repo${suffix ? ", and will publish as a prerelease" : ""}`)
