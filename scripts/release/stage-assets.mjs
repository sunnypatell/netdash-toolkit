// collects this platform's installers into release/staged: node scripts/release/stage-assets.mjs 4.0.0
import { createHash } from "node:crypto"
import { appendFileSync, createReadStream } from "node:fs"
import { copyFile, mkdir, readdir, stat } from "node:fs/promises"
import path from "node:path"
import { pipeline } from "node:stream/promises"
import { assetNames, fail } from "./assets.mjs"

const version = process.argv[2] ?? fail("Pass the version that was built")
// a whole electron app is never this small, so anything under it was cut short
const MIN_BYTES = 40 * 1024 * 1024
const STAGED = path.join("release", "staged")

const expected = assetNames(version, [process.platform])
const built = (await readdir("release")).filter((name) =>
  /\.(dmg|zip|exe|AppImage|deb)$/.test(name)
)
const missing = expected.filter((name) => !built.includes(name))
const extra = built.filter((name) => !expected.includes(name))
if (missing.length) fail(`Not built: ${missing.join(", ")}`)
if (extra.length) fail(`Built but not expected: ${extra.join(", ")}`)

await mkdir(STAGED, { recursive: true })
const lines = []
for (const name of expected) {
  const source = path.join("release", name)
  const { size } = await stat(source)
  if (size < MIN_BYTES) fail(`${name} is only ${size} bytes`)
  const hash = createHash("sha256")
  await pipeline(createReadStream(source), hash)
  lines.push(`${hash.digest("hex")}  ${name}`)
  await copyFile(source, path.join(STAGED, name))
}

const checksums = `${lines.join("\n")}\n`
process.stdout.write(checksums)
if (process.env.GITHUB_OUTPUT) {
  const encoded = Buffer.from(checksums).toString("base64")
  appendFileSync(process.env.GITHUB_OUTPUT, `hashes-${process.platform}=${encoded}\n`)
}
