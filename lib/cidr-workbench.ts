import type { ListEntry, ParsedList } from "@/lib/cidr-list"
import {
  aggregate,
  commonParent,
  compareRanges,
  contains,
  countAddresses,
  excludeRanges,
  formatBlock,
  gapsIn,
  intersectRanges,
  mergeRanges,
  overlapPairs,
  overlaps,
  rangeOf,
  rangeToBlocks,
  relationOf,
  splitBlock,
  splitCount,
  widthOf,
  type AddressRange,
  type Block,
  type Relation,
} from "@/lib/net/cidr"

export const OPERATIONS = [
  "merge",
  "exclude",
  "compare",
  "overlaps",
  "free",
  "convert",
  "split",
] as const

export type Operation = (typeof OPERATIONS)[number]

// more than anyone reads, and still quick to build and copy
export const SPLIT_LIMIT = 65_536
export const PAIR_LIMIT = 500

export interface Group {
  id: string
  title: string
  blocks: Block[]
  empty: string
}

export interface OverlapRow {
  first: ListEntry
  second: ListEntry
  relation: Exclude<Relation, "apart">
  shared: AddressRange
}

export interface ConvertedRow {
  entry: ListEntry
  blocks: Block[]
}

export interface Outcome {
  sentence: string
  // what else is worth knowing about this answer, one fact per line
  details: string[]
  groups: Group[]
  overlaps?: { rows: OverlapRow[]; total: number }
  converted?: ConvertedRow[]
}

export interface OperationInput {
  a: ListEntry[]
  b: ListEntry[]
  // free space: the block to look inside, or null for the smallest one around the list
  parent: Block | null
  // split: the new length. free space: the size wanted, or null
  length: number | null
}

const HUGE = 10n ** 15n
const NETWORK_64 = 1n << 64n

export function formatCount(value: bigint | number): string {
  const number = BigInt(value)
  if (number < HUGE) return number.toLocaleString("en-US")
  const power = number.toString(2).length - 1
  if (number === 1n << BigInt(power)) return `2^${power}`
  // the nearest power: 2^64 - 1 is about 2^64, not half of it
  return `about 2^${number * number > 1n << BigInt(2 * power + 1) ? power + 1 : power}`
}

export const counted = (value: bigint | number, one: string, many = `${one}s`): string =>
  `${formatCount(value)} ${BigInt(value) === 1n ? one : many}`

// what a pasted list held beside its entries, in sentences
export function readingNotes({
  hostBits,
  anyLines,
  asides,
}: Pick<ParsedList, "hostBits" | "anyLines" | "asides">): string[] {
  const notes: string[] = []
  if (hostBits > 0) {
    notes.push(
      `${counted(hostBits, "entry has", "entries have")} a host address, so the network around it was used.`
    )
  }
  if (anyLines > 0) notes.push(`"any" was left out on ${counted(anyLines, "line")}.`)
  if (asides > 0) {
    notes.push(
      `${counted(asides, "next hop, gateway, broadcast or area number was", "next hops, gateways, broadcasts or area numbers were")} left out.`
    )
  }
  return notes
}

// how much ipv6 space this is in /64 networks, or null when it is less than one
export function countNetworks(value: bigint): string | null {
  if (value < NETWORK_64) return null
  const text = formatCount((value + NETWORK_64 / 2n) / NETWORK_64)
  return value % NETWORK_64 === 0n || text.startsWith("about") ? text : `about ${text}`
}

// the same with its unit, or in addresses when it is less than one network
export function describeV6(value: bigint, family = ""): string {
  const networks = countNetworks(value)
  if (networks === null) return counted(value, `${family}address`, `${family}addresses`)
  return `${networks} ${family}/64 ${/^(?:about )?1$/.test(networks) ? "network" : "networks"}`
}

// ipv4 and ipv6 are never added together: the sum would mean nothing
export function describeSize(ranges: readonly AddressRange[]): string {
  const v4 = countAddresses(ranges.filter((range) => range.version === 4))
  const v6 = countAddresses(ranges.filter((range) => range.version === 6))
  const family = v4 > 0n && v6 > 0n
  const parts: string[] = []
  if (v4 > 0n || v6 === 0n)
    parts.push(
      counted(v4, family ? "IPv4 address" : "address", family ? "IPv4 addresses" : "addresses")
    )
  if (v6 > 0n) parts.push(describeV6(v6, "IPv6 "))
  return parts.join(" and ")
}

const prefixes = (count: bigint | number) => counted(count, "prefix", "prefixes")
const entries = (count: bigint | number) => counted(count, "entry", "entries")
const ranges = (list: readonly ListEntry[]) => list.map((entry) => entry.range)

export function runOperation(operation: Operation, input: OperationInput): Outcome {
  switch (operation) {
    case "merge":
      return merge(input.a)
    case "exclude":
      return exclude(input.a, input.b)
    case "compare":
      return compare(input.a, input.b)
    case "overlaps":
      return findOverlaps(input.a)
    case "free":
      return freeSpace(input.a, input.parent, input.length)
    case "convert":
      return convert(input.a)
    case "split":
      return split(input.a, input.length ?? 24)
  }
}

function merge(list: ListEntry[]): Outcome {
  const all = ranges(list)
  const blocks = aggregate(all)
  const saved = list.length - blocks.length
  const size = describeSize(mergeRanges(all))
  const covered = coveredByOthers(all)
  const given = new Set(all.map(keyOf))
  const unchanged = saved === 0 && blocks.every((block) => given.has(keyOf(rangeOf(block))))
  return {
    sentence:
      saved > 0
        ? `${entries(list.length)} merge into ${prefixes(blocks.length)}, ${formatCount(saved)} fewer, covering ${size}.`
        : unchanged
          ? `This list is already as short as it gets: ${prefixes(blocks.length)} covering ${size}.`
          : `${entries(list.length)} ${list.length === 1 ? "needs" : "need"} ${prefixes(blocks.length)} to cover ${size} exactly.`,
    details:
      covered > 0
        ? [
            `${entries(covered)} added nothing, because the rest of the list already covered ${covered === 1 ? "it" : "them"}.`,
          ]
        : [],
    groups: [{ id: "merged", title: "Merged list", blocks, empty: "Nothing to merge." }],
  }
}

// duplicates and entries that sit inside a larger one, walking largest first at each address
function coveredByOthers(all: readonly AddressRange[]): number {
  let covered = 0
  let widest: AddressRange | null = null
  for (const range of [...all].sort(compareRanges)) {
    if (widest && contains(widest, range)) covered++
    else if (!widest || range.version !== widest.version || range.end > widest.end) widest = range
  }
  return covered
}

function exclude(a: ListEntry[], b: ListEntry[]): Outcome {
  const left = excludeRanges(ranges(a), ranges(b))
  const removed = intersectRanges(ranges(a), ranges(b))
  const blocks = left.flatMap(rangeToBlocks)
  const misses = b.length - touching(b, a)
  return {
    sentence:
      removed.length === 0
        ? `B does not touch A, so nothing comes out: A covers ${describeSize(left)}.`
        : blocks.length === 0
          ? "Nothing is left: B covers all of A."
          : `A without B is ${prefixes(blocks.length)} covering ${describeSize(left)}. ${describeSize(removed)} came out.`,
    details:
      misses > 0 && removed.length > 0
        ? [`${entries(misses)} in B ${misses === 1 ? "is" : "are"} not in A at all.`]
        : [],
    groups: [{ id: "left", title: "A without B", blocks, empty: "Nothing is left." }],
  }
}

const touching = (list: ListEntry[], others: ListEntry[]): number => {
  const merged = mergeRanges(ranges(others))
  return list.filter((entry) => intersects(merged, entry.range)).length
}

// binary search over sorted, disjoint ranges
function intersects(merged: readonly AddressRange[], range: AddressRange): boolean {
  let low = 0
  let high = merged.length
  while (low < high) {
    const middle = (low + high) >>> 1
    const candidate = merged[middle]
    if (overlaps(candidate, range)) return true
    const before =
      candidate.version < range.version ||
      (candidate.version === range.version && candidate.end < range.start)
    if (before) low = middle + 1
    else high = middle
  }
  return false
}

function compare(a: ListEntry[], b: ListEntry[]): Outcome {
  const left = ranges(a)
  const right = ranges(b)
  const both = intersectRanges(left, right)
  const onlyA = excludeRanges(left, right)
  const onlyB = excludeRanges(right, left)
  const sentence =
    both.length === 0
      ? `A and B have nothing in common: ${describeSize(onlyA)} in A, ${describeSize(onlyB)} in B.`
      : onlyA.length === 0 && onlyB.length === 0
        ? `A and B cover exactly the same ${describeSize(both)}.`
        : onlyA.length === 0
          ? `B covers everything in A and adds ${describeSize(onlyB)}.`
          : onlyB.length === 0
            ? `A covers everything in B and adds ${describeSize(onlyA)}.`
            : `A and B share ${describeSize(both)}. Only in A: ${describeSize(onlyA)}. Only in B: ${describeSize(onlyB)}.`

  const uniqueA = unique(a)
  const uniqueB = unique(b)
  // identical entries could fill the limit and push every partial match out of the table
  const found = overlapPairs(
    ranges(uniqueA),
    ranges(uniqueB),
    PAIR_LIMIT,
    (x, y) => keyOf(x) !== keyOf(y)
  )
  const same = countSame(uniqueA, uniqueB)
  return {
    sentence,
    details: [],
    groups: [
      {
        id: "only-a",
        title: "Only in A",
        blocks: onlyA.flatMap(rangeToBlocks),
        empty: "Nothing is only in A.",
      },
      {
        id: "only-b",
        title: "Only in B",
        blocks: onlyB.flatMap(rangeToBlocks),
        empty: "Nothing is only in B.",
      },
      {
        id: "both",
        title: "In both",
        blocks: both.flatMap(rangeToBlocks),
        empty: "Nothing is in both.",
      },
    ],
    overlaps: {
      rows: found.pairs.map(([i, j]) => toRow(uniqueA[i], uniqueB[j])),
      total: found.total - same,
    },
  }
}

const keyOf = (range: AddressRange) => `${range.version}:${range.start}:${range.end}`

function unique(list: ListEntry[]): ListEntry[] {
  const seen = new Set<string>()
  return list.filter((entry) => {
    const key = keyOf(entry.range)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function countSame(a: ListEntry[], b: ListEntry[]): number {
  const keys = new Set(a.map((entry) => keyOf(entry.range)))
  return b.filter((entry) => keys.has(keyOf(entry.range))).length
}

function toRow(first: ListEntry, second: ListEntry): OverlapRow {
  const relation = relationOf(first.range, second.range) as OverlapRow["relation"]
  return { first, second, relation, shared: intersectRanges([first.range], [second.range])[0] }
}

function findOverlaps(list: ListEntry[]): Outcome {
  const { pairs, total } = overlapPairs(ranges(list), null, PAIR_LIMIT)
  // read in the order of the list, whichever address sorts first
  const rows = pairs.map(([i, j]) =>
    list[i].line <= list[j].line ? toRow(list[i], list[j]) : toRow(list[j], list[i])
  )
  const duplicates = list.length - unique(list).length
  return {
    sentence:
      total === 0
        ? list.length === 1
          ? "One entry cannot overlap anything. Add more to compare them."
          : `No overlaps: all ${entries(list.length)} are separate.`
        : `${counted(total, "overlap")} among ${entries(list.length)}.`,
    details:
      duplicates > 0
        ? [`${entries(duplicates)} ${duplicates === 1 ? "repeats" : "repeat"} an earlier one.`]
        : [],
    groups: [],
    overlaps: { rows, total },
  }
}

// a list that spans 10.x and 192.168.x has no useful common parent, so start from its first entry
export function suggestParent(list: readonly ListEntry[]): Block | null {
  if (list.length === 0) return null
  const first = list[0].range
  const site = BigInt(widthOf(first.version) - (first.version === 4 ? 8 : 32))
  const near = ranges(list as ListEntry[]).filter(
    (range) => range.version === first.version && range.start >> site === first.start >> site
  )
  return commonParent(near.length > 0 ? near : [first])
}

function freeSpace(list: ListEntry[], given: Block | null, length: number | null): Outcome {
  const parent = given ?? suggestParent(list)!
  const whole = rangeOf(parent)
  const free = gapsIn(parent, ranges(list))
  const blocks = free.flatMap(rangeToBlocks)
  const name = formatBlock(parent)
  const outside = list.filter((entry) => !contains(whole, entry.range)).length
  const details: string[] = []

  if (length !== null && blocks.length > 0) {
    const fit = blocks.find((block) => block.prefix <= length)
    details.push(
      length < parent.prefix
        ? `A /${length} is larger than ${name} itself.`
        : length > widthOf(parent.version)
          ? `IPv${parent.version} has no /${length}: its smallest size is /${widthOf(parent.version)}.`
          : fit
            ? `The next free /${length} is ${formatBlock({ ...fit, prefix: length })}.`
            : `There is no free /${length}: the largest free block is a /${largest(blocks).prefix}.`
    )
  }
  if (outside > 0) {
    details.push(
      `${entries(outside)} ${outside === 1 ? "reaches" : "reach"} outside ${name}; only the part inside counts.`
    )
  }
  return {
    sentence:
      blocks.length === 0
        ? `${name} is full.`
        : `${name} has ${describeSize(free)} free, ${percentOf(countAddresses(free), countAddresses([whole]))} of it. The largest free block is ${formatBlock(largest(blocks))}.`,
    details,
    groups: [{ id: "free", title: "Free blocks", blocks, empty: "No free space." }],
  }
}

const largest = (blocks: readonly Block[]): Block =>
  blocks.reduce((best, block) => (block.prefix < best.prefix ? block : best))

export function percentOf(part: bigint, whole: bigint): string {
  if (part === 0n) return "0%"
  if (part === whole) return "100%"
  const share = Number((part * 100_000n) / whole) / 1000
  // neither end is reached unless it is exact
  if (share < 0.1) return "under 0.1%"
  if (share > 99.9) return "over 99.9%"
  return `${share.toFixed(1)}%`
}

function convert(list: ListEntry[]): Outcome {
  const converted = list.map((entry) => ({ entry, blocks: rangeToBlocks(entry.range) }))
  const blocks = converted.flatMap((row) => row.blocks)
  const [only] = converted
  return {
    sentence:
      converted.length === 1
        ? only.blocks.length === 1
          ? `This is exactly ${formatBlock(only.blocks[0])}, ${describeSize([only.entry.range])}.`
          : `This range needs ${prefixes(only.blocks.length)} to cover its ${describeSize([only.entry.range])} exactly.`
        : `${entries(list.length)} become ${prefixes(blocks.length)}, each converted on its own.`,
    details: [],
    groups: [{ id: "converted", title: "Prefixes", blocks, empty: "Nothing to convert." }],
    converted,
  }
}

function split(list: ListEntry[], length: number): Outcome {
  const source = list.flatMap((entry) => rangeToBlocks(entry.range))
  const cut = source.filter((block) => length > block.prefix && length <= widthOf(block.version))
  const cuttable = new Set(cut)
  const kept = source.length - cut.length
  const total = source.reduce(
    (sum, block) => sum + (cuttable.has(block) ? splitCount(block, length) : 1n),
    0n
  )
  const blocks: Block[] = []
  for (const block of source) {
    const room = SPLIT_LIMIT - blocks.length
    if (room <= 0) break
    for (const part of cuttable.has(block) ? splitBlock(block, length, room) : [block]) {
      blocks.push(part)
    }
  }
  const details: string[] = []
  if (total > BigInt(blocks.length)) {
    details.push(`Only the first ${formatCount(blocks.length)} are listed here and in the export.`)
  }
  if (kept > 0 && cut.length > 0) {
    details.push(
      `${prefixes(kept)} cannot be cut to /${length} and ${kept === 1 ? "is" : "are"} listed unchanged.`
    )
  }
  const what = source.length === 1 ? formatBlock(source[0]) : entries(list.length)
  return {
    sentence:
      cut.length === 0
        ? `Nothing to split: ${source.length === 1 ? `${what} is` : "every entry is"} already /${length} or smaller, or cannot be cut that far.`
        : `${what} ${list.length === 1 ? "splits" : "split"} into ${prefixes(total)}${kept === 0 ? ` of /${length} size` : ""}.`,
    details,
    groups: [{ id: "split", title: `Split to /${length}`, blocks, empty: "Nothing to split." }],
  }
}
