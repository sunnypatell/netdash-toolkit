import { COMMENT_LINE, parseCidrList, TRAILING_COMMENT, type ParsedList } from "@/lib/cidr-list"
import {
  bigIntToAddress,
  blockAt,
  formatBlock,
  overlapPairs,
  rangeToBlocks,
  widthOf,
  type AddressRange,
  type Block,
  type IpVersion,
} from "@/lib/net/cidr"
import { refang, reverseName } from "@/lib/net/target"
import { LIST_FORMAT, type ListFormatId } from "@/lib/list-format"

// a browser holds the whole file in memory before it saves it, and this is a /8
export const DOWNLOAD_MAX = 16_777_216n
export const COPY_MAX = 65_536n
export const PAGE_SIZE = 256n

export interface RangeEntry {
  text: string
  range: AddressRange
  // set when the entry was written as one prefix, not as a first and a last address
  block: Block | null
  // set when the octets vary on their own, as in 10.0.1-3.1: the range is only its outline
  octets: number[][] | null
}

export interface RangeProblem {
  text: string
  reason: string
}

const OCTET = /^(?:\*|x|\d{1,3}(?:-\d{1,3})?)$/i

function octetValues(text: string): number[] | null {
  if (/^[*x]$/i.test(text)) return numbersBetween(0, 255)
  const [first, last = first] = text.split("-").map(Number)
  return first <= last && last <= 255 ? numbersBetween(first, last) : null
}

const numbersBetween = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index)

// 10.0.1-3.*, the way nmap writes targets; plain addresses are left to the list parser
function readPattern(token: string): RangeEntry | RangeProblem | null {
  const parts = token.split(".")
  // a star on its own is a bullet
  if (parts.length === 1) return null
  if (parts.length === 4 && parts.every((part) => /^\d+$/.test(part))) return null
  const short = parts.length < 4 && parts.at(-1) === "*"
  const full = short ? [...parts, "*", "*", "*"].slice(0, 4) : parts
  if (full.length !== 4 || !full.every((part) => OCTET.test(part))) return null

  const octets = full.map(octetValues)
  if (!octets.every((values) => values !== null)) {
    return {
      text: token,
      reason: "Each part runs from a low number to a higher one, up to 255, as in 10.0.1-3.*",
    }
  }
  const join = (pick: (values: number[]) => number) =>
    octets.reduce((sum, values) => sum * 256n + BigInt(pick(values)), 0n)
  const range = {
    version: 4 as const,
    start: join((values) => values[0]),
    end: join((values) => values[values.length - 1]),
  }
  const size = octets.reduce((product, values) => product * BigInt(values.length), 1n)
  const contiguous = size === range.end - range.start + 1n
  return {
    text: token,
    range,
    block: contiguous && !token.includes("-") ? asBlock(range) : null,
    octets: contiguous ? null : octets,
  }
}

function asBlock(range: AddressRange): Block | null {
  const size = range.end - range.start + 1n
  if ((size & (size - 1n)) !== 0n || range.start % size !== 0n) return null
  return blockAt(range.start, widthOf(range.version) - (size.toString(2).length - 1), range.version)
}

export interface RangeList extends Pick<ParsedList, "hostBits" | "anyLines" | "asides"> {
  entries: RangeEntry[]
  problems: RangeProblem[]
}

export function readRanges(text: string): RangeList {
  const found: Array<{ line: number; read: RangeEntry | RangeProblem }> = []
  const rest = refang(text)
    .split(/\r\n|\r|\n/)
    .map((raw, index) => {
      if (COMMENT_LINE.test(raw)) return raw
      const tokens = raw.replace(TRAILING_COMMENT, "").split(/[\s,;]+/)
      const left = tokens.filter((token) => {
        const read = readPattern(token)
        if (read) found.push({ line: index + 1, read })
        return !read
      })
      // with no pattern on the line, its own separators still mean something to the list parser
      return left.length === tokens.length ? raw : left.join(" ")
    })
  // read in one piece: a routing table says some things once for the lines below
  const { entries, problems, hostBits, anyLines, asides } = parseCidrList(rest.join("\n"))
  for (const { line, text: written, range, span } of entries) {
    const block = span ? null : asBlock(range)
    found.push({ line, read: { text: written, range, block, octets: null } })
  }
  for (const { line, text: written, reason } of problems) {
    found.push({ line, read: { text: written, reason } })
  }
  found.sort((a, b) => a.line - b.line)
  return {
    entries: found.flatMap(({ read }) => ("range" in read ? [read] : [])),
    problems: found.flatMap(({ read }) => ("reason" in read ? [read] : [])),
    hostBits,
    anyLines,
    asides,
  }
}

// a /31 is a point-to-point link (rfc 3021) and a /32 is one host: neither has ends to leave out
export const hasEnds = ({ block }: RangeEntry): boolean =>
  block !== null && block.version === 4 && block.prefix <= 30

export interface ListOptions {
  includeNetwork: boolean
  includeBroadcast: boolean
  // keep only addresses whose last number is one of these; null keeps all
  lastOctets: readonly number[] | null
  every: number
  descending: boolean
}

export const EVERYTHING: ListOptions = {
  includeNetwork: true,
  includeBroadcast: true,
  lastOctets: null,
  every: 1,
  descending: false,
}

interface Run {
  count: bigint
  at: (index: bigint) => bigint
}

function contiguous(start: bigint, end: bigint): Run {
  return { count: end < start ? 0n : end - start + 1n, at: (index) => start + index }
}

// counted by arithmetic rather than walked, so a /8 answers as fast as a /24
function onlyLastOctets(start: bigint, end: bigint, octets: readonly number[]): Run {
  const each = BigInt(octets.length)
  const upTo = (value: bigint) =>
    (value >> 8n) * each + BigInt(octets.filter((octet) => octet <= Number(value & 255n)).length)
  const before = start === 0n ? 0n : upTo(start - 1n)
  return {
    count: end < start || each === 0n ? 0n : upTo(end) - before,
    at: (index) => {
      const nth = before + index
      return ((nth / each) << 8n) + BigInt(octets[Number(nth % each)])
    },
  }
}

function combinations(octets: readonly (readonly number[])[]): Run {
  return {
    count: octets.reduce((product, values) => product * BigInt(values.length), 1n),
    at: (index) => {
      let left = index
      let value = 0n
      for (let position = 3; position >= 0; position--) {
        const values = octets[position]
        const size = BigInt(values.length)
        value |= BigInt(values[Number(left % size)]) << BigInt(8 * (3 - position))
        left /= size
      }
      return value
    },
  }
}

function runOf(entry: RangeEntry, options: ListOptions): Run {
  const last = entry.range.version === 4 ? options.lastOctets : null
  if (entry.octets) {
    const [a, b, c, d] = entry.octets
    return combinations([a, b, c, last ? d.filter((octet) => last.includes(octet)) : d])
  }
  const ends = hasEnds(entry)
  const start = entry.range.start + (ends && !options.includeNetwork ? 1n : 0n)
  const end = entry.range.end - (ends && !options.includeBroadcast ? 1n : 0n)
  return last ? onlyLastOctets(start, end, last) : contiguous(start, end)
}

export interface ListedAddress {
  version: IpVersion
  value: bigint
  // the length of the prefix it was listed from, or a host length
  prefix: number
}

export interface Selection {
  count: bigint
  at: (index: bigint) => ListedAddress
}

export function selectAddresses(
  entries: readonly RangeEntry[],
  options: ListOptions = EVERYTHING
): Selection {
  const runs = entries.map((entry) => ({ entry, run: runOf(entry, options) }))
  const total = runs.reduce((sum, { run }) => sum + run.count, 0n)
  const every = BigInt(options.every)
  const count = (total + every - 1n) / every
  return {
    count,
    at: (index) => {
      let left = (options.descending ? count - 1n - index : index) * every
      for (const { entry, run } of runs) {
        if (left < run.count) {
          const { version } = entry.range
          return {
            version,
            value: run.at(left),
            prefix: entry.block?.prefix ?? widthOf(version),
          }
        }
        left -= run.count
      }
      throw new RangeError("No such address in this list")
    },
  }
}

// "1-50, 100, 254" as sorted numbers, or null when it is something else
export function parseNumbers(text: string, min: number, max: number): number[] | null {
  const wanted = new Set<number>()
  const parts = text
    .replace(/\s*-\s*/g, "-")
    .split(/[\s,;]+/)
    .filter(Boolean)
  if (parts.length === 0) return null
  for (const part of parts) {
    const match = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(part)
    if (!match) return null
    const first = Number(match[1])
    const last = Number(match[2] ?? match[1])
    if (first < min || last > max || first > last) return null
    for (let value = first; value <= last; value++) wanted.add(value)
  }
  return [...wanted].sort((a, b) => a - b)
}

export const PLAIN_LINE = "{ip}"

// {ip}, {prefix}, {n} and {ptr} are filled in, anything else is copied through
export function fillLine(line: string, address: ListedAddress, index: bigint): string {
  const ip = bigIntToAddress(address.value, address.version)
  if (line === PLAIN_LINE) return ip
  return line.replace(/\{(ip|prefix|n|ptr)\}/g, (_, name: string) => {
    if (name === "ip") return ip
    if (name === "prefix") return String(address.prefix)
    return name === "n" ? String(index + 1n) : reverseName(ip)
  })
}

export function pageOf(
  selection: Selection,
  page: bigint,
  line: string,
  size = PAGE_SIZE
): string[] {
  const start = page * size
  const length = selection.count - start < size ? selection.count - start : size
  return Array.from({ length: Number(length) }, (_, offset) => {
    const index = start + BigInt(offset)
    return fillLine(line, selection.at(index), index)
  })
}

// unlike a timer, a message is not slowed to once a second in a background tab
const breathe = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      resolve()
    }
    port2.postMessage(null)
  })

const LINES_PER_PIECE = 8192

interface FileOptions {
  format: ListFormatId
  line: string
  signal: AbortSignal
  onProgress: (done: number) => void
}

// written in short pieces, so the page keeps answering while a long list is made
export async function buildListFile(selection: Selection, options: FileOptions): Promise<Blob> {
  const { open, separator, close, quote, mime } = LIST_FORMAT[options.format]
  const total = Number(selection.count < DOWNLOAD_MAX ? selection.count : DOWNLOAD_MAX)
  const pieces: Blob[] = [new Blob([open])]
  for (let done = 0; done < total; done += LINES_PER_PIECE) {
    const length = Math.min(LINES_PER_PIECE, total - done)
    const lines = new Array<string>(length)
    for (let offset = 0; offset < length; offset++) {
      const index = BigInt(done + offset)
      lines[offset] = quote(fillLine(options.line, selection.at(index), index))
    }
    pieces.push(new Blob([done === 0 ? "" : separator, lines.join(separator)]))
    options.onProgress((done + length) / total)
    await breathe()
    options.signal.throwIfAborted()
  }
  pieces.push(new Blob([close]))
  return new Blob(pieces, { type: `${mime};charset=utf-8` })
}

// how a range that is not one prefix looks in a config that only takes prefixes
export function prefixesFor(entry: RangeEntry): string[] | null {
  if (entry.block || entry.octets) return null
  return rangeToBlocks(entry.range).map(formatBlock)
}

// how many pairs of entries share addresses, which would then be listed twice
export const repeats = (entries: readonly RangeEntry[]): number =>
  overlapPairs(
    entries.filter((entry) => !entry.octets).map((entry) => entry.range),
    null,
    1
  ).total
