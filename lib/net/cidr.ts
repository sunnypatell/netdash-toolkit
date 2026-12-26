import {
  compressIPv6,
  expandIPv6,
  intToIpv4,
  ipv4ToInt,
  isValidIPv4,
  isValidIPv6,
  netmaskToPrefix,
  parsePrefixText,
} from "@/lib/network-utils"

// one bigint representation for both families, so nothing here is written twice

export type IpVersion = 4 | 6

export interface Block {
  version: IpVersion
  // the network address, host bits zero
  base: bigint
  prefix: number
}

export const widthOf = (version: IpVersion): 32 | 128 => (version === 4 ? 32 : 128)

export function addressToBigInt(address: string): { version: IpVersion; value: bigint } | null {
  if (isValidIPv4(address)) return { version: 4, value: BigInt(ipv4ToInt(address)) }
  if (isValidIPv6(address) && !address.includes("%")) {
    return { version: 6, value: BigInt(`0x${expandIPv6(address).replaceAll(":", "")}`) }
  }
  return null
}

export function bigIntToAddress(value: bigint, version: IpVersion): string {
  if (version === 4) return intToIpv4(Number(value))
  const hex = value.toString(16).padStart(32, "0")
  return compressIPv6(hex.match(/.{4}/g)!.join(":"))
}

export const blockSize = (block: Block): bigint =>
  1n << BigInt(widthOf(block.version) - block.prefix)

export const lastAddress = (block: Block): bigint => block.base + blockSize(block) - 1n

export const formatBlock = (block: Block): string =>
  `${bigIntToAddress(block.base, block.version)}/${block.prefix}`

export function blockAt(value: bigint, prefix: number, version: IpVersion): Block {
  const host = BigInt(widthOf(version) - prefix)
  return { version, base: (value >> host) << host, prefix }
}

export type ParsedPrefix =
  | { ok: true; address: string; block: Block }
  | { ok: false; error: string; field: "address" | "prefix" }

// "10.0.0.5/22", "10.0.0.5 255.255.252.0", "2001:db8::1/48"; a bare address takes the usual length
export function parsePrefix(text: string, bare: { 4: number; 6: number }): ParsedPrefix {
  const [address, length, ...rest] = text
    .trim()
    .split(/\s*\/\s*|\s+/)
    .filter(Boolean)
  const parsed = address ? addressToBigInt(address) : null
  if (!parsed || rest.length > 0) {
    return {
      ok: false,
      field: "address",
      error: address?.includes(":")
        ? "Invalid IPv6 address. Try a full or compressed form such as 2001:db8::1/64."
        : "Invalid IPv4 address. Try four numbers from 0 to 255, such as 192.168.1.1/24.",
    }
  }
  const prefix = parseLength(length, parsed.version, bare)
  if (typeof prefix === "string") return { ok: false, field: "prefix", error: prefix }
  return { ok: true, address, block: blockAt(parsed.value, prefix, parsed.version) }
}

function parseLength(
  length: string | undefined,
  version: IpVersion,
  bare: { 4: number; 6: number }
): number | string {
  if (length === undefined) return bare[version]
  const width = widthOf(version)
  const prefix = parsePrefixText(length, width)
  if (prefix !== null) return prefix
  if (version === 4 && isValidIPv4(length)) {
    try {
      return netmaskToPrefix(length)
    } catch {
      return `Subnet mask ${length} is not contiguous: every 1 bit must come before every 0 bit.`
    }
  }
  return `Prefix length must be a whole number from 0 to ${width}${version === 4 ? ", or a mask such as 255.255.255.0" : ""}.`
}

// the blocks of the same size on either side, null at the edge of the address space
export function neighbours(block: Block): { previous: Block | null; next: Block | null } {
  const size = blockSize(block)
  const end = 1n << BigInt(widthOf(block.version))
  return {
    previous: block.base >= size ? { ...block, base: block.base - size } : null,
    next: block.base + size < end ? { ...block, base: block.base + size } : null,
  }
}

export const parentOf = (block: Block): Block | null =>
  block.prefix === 0 ? null : blockAt(block.base, block.prefix - 1, block.version)

export function halvesOf(block: Block): [Block, Block] | null {
  if (block.prefix === widthOf(block.version)) return null
  const prefix = block.prefix + 1
  const low = { ...block, prefix }
  return [low, { ...low, base: low.base + blockSize(low) }]
}

// the zones to delegate, more than one when the length is not on a label boundary
export function reverseZones(block: Block): string[] {
  const step = block.version === 4 ? 8 : 4
  const boundary = Math.max(step, Math.ceil(block.prefix / step) * step)
  const labels = boundary / step
  const count = Number(1n << BigInt(Math.max(0, boundary - block.prefix)))
  const width = BigInt(widthOf(block.version) - boundary)
  const suffix = block.version === 4 ? "in-addr.arpa" : "ip6.arpa"
  return Array.from({ length: count }, (_, index) => {
    const value = block.base + (BigInt(index) << width)
    const text =
      block.version === 4
        ? intToIpv4(Number(value)).split(".")
        : value.toString(16).padStart(32, "0").split("")
    return [...text.slice(0, labels).reverse(), suffix].join(".")
  })
}

// inclusive at both ends, so a whole address family needs no special case
export interface AddressRange {
  version: IpVersion
  start: bigint
  end: bigint
}

export const rangeOf = (block: Block): AddressRange => ({
  version: block.version,
  start: block.base,
  end: lastAddress(block),
})

export const rangeSize = (range: AddressRange): bigint => range.end - range.start + 1n

export const countAddresses = (ranges: readonly AddressRange[]): bigint =>
  ranges.reduce((sum, range) => sum + rangeSize(range), 0n)

const ascending = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0)

export const compareRanges = (a: AddressRange, b: AddressRange): number =>
  a.version - b.version || ascending(a.start, b.start) || ascending(b.end, a.end)

const VERSIONS: readonly IpVersion[] = [4, 6]

const ofVersion = (ranges: readonly AddressRange[], version: IpVersion) =>
  ranges.filter((range) => range.version === version)

// sorted, disjoint, and joined where they touch
export function mergeRanges(ranges: readonly AddressRange[]): AddressRange[] {
  const merged: AddressRange[] = []
  for (const range of [...ranges].sort(compareRanges)) {
    const last = merged.at(-1)
    if (last && last.version === range.version && range.start <= last.end + 1n) {
      if (range.end > last.end) last.end = range.end
    } else {
      merged.push({ ...range })
    }
  }
  return merged
}

// the fewest prefixes that cover exactly this range: always the largest aligned block that fits
export function rangeToBlocks(range: AddressRange): Block[] {
  const width = widthOf(range.version)
  const blocks: Block[] = []
  let start = range.start
  while (start <= range.end) {
    let hostBits = 0
    while (hostBits < width) {
      const doubled = 1n << BigInt(hostBits + 1)
      if ((start & (doubled - 1n)) !== 0n || start + doubled - 1n > range.end) break
      hostBits++
    }
    blocks.push({ version: range.version, base: start, prefix: width - hostBits })
    start += 1n << BigInt(hostBits)
  }
  return blocks
}

export const aggregate = (ranges: readonly AddressRange[]): Block[] =>
  mergeRanges(ranges).flatMap(rangeToBlocks)

export function intersectRanges(
  a: readonly AddressRange[],
  b: readonly AddressRange[]
): AddressRange[] {
  return VERSIONS.flatMap((version) => {
    const left = mergeRanges(ofVersion(a, version))
    const right = mergeRanges(ofVersion(b, version))
    const shared: AddressRange[] = []
    for (let i = 0, j = 0; i < left.length && j < right.length;) {
      const start = left[i].start > right[j].start ? left[i].start : right[j].start
      const end = left[i].end < right[j].end ? left[i].end : right[j].end
      if (start <= end) shared.push({ version, start, end })
      if (left[i].end < right[j].end) i++
      else j++
    }
    return shared
  })
}

// everything in a that is not in b
export function excludeRanges(
  a: readonly AddressRange[],
  b: readonly AddressRange[]
): AddressRange[] {
  return VERSIONS.flatMap((version) => {
    const taken = mergeRanges(ofVersion(b, version))
    const left: AddressRange[] = []
    let next = 0
    for (const range of mergeRanges(ofVersion(a, version))) {
      let start = range.start
      while (next < taken.length && taken[next].end < start) next++
      // a taken range can reach past this one, so the outer pointer stays behind it
      for (let i = next; i < taken.length && taken[i].start <= range.end; i++) {
        if (taken[i].start > start) left.push({ version, start, end: taken[i].start - 1n })
        start = taken[i].end + 1n
        next = i
      }
      if (start <= range.end) left.push({ version, start, end: range.end })
    }
    return left
  })
}

export const gapsIn = (parent: Block, used: readonly AddressRange[]): AddressRange[] =>
  excludeRanges([rangeOf(parent)], used)

export const contains = (outer: AddressRange, inner: AddressRange): boolean =>
  outer.version === inner.version && outer.start <= inner.start && inner.end <= outer.end

export const overlaps = (a: AddressRange, b: AddressRange): boolean =>
  a.version === b.version && a.start <= b.end && b.start <= a.end

export type Relation = "same" | "inside" | "contains" | "partial" | "apart"

export function relationOf(a: AddressRange, b: AddressRange): Relation {
  if (!overlaps(a, b)) return "apart"
  const inside = contains(b, a)
  const around = contains(a, b)
  return inside && around ? "same" : inside ? "inside" : around ? "contains" : "partial"
}

// how many sorted values come before this one
function countBelow(sorted: readonly bigint[], value: bigint): number {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (sorted[middle] < value) low = middle + 1
    else high = middle
  }
  return low
}

function countTouching(a: readonly AddressRange[], b: readonly AddressRange[]): number {
  let total = 0
  for (const version of VERSIONS) {
    const others = ofVersion(b, version)
    const starts = others.map((range) => range.start).sort(ascending)
    const ends = others.map((range) => range.end).sort(ascending)
    for (const range of ofVersion(a, version)) {
      total += countBelow(starts, range.end + 1n) - countBelow(ends, range.start)
    }
  }
  return total
}

export interface OverlapPairs {
  // indexes into the lists given, first list first
  pairs: Array<[number, number]>
  // exact, even when the pairs stop at the limit
  total: number
}

// overlapping entries inside one list, or between two lists when b is given
export function overlapPairs(
  a: readonly AddressRange[],
  b: readonly AddressRange[] | null,
  limit = 1000,
  // which pairs to list; the total counts them all
  keep: (a: AddressRange, b: AddressRange) => boolean = () => true
): OverlapPairs {
  const total = b ? countTouching(a, b) : (countTouching(a, a) - a.length) / 2
  const pairs: Array<[number, number]> = []
  if (total === 0) return { pairs, total }

  const sweep = [
    ...a.map((range, index) => ({ range, index, side: 0 })),
    ...(b ?? []).map((range, index) => ({ range, index, side: 1 })),
  ].sort((x, y) => compareRanges(x.range, y.range))
  const open: Array<typeof sweep> = [[], []]

  for (const item of sweep) {
    const others = open[b ? 1 - item.side : 0]
    let kept = 0
    for (const other of others) {
      if (!overlaps(other.range, item.range)) continue
      others[kept++] = other
      if (!keep(other.range, item.range)) continue
      pairs.push(b && item.side === 0 ? [item.index, other.index] : [other.index, item.index])
      if (pairs.length >= limit) return { pairs, total }
    }
    others.length = kept
    open[item.side].push(item)
  }
  return { pairs, total }
}

// one when the block is already that small
export const splitCount = (block: Block, prefix: number): bigint =>
  prefix <= block.prefix ? 1n : 1n << BigInt(prefix - block.prefix)

export function splitBlock(block: Block, prefix: number, limit = Infinity): Block[] {
  if (prefix <= block.prefix) return [block]
  const size = 1n << BigInt(widthOf(block.version) - prefix)
  const total = splitCount(block, prefix)
  const length = total > BigInt(Number.MAX_SAFE_INTEGER) ? limit : Math.min(limit, Number(total))
  return Array.from({ length }, (_, index) => ({
    version: block.version,
    base: block.base + BigInt(index) * size,
    prefix,
  }))
}

// the smallest single prefix around every range of the first one's family
export function commonParent(ranges: readonly AddressRange[]): Block | null {
  if (ranges.length === 0) return null
  const { version } = ranges[0]
  let { start, end } = ranges[0]
  for (const range of ofVersion(ranges, version)) {
    if (range.start < start) start = range.start
    if (range.end > end) end = range.end
  }
  const differing = start ^ end
  const hostBits = differing === 0n ? 0 : differing.toString(2).length
  return blockAt(start, widthOf(version) - hostBits, version)
}
