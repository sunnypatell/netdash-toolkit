// points the cask at a published release: node scripts/release/update-cask.mjs 4.0.0 checksums.txt
import { readFileSync, writeFileSync } from "node:fs"
import { fail, parseChecksums } from "./assets.mjs"

const CASK = "Casks/netdash.rb"
const [version = "", checksumsFile] = process.argv.slice(2)
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`The cask only tracks stable versions, not "${version}"`)

const checksums = parseChecksums(readFileSync(checksumsFile, "utf8"))
const digestOf = (arch) => {
  const name = `NetDash-Toolkit-${version}-mac-${arch}.dmg`
  return checksums.get(name) ?? fail(`${checksumsFile} has no digest for ${name}`)
}

let cask = readFileSync(CASK, "utf8")
function set(pattern, value) {
  if (!pattern.test(cask)) fail(`${CASK} no longer matches ${pattern}`)
  cask = cask.replace(pattern, (_, before) => `${before}"${value}"`)
}
set(/^( {2}version )"[^"]*"/m, version)
set(/(on_arm do\s+sha256 )"[^"]*"/, digestOf("arm64"))
set(/(on_intel do\s+sha256 )"[^"]*"/, digestOf("x64"))

writeFileSync(CASK, cask)
console.log(`${CASK} now installs ${version}`)
