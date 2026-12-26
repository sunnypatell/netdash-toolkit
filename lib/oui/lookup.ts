import { loadAsset } from "./load"
import { REGISTRY } from "./registry"

interface Owner {
  name: string
  country: string
}

type Prefixes = ReadonlyMap<string, Owner>

export type Registration =
  | (Owner & { status: "assigned"; prefix: string; bits: 24 | 28 | 36 })
  // the owner paid the ieee not to publish its name
  | { status: "private"; prefix: string; bits: 24 | 28 | 36 }
  // inside a block the ieee splits between small companies, but this part is not taken
  | { status: "unassigned"; prefix: string }
  // the same kind of block, and too few digits to say which part
  | { status: "split"; prefix: string }
  | { status: "none" }

const FOLDER = `/data/oui/${REGISTRY.date}`
// these four blocks hold thousands of owners each, so they have files of their own
const CROWDED = new Set(["0050C2", "40D855", "70B3D5", "8C1F64"])
const IEEE_ITSELF = "IEEE Registration Authority"
// past this many small files, the whole registry is the smaller download
const MOST_SHARDS = 40

const parsed = new Map<string, Promise<Prefixes>>()

function readOwners(text: string, widen: (code: string) => string): Prefixes {
  const prefixes = new Map<string, Owner>()
  for (const line of text.split(/\r?\n/)) {
    const [name, country, codes] = line.split("\t")
    if (!codes) continue
    for (const code of codes.split(" ")) {
      const prefix = widen(code)
      // two early blocks were handed out more than once
      const earlier = prefixes.get(prefix)
      prefixes.set(
        prefix,
        earlier ? { name: `${earlier.name} or ${name}`, country } : { name, country }
      )
    }
  }
  return prefixes
}

function loadPrefixes(key: string): Promise<Prefixes> {
  const known = parsed.get(key)
  if (known) return known
  // an ordinary file is named after the second octet and leaves it out of its codes
  const second = key.length === 6 ? key.slice(2, 4) : key
  const widen = (code: string) =>
    key === "all" ? code : `${code.slice(0, 2)}${second}${code.slice(2)}`
  const prefixes = loadAsset(`${FOLDER}/${key.toLowerCase()}.txt`).then((text) =>
    readOwners(text, widen)
  )
  parsed.set(key, prefixes)
  prefixes.catch(() => parsed.delete(key))
  return prefixes
}

// a group address belongs to whoever holds the block with the group bit clear
function ownedForm(hex: string): string {
  const first = Number.parseInt(hex.slice(0, 2), 16) & 0xfe
  return first.toString(16).padStart(2, "0").toUpperCase() + hex.slice(2)
}

function shardsFor(hex: string): string[] {
  const head = hex.slice(0, 6)
  const second = hex.slice(2, 4)
  return CROWDED.has(head) && hex.length > 6 ? [head, second] : [second]
}

const BITS = { 6: 24, 7: 28, 9: 36 } as const

function match(hex: string, sources: readonly Prefixes[]): Registration {
  for (const digits of [9, 7, 6] as const) {
    const prefix = hex.slice(0, digits)
    if (prefix.length < digits) continue
    const owner = sources.map((source) => source.get(prefix)).find(Boolean)
    if (!owner) continue
    if (owner.name === "Private") return { status: "private", prefix, bits: BITS[digits] }
    if (owner.name === IEEE_ITSELF && digits === 6) {
      return { status: hex.length < 9 ? "split" : "unassigned", prefix }
    }
    return { status: "assigned", prefix, bits: BITS[digits], ...owner }
  }
  return { status: "none" }
}

export interface LookupResult {
  // an address missing from here was not checked, which is not the same as "none"
  found: ReadonlyMap<string, Registration>
  error: unknown
}

// hex is 6 to 12 upper-case digits; only the file names leave the browser
export async function lookupPrefixes(hexes: Iterable<string>): Promise<LookupResult> {
  const wanted = [...new Set(hexes)].map((hex) => ({ hex, owned: ownedForm(hex) }))
  const shards = new Set(wanted.flatMap(({ owned }) => shardsFor(owned)))
  const keys = shards.size > MOST_SHARDS ? ["all"] : [...shards]

  const loaded = new Map<string, Prefixes>()
  let error: unknown = null
  await Promise.all(
    keys.map(async (key) => {
      try {
        loaded.set(key, await loadPrefixes(key))
      } catch (reason) {
        error = reason
      }
    })
  )

  const found = new Map<string, Registration>()
  for (const { hex, owned } of wanted) {
    const sources = (loaded.has("all") ? ["all"] : shardsFor(owned)).map((key) => loaded.get(key))
    if (sources.every((source) => source !== undefined)) found.set(hex, match(owned, sources))
  }
  return { found, error }
}

export interface VendorMatch extends Owner {
  prefixes: readonly string[]
}

interface VendorRecord extends VendorMatch {
  searchable: string
}

let vendors: Promise<VendorRecord[]> | null = null

function loadVendors(): Promise<VendorRecord[]> {
  vendors ??= loadAsset(`${FOLDER}/all.txt`).then((text) =>
    text.split(/\r?\n/).flatMap((line) => {
      const [name, country, codes] = line.split("\t")
      if (!codes) return []
      return [{ name, country, prefixes: codes.split(" "), searchable: name.toLowerCase() }]
    })
  )
  vendors.catch(() => {
    vendors = null
  })
  return vendors
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// "tp link" finds TP-LINK, and two letters have to be a word of their own or "hp" is in everything
export function searchOwners<T extends { searchable: string; prefixes: readonly string[] }>(
  records: readonly T[],
  query: string
): T[] {
  const words = query
    .toLowerCase()
    .split(/[\s,-]+/)
    .filter(Boolean)
  if (words.length === 0) return []
  const tests = words.map(
    (word) => new RegExp(word.length < 3 ? `\\b${escape(word)}\\b` : escape(word))
  )
  const starts = (record: T) => (record.searchable.startsWith(words[0]) ? 0 : 1)
  return records
    .filter((record) => tests.every((test) => test.test(record.searchable)))
    .sort((a, b) => starts(a) - starts(b) || b.prefixes.length - a.prefixes.length)
}

export async function searchVendors(query: string): Promise<VendorMatch[]> {
  return searchOwners(await loadVendors(), query)
}

export function blockRange(prefix: string): { first: string; last: string; size: number } {
  return {
    first: prefix.padEnd(12, "0"),
    last: prefix.padEnd(12, "F"),
    size: 16 ** (12 - prefix.length),
  }
}

// what the ieee calls a block of this size
export function blockName(prefix: string): string {
  if (prefix.length === 7) return "MA-M, medium"
  if (prefix.length === 9) {
    return /^(?:0050C2|40D855)/.test(prefix) ? "IAB, small (no longer sold)" : "MA-S, small"
  }
  // aa-00-0x went to dec long before company ids existed
  return prefix[1] === "A" && !prefix.startsWith("AA00") ? "CID, a company ID" : "MA-L, large"
}

const regions = new Intl.DisplayNames(["en"], { type: "region" })

export function countryName(code: string): string {
  try {
    return code ? (regions.of(code) ?? code) : ""
  } catch {
    return code
  }
}
