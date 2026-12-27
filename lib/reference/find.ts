import {
  contains,
  formatBlock,
  parsePrefix,
  rangeOf,
  widthOf,
  type AddressRange,
  type IpVersion,
} from "@/lib/net/cidr"
import { refang } from "@/lib/net/target"
import {
  REFERENCE_TABLES,
  sourceOf,
  subjectOf,
  TABLE_IDS,
  tableInfo,
  type ReferenceEntry,
  type TableId,
} from "./entry"
import { portsNamed } from "./service-ports"

export interface Found {
  // the thing itself: its number, its name, or the range that holds the address
  exact: ReferenceEntry[]
  // rows that mention the words
  related: ReferenceEntry[]
  // tables the search names as a whole: "dscp", "http status"
  tables: TableId[]
  // set when the search was one ip address
  address?: string
  // set when it was a network with its length: "10.0.0.0/7"
  network?: string
}

interface Indexed {
  entry: ReferenceEntry
  order: number
  name: string
  nameWords: readonly string[]
  // the key and every other way to write it
  terms: readonly string[]
  scope: ReadonlySet<string>
  words: ReadonlySet<string>
  wordList: readonly string[]
  // "1006-4094" covers every number between
  span: readonly [number, number] | null
  block: { version: IpVersion; prefix: number; range: AddressRange } | null
}

const split = (text: string) => text.split(/[^a-z0-9.+!:]+/).filter(Boolean)

const TABLE_ORDER = new Map(TABLE_IDS.map((id, index) => [id, index]))

function index(entry: ReferenceEntry, position: number): Indexed {
  const name = entry.name.toLowerCase()
  const text = [
    subjectOf(entry),
    entry.name,
    entry.note ?? "",
    entry.text,
    entry.check ?? "",
    sourceOf(entry).label,
    entry.group ?? "",
    ...(entry.aliases ?? []),
  ]
    .join(" ")
    .toLowerCase()
  const words = split(text).map((word) => word.replace(/[.:!]+$/, ""))
  const parsed =
    entry.table === "ipv4" || entry.table === "ipv6"
      ? parsePrefix(entry.key, { 4: 32, 6: 128 })
      : null
  const span = /^(\d+)-(\d+)$/.exec(entry.key)
  return {
    entry,
    order: TABLE_ORDER.get(entry.table)! * 10_000 + position,
    name,
    nameWords: split(name),
    terms: [entry.key.toLowerCase(), ...(entry.aliases ?? []).map((alias) => alias.toLowerCase())],
    scope: new Set(tableInfo(entry.table).words),
    words: new Set(words),
    wordList: words,
    span: span ? [Number(span[1]), Number(span[2])] : null,
    // the default route holds every address and says nothing about any
    block:
      parsed?.ok && parsed.block.prefix > 0
        ? {
            version: parsed.block.version,
            prefix: parsed.block.prefix,
            range: rangeOf(parsed.block),
          }
        : null,
  }
}

const cache = new WeakMap<readonly ReferenceEntry[], readonly Indexed[]>()

function indexOf(entries: readonly ReferenceEntry[]): readonly Indexed[] {
  let indexed = cache.get(entries)
  if (!indexed) {
    indexed = entries.map(index)
    cache.set(entries, indexed)
  }
  return indexed
}

// "443/tcp", ":443", "rfc1918", "169[.]254[.]1[.]1" the way the tables write them
export function normalize(query: string): string {
  return refang(query.trim())
    .toLowerCase()
    .replace(/^:(?=\d+$)/, "")
    .replace(/\b(\d+)\/(tcp|udp|sctp)\b/g, "$2 $1")
    .replace(/\b(tcp|udp|sctp)\/(\d+)\b/g, "$1 $2")
    .replace(/\brfc[- ]?(\d+)/g, "rfc $1")
    .replace(/\s+/g, " ")
}

interface Wanted {
  version: IpVersion
  range: AddressRange
  address: string | null
  network: string | null
}

// a whole address, a prefix, or the first two or three octets of one
function readAddress(query: string): Wanted | null {
  const text = query.replace(/%[\w.-]+$/, "")
  const octets = /^(\d{1,3}(?:\.\d{1,3}){1,2})\.?$/.exec(text)?.[1].split(".")
  const parsed = octets
    ? parsePrefix(
        `${[...octets, ...Array<string>(4 - octets.length).fill("0")].join(".")}/${octets.length * 8}`,
        { 4: 32, 6: 128 }
      )
    : parsePrefix(text, { 4: 32, 6: 128 })
  if (!parsed.ok) return null
  const { version, prefix } = parsed.block
  const address = prefix === widthOf(version) ? parsed.address : null
  return {
    version,
    range: rangeOf(parsed.block),
    address,
    // 1.3 is more often a version than a network
    network: address || octets || prefix === 0 ? null : formatBlock(parsed.block),
  }
}

const NUMBER = /^\d+$/
const SCOPE = 20
const PHRASE = 1000

// 0 is no match, 20 a word that only names the table, 95 and up the thing itself
function scoreToken(row: Indexed, token: string, tokens: readonly string[]): number {
  if (row.terms.includes(token)) return 100
  if (row.name === token) return 95
  if (row.scope.has(token)) return SCOPE
  if (row.nameWords.includes(token)) return 60
  if (NUMBER.test(token)) {
    const scoped = tokens.some((other) => row.scope.has(other))
    const value = Number(token)
    if (scoped && row.span && row.span[0] <= value && value <= row.span[1]) return 97
    // "icmp 3" is also its codes, 3/0 to 3/15
    if (row.terms.some((term) => term.startsWith(`${token}/`))) return 50
    // a short number alone turns up everywhere, so it has to be the thing itself
    if (token.length < 3 && tokens.length === 1) return 0
    if (row.words.has(token)) return 6
    return token.length > 2 && row.terms.some((term) => term.startsWith(token)) ? 12 : 0
  }
  if (token.length > 1 && row.terms.some((term) => term.startsWith(token))) return 45
  if (token.length > 1 && row.nameWords.some((word) => word.startsWith(token))) return 40
  if (row.words.has(token)) return 10
  return token.length > 2 && row.wordList.some((word) => word.startsWith(token)) ? 5 : 0
}

function rank(row: Indexed, query: string, tokens: readonly string[], ports: ReadonlySet<string>) {
  // 0.0.0.0 is the mask of /0, and only the wildcard of /32
  if (row.name === query) return { exact: true, total: PHRASE + 1 }
  if (row.terms.includes(query) || (row.entry.table === "ports" && ports.has(row.entry.key))) {
    return { exact: true, total: PHRASE }
  }
  const scores = tokens.map((token) => scoreToken(row, token, tokens))
  if (scores.includes(0) || scores.every((score) => score === SCOPE)) return null
  return {
    exact: scores.every((score) => score >= 95 || score === SCOPE),
    total: scores.reduce((sum, score) => sum + score, 0),
  }
}

interface Hit {
  row: Indexed
  score: number
}

const inOrder = (hits: Hit[], byScore: boolean): ReferenceEntry[] =>
  hits
    .sort(
      (a, b) =>
        Number(a.row.entry.rare ?? false) - Number(b.row.entry.rare ?? false) ||
        (byScore ? b.score - a.score : 0) ||
        a.row.order - b.row.order
    )
    .map(({ row }) => row.entry)

export function find(
  entries: readonly ReferenceEntry[],
  input: string,
  table: TableId | null = null
): Found {
  const query = normalize(input)
  if (!query) return { exact: [], related: [], tables: [] }
  const tokens = query.split(/[\s,]+/).filter(Boolean)
  const wanted = readAddress(query)
  // names people use that no table spells out: "postgres", "k8s"
  const ports = new Set(portsNamed(query).map(String))

  let exact: Hit[] = []
  const related: Hit[] = []
  const inside: Hit[] = []
  for (const row of indexOf(entries)) {
    const ranked = rank(row, query, tokens, ports)
    if (ranked?.exact) {
      exact.push({ row, score: ranked.total })
    } else if (
      wanted &&
      row.block?.version === wanted.version &&
      contains(row.block.range, wanted.range)
    ) {
      // the narrowest block says most about an address
      exact.push({ row, score: row.block.prefix })
    } else if (ranked) {
      related.push({ row, score: ranked.total })
    } else if (
      wanted?.network &&
      row.block?.version === wanted.version &&
      contains(wanted.range, row.block.range)
    ) {
      inside.push({ row, score: 0 })
    }
  }
  // 255.255.240.0 is a mask, not an address in the reserved block. 0.0.0.0 can be either
  if (
    table !== "ipv4" &&
    wanted?.address?.startsWith("255.") &&
    exact.some(({ row }) => row.entry.table === "masks")
  ) {
    exact = exact.filter(({ row }) => !row.block || row.block.prefix === 32)
  }

  return {
    // equal claims keep table order: a port before a dhcp option of the same number
    exact: inOrder(exact, wanted !== null),
    // no one range holds 10.0.0.0/7, so the ones inside it are the answer
    related: inOrder(exact.length === 0 ? [...related, ...inside] : related, true),
    tables: REFERENCE_TABLES.filter(({ label, words }) =>
      tokens.every((token) => words.includes(token) || split(label.toLowerCase()).includes(token))
    ).map(({ id }) => id),
    ...(wanted?.address && { address: wanted.address }),
    ...(wanted?.network && { network: wanted.network }),
  }
}

// the rows of one table that match, in the table's own order
export function filterEntries(
  entries: readonly ReferenceEntry[],
  input: string
): readonly ReferenceEntry[] {
  if (!input.trim()) return entries
  const { exact, related, tables } = find(entries, input)
  // "icmp" typed over the icmp table means all of it
  if (exact.length === 0 && entries[0] && tables.includes(entries[0].table)) return entries
  const kept = new Set([...exact, ...related])
  return entries.filter((entry) => kept.has(entry))
}
