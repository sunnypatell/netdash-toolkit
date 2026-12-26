// refreshes public/data/oui from the ieee registries. run it by hand, review the diff, commit it:
//   node scripts/build-oui.mjs              downloads the five files
//   node scripts/build-oui.mjs <directory>  reads them from there instead
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const SOURCE = "https://standards-oui.ieee.org"
const FILES = [
  { path: "oui/oui.txt", digits: 6 },
  { path: "oui28/mam.txt", digits: 7 },
  { path: "oui36/oui36.txt", digits: 9 },
  { path: "iab/iab.txt", digits: 9 },
  { path: "cid/cid.txt", digits: 6 },
]
// shared by thousands of small companies, so they would swamp the file they fall into
const CROWDED = new Set(["0050C2", "40D855", "70B3D5", "8C1F64"])
const FEWEST_EXPECTED = 55_000

const root = fileURLToPath(new URL("..", import.meta.url))
const target = join(root, "public", "data", "oui")

async function readSource(path) {
  const directory = process.argv[2]
  if (directory) return readFile(join(directory, path.split("/").pop()), "utf8")
  const response = await fetch(`${SOURCE}/${path}`)
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response.text()
}

const tidy = (text) => text.trim().replace(/\s+/g, " ")

function commonStart(a, b) {
  let length = 0
  while (length < a.length && a[length] === b[length]) length++
  return a.slice(0, length)
}

// a "(hex)" line, a "(base 16)" line with the name, the postal address, and the country last
function parse(text, { path, digits }) {
  const records = []
  let head = ""
  let record = null
  let lastLine = ""
  const close = () => {
    if (record && /^[A-Z]{2}$/.test(lastLine)) record.country = lastLine
    record = null
  }
  for (const line of text.split(/\r?\n/)) {
    const hex = /^([0-9A-F]{2})-([0-9A-F]{2})-([0-9A-F]{2})\s+\(hex\)/.exec(line)
    if (hex) {
      close()
      head = hex.slice(1).join("")
      continue
    }
    const base = /^([0-9A-F]{6})(?:-([0-9A-F]{6}))?\s+\(base 16\)\s*(.*)$/.exec(line)
    if (base) {
      const prefix = base[2] ? head + commonStart(base[1], base[2]) : base[1]
      if (prefix.length !== digits) throw new Error(`${path}: odd assignment ${line}`)
      record = { prefix, name: tidy(base[3]), country: "" }
      lastLine = ""
      records.push(record)
    } else if (line.trim()) {
      lastLine = tidy(line)
    } else {
      close()
    }
  }
  close()
  return records
}

function groupBy(items, keyOf) {
  const groups = new Map()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

// one organisation per line: name, country, codes
function write(records, code) {
  const lines = [...groupBy(records, ({ name, country }) => `${name}\t${country}`)].map(
    ([owner, owned]) =>
      `${owner}\t${owned
        .map(({ prefix }) => code(prefix))
        .sort()
        .join(" ")}`
  )
  return `${lines.sort().join("\n")}\n`
}

const records = []
for (const file of FILES) records.push(...parse(await readSource(file.path), file))
if (records.length < FEWEST_EXPECTED) throw new Error(`only ${records.length} assignments read`)

const shards = groupBy(records, ({ prefix }) => {
  const head = prefix.slice(0, 6)
  return CROWDED.has(head) && prefix.length > 6 ? head : prefix.slice(2, 4)
})

const date = new Date().toISOString().slice(0, 10)
await rm(target, { recursive: true, force: true })
await mkdir(join(target, date), { recursive: true })
for (const [key, group] of shards) {
  // the second octet is in the file name, so the codes leave it out
  const text = write(group, (prefix) => prefix.slice(0, 2) + prefix.slice(4))
  await writeFile(join(target, date, `${key.toLowerCase()}.txt`), text)
}
await writeFile(
  join(target, date, "all.txt"),
  write(records, (prefix) => prefix)
)

const prefixes = new Set(records.map(({ prefix }) => prefix)).size
const organisations = new Set(records.map(({ name }) => name)).size
await writeFile(
  join(root, "lib", "oui", "registry.ts"),
  `// written by scripts/build-oui.mjs; the date is also the folder under public/data/oui
export const REGISTRY = {
  date: "${date}",
  prefixes: ${prefixes},
  organisations: ${organisations},
}
`
)
console.log(`${prefixes} prefixes, ${organisations} organisations, ${shards.size} shards, ${date}`)
