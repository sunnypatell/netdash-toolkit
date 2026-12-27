import { countNetworks, counted, describeV6, formatCount, percentOf } from "@/lib/cidr-workbench"
import {
  blockAt,
  blockSize,
  commonParent,
  contains,
  formatBlock,
  gapsIn,
  lastAddress,
  overlapPairs,
  parsePrefix,
  rangeOf,
  rangeToBlocks,
  widthOf,
  type Block,
  type IpVersion,
} from "@/lib/net/cidr"
import { parsePrefixText } from "@/lib/network-utils"

export const GATEWAYS = ["first", "last", "none"] as const
export type GatewayRule = (typeof GATEWAYS)[number]

export interface PlanOptions {
  // percent added to every host count
  growth: number
  gateway: GatewayRule
}

// one line of the list: a host count, a prefix length, or a subnet that already exists
export interface SubnetRequest {
  name: string
  note?: string
  hosts?: number
  prefix?: number
  at?: Block
}

export interface RequestProblem {
  line: number
  text: string
  reason: string
}

export interface PlannedSubnet {
  name: string
  note?: string
  // as asked for; undefined when the line gave a prefix instead
  hosts?: number
  // hosts with growth and the gateway added
  needed?: number
  fixed: boolean
  block: Block
  first: bigint
  last: bigint
  gateway: bigint | null
  // ipv4 only: an ipv6 subnet is never counted in hosts
  usable: number | null
  spare: number | null
}

export interface NeededSize {
  name: string
  hosts?: number
  needed?: number
  prefix: number
  placed: boolean
}

export interface Plan {
  parent: Block
  // in address order
  subnets: PlannedSubnet[]
  free: Block[]
  used: bigint
  // the smallest block around every subnet, for a closer look when the parent is mostly empty
  focus: Block | null
}

export type PlanResult =
  | { ok: true; plan: Plan }
  | {
      ok: false
      reason: string
      // what would make it fit, one suggestion per line
      ways: string[]
      // the smallest parent that holds everything, when growing the parent is enough
      parent: Block | null
      needs: NeededSize[]
    }

export const MAX_SUBNETS = 2000

const UNITS = /^(?:hosts?|users?|devices?|clients?|seats?|people|ips?|addresses|needed|required)$/i
const FILLER = /^(?:needs|x|\u00d7|for|with|=|:|-|\u2013|\u2014)$/i
const COPIES = /^[x\u00d7](\d{1,4})$/i
const COPIES_FIRST = /^(\d{1,4})\s*[x\u00d7]\s+(?=\S)/i
const BULLET = /^[-*\u2022]\s+/
const NETWORK = /^(?:\d+(?:\.\d+){3}|[0-9a-f]*:[0-9a-f]*:[0-9a-f:.]*)(?:\/|\s+\d)/i

// "Sales 50", "Links /31 x4", "Old LAN 10.0.4.0/24", "Guest,200,first floor", "Lab 20 # note"
export function parseRequests(text: string): {
  requests: SubnetRequest[]
  problems: RequestProblem[]
} {
  const requests: SubnetRequest[] = []
  const problems: RequestProblem[] = []
  let unnamed = 0
  let sheet: Sheet | null = null
  let unused: RequestProblem | null = null

  text.split(/\r\n|\r|\n/).forEach((raw, index) => {
    const line = raw.trim().replace(BULLET, "")
    if (!line || /^(?:#|\/\/|!)/.test(line)) return
    const fail = (reason: string) => problems.push({ line: index + 1, text: line, reason })

    const [body, comment] = splitNote(line)
    const heading = requests.length === 0 ? readSheet(body) : null
    if (heading) {
      if (unused) problems.push(unused)
      sheet = heading
      unused = { line: index + 1, text: line, reason: NO_SIZE }
      return
    }
    // the rule under the heading of a markdown table
    if (sheet && /^[\s|:=+-]+$/.test(body)) return
    const row = sheet && readRow(body, sheet)
    if (row) unused = null
    const read = row ?? readDelimited(body) ?? readWords(body)
    if (!read) return void fail(NO_SIZE)
    if ("reason" in read) return void fail(read.reason)

    const note = [read.note, comment].filter(Boolean).join(", ") || undefined
    const copies = read.copies ?? 1
    if (copies < 1) return void fail("Repeat a line at least once, as in Links /31 x4.")
    if (copies > 1 && read.size.at) return void fail("An existing subnet can only be listed once.")
    if (requests.length + copies > MAX_SUBNETS) {
      return void fail(`A plan holds up to ${MAX_SUBNETS.toLocaleString("en-US")} subnets.`)
    }
    for (let copy = 1; copy <= copies; copy++) {
      const name = read.name && (copies > 1 ? `${read.name} ${copy}` : read.name)
      requests.push({
        name: name || `Subnet ${++unnamed}`,
        ...read.size,
        ...(note ? { note } : {}),
      })
    }
  })
  if (unused) problems.push(unused)
  return { requests, problems: problems.sort((a, b) => a.line - b.line) }
}

const NO_SIZE = "No host count or prefix. Write it as Sales 50 or Links /30."
const SEVERAL = "This reads as several subnets. Put each one on a line of its own."

type Size = Pick<SubnetRequest, "hosts" | "prefix" | "at">
type ReadLine = { name: string; size: Size; note?: string; copies?: number } | { reason: string }

// a # only starts a note between spaces, so "Lab #3 50" keeps its name
function splitNote(line: string): [string, string | undefined] {
  const at = /\s#\s+/.exec(line)
  return at
    ? [line.slice(0, at.index), line.slice(at.index + at[0].length).trim()]
    : [line, undefined]
}

const ungroup = (text: string) => text.replace(/(\d),(?=\d{3}(?!\d))/g, "$1")

const DELIMITERS = ["\t", "|", ";", ","]
const fieldsOf = (line: string, delimiter: string): string[] =>
  line
    // "Sales, east" in quotes is one cell, and so is "1,000"
    .replace(/"[^"]*"/g, (cell) => ungroup(cell).split(delimiter).join(" ").replace(/\s+/g, " "))
    .split(delimiter)
    .map((field) => field.trim().replace(/^"([^"]*)"$/, "$1"))

const COUNT_COLUMN =
  /\b(?:hosts|users|devices|clients|seats|people|ips|addresses)\b|\b(?:host|user|device|client) (?:count|number)\b|^(?:size|count|quantity|needed|required)$/i
const PREFIX_COLUMN = /^(?:prefix|cidr)(?: ?len(?:gth)?)?$/i

// a heading such as "Name  VLAN  Hosts", which says what each column of the rows below holds
interface Sheet {
  delimiter: string
  fields: string[]
  size: number
}

function readSheet(line: string): Sheet | null {
  const delimiter = DELIMITERS.find((mark) => line.includes(mark))
  if (!delimiter || /\d/.test(line.replace(/ipv[46]/gi, ""))) return null
  const fields = fieldsOf(line, delimiter)
  const count = fields.findIndex((field) => COUNT_COLUMN.test(field))
  const size = count >= 0 ? count : fields.findIndex((field) => PREFIX_COLUMN.test(field))
  return size < 0 ? null : { delimiter, fields, size }
}

function readRow(line: string, { delimiter, fields: names, size: at }: Sheet): ReadLine | null {
  if (!line.includes(delimiter)) return null
  let fields = fieldsOf(line, delimiter)
  // "Lab,20,120" has a vlan and 120 hosts, and "Lab,20,1,000" one comma more than the heading
  if (fields.length > names.length) fields = fieldsOf(ungroup(line), delimiter)
  const cell = fields[at] ?? ""
  if (PREFIX_COLUMN.test(names[at]) && /^\d+$/.test(cell)) fields[at] = `/${cell}`
  // a row without a count can have a prefix instead
  const spare = cell ? -1 : fields.findIndex((field) => field.startsWith("/"))
  const network = fields.findIndex((field) => NETWORK.test(field))
  const used = [...new Set([at, spare, network])].filter((index) => fields[index])
  const size = readSizes(used.map((index) => fields[index]))
  if ("reason" in size) return size

  const rest = fields.map((_, index) => index).filter((i) => fields[i] && !used.includes(i))
  const words = rest.filter((index) => !/^[\d.]+$|:[\da-f]*:/i.test(fields[index]))
  const before = words.filter((index) => index < at)
  const named = before.length > 0 ? before : words.slice(0, 1)
  const note = rest
    .filter((index) => !named.includes(index))
    .map((i) => (/^\d+$/.test(fields[i]) ? `${names[i] ?? ""} ${fields[i]}`.trim() : fields[i]))
  return withNote({ name: named.map((index) => fields[index]).join(" "), size }, note)
}

const withNote = (read: { name: string; size: Size }, note: readonly string[]): ReadLine =>
  note.length > 0 ? { ...read, note: note.join(", ") } : read

// a host count, a subnet that exists, or both
function readSizes(texts: readonly string[]): Size | { reason: string } {
  const size: Size = {}
  for (const text of texts) {
    const read = readSize(text) ?? { reason: NO_SIZE }
    if ("reason" in read) return read
    Object.assign(size, read)
  }
  return texts.length > 0 ? size : { reason: NO_SIZE }
}

// "VLAN 10, Sales 50" is one subnet, and "Lab 20, Sales 50" is two
const PLACE =
  /^(?:vlan|floor|level|building|bldg|block|room|rack|row|site|unit|suite|zone|branch|wing|hall|store|area|group|team|phase|pod)\s*#?\d+$/i

const isCounts = (fields: readonly string[]) =>
  fields.length > 2 && fields.every((field) => /^\d+$/.test(field))

function isSeveral(fields: readonly string[]): boolean {
  if (isCounts(fields)) return true
  if (fields.length < 2 || fields.slice(0, -1).some((field) => PLACE.test(field))) return false
  return fields.every((field) => {
    const read = readWords(field)
    return read && !("reason" in read) && (read.name || read.copies)
  })
}

// rows pasted from a spreadsheet: name, size, anything else
function readDelimited(line: string): ReadLine | null {
  const delimiter = DELIMITERS.find((mark) => line.includes(mark))
  if (!delimiter) return null
  const fields = fieldsOf(delimiter === "," ? ungroup(line) : line, delimiter)
  if (delimiter !== "\t" && isSeveral(fields.filter(Boolean))) return { reason: SEVERAL }
  const network = fields.findIndex((field, index) => index > 0 && NETWORK.test(field))
  const count = fields.findIndex((field, index) => index > 0 && readSize(field) !== null)
  if (count === -1) return null
  // "Sales, 50, 10.0.4.0/24" is a subnet that exists already, with the hosts it holds
  const used = network > count ? [count, network] : [count]
  const size = readSizes(used.map((index) => fields[index]))
  if ("reason" in size) return size
  const note = fields.filter((field, index) => index > count && field && !used.includes(index))
  const words = fields.slice(0, count).join(" ").split(/\s+/).filter(Boolean)
  // "Old LAN 10.0.4.0/24, 60" exists already as well
  const at = size.at || size.prefix !== undefined ? null : takeNetwork(words)
  if (at && "reason" in at) return at
  return withNote({ name: words.join(" "), size: { ...at, ...size } }, note)
}

function readWords(line: string): ReadLine | null {
  const first = COPIES_FIRST.exec(line)
  const words = (first ? line.slice(first[0].length) : line).split(/\s+/)
  if (isCounts(words)) return { reason: SEVERAL }
  const copies = first ? Number(first[1]) : takeCopies(words)
  trimEnd(words, UNITS)
  const size = takeNetwork(words) ?? takeSize(words)
  if (!size || "reason" in size) return size
  trimEnd(words, FILLER)
  const name = words.join(" ").replace(/[\s:=,-]+$/, "")
  return { name, size, copies }
}

function trimEnd(words: string[], pattern: RegExp): void {
  while (words.length > 1 && pattern.test(words.at(-1)!)) words.pop()
}

// "Rack x4" on its own has no size, so the x4 stays in the name
function takeCopies(words: string[]): number | undefined {
  // "Links /30 x 4" is four of them, but "VLAN 10 users x 50" is 50 hosts
  const [size = "", times = "", count = ""] = words.slice(-3)
  if (size.startsWith("/") && /^[x\u00d7]$/i.test(times) && /^\d{1,4}$/.test(count))
    words.splice(-2, 2, `x${count}`)
  const repeat = COPIES.exec(words.at(-1)!)
  if (!repeat) return undefined
  const sized = words.slice(0, -1).findLast((word) => !UNITS.test(word))
  if (sized === undefined || readSize(sized) === null) return undefined
  words.pop()
  return Number(repeat[1])
}

// a subnet that exists is clear wherever it stands, and a count after it is the hosts it holds
function takeNetwork(words: string[]): Size | { reason: string } | null {
  for (let at = 0; at < words.length; at++) {
    const pair = /^\d+(?:\.\d+){3}$/.test(words[at]) && /^[\d.]+$/.test(words[at + 1] ?? "")
    const text = pair ? `${words[at]} ${words[at + 1]}` : words[at]
    if (!NETWORK.test(text)) continue
    const size = readSize(text)!
    words.splice(at, pair ? 2 : 1)
    const count = "at" in size && at === words.length - 1 ? readSize(words[at]) : null
    if (!count || !("hosts" in count)) return size
    words.pop()
    return { ...size, ...count }
  }
  return null
}

function takeSize(words: string[]): Size | { reason: string } | null {
  const at = lastSizeAt(words)
  if (at === -1) return null
  const [word] = words.splice(at, 1)
  if (at < words.length && UNITS.test(words[at])) words.splice(at, 1)
  return readSize(word)
}

// the end of the line first, then the start ("50 Sales"), then a clear prefix anywhere
function lastSizeAt(words: string[]): number {
  if (readSize(words.at(-1)!) !== null) return words.length - 1
  if (readSize(words[0]) !== null) return 0
  return words.findIndex((word) => word.includes("/") && readSize(word) !== null)
}

// null when the text is not a size at all; a reason when it is one that cannot be used
function readSize(text: string): Size | { reason: string } | null {
  const word = ungroup(
    text
      .trim()
      .replace(/^\((.+)\)$/, "$1")
      .replace(/[.;,]$/, "")
  ).replace(/\s+(?:hosts?|users?|devices?|ips?|addresses)$/i, "")
  // much of europe writes a thousand as 1.000, which is also how a program writes 1
  if (/^-?\d+\.\d+$/.test(word)) {
    return { reason: "A host count must be a whole number, written without a dot." }
  }
  if (/^-?\d+$/.test(word)) {
    const hosts = Number(word)
    if (!Number.isSafeInteger(hosts) || hosts < 1) {
      return { reason: "A host count must be a whole number of at least 1." }
    }
    return { hosts }
  }
  if (/^\/\d+$/.test(word)) {
    const prefix = parsePrefixText(word.slice(1), 128)
    return prefix === null ? { reason: `${word} is not a prefix length.` } : { prefix }
  }
  if (!NETWORK.test(word)) return null
  const parsed = parsePrefix(word, { 4: 32, 6: 128 })
  if (!parsed.ok) return { reason: parsed.error }
  return { at: parsed.block }
}

// a saved requirement row back into the line someone would have typed
export function requestLine(request: SubnetRequest): string {
  const size = request.at
    ? formatBlock(request.at)
    : request.prefix !== undefined
      ? `/${request.prefix}`
      : String(request.hosts ?? "")
  return `${request.name.replace(/\s+/g, " ").trim()} ${size}${request.note ? ` # ${request.note.replace(/\s+/g, " ")}` : ""}`
}

const usableIn = (prefix: number) => (prefix >= 31 ? 33 - prefix : 2 ** (32 - prefix) - 2)

function sizeRequest(
  request: SubnetRequest,
  version: IpVersion,
  { growth, gateway }: PlanOptions
): { prefix: number; needed?: number } | { reason: string } {
  const width = widthOf(version)
  const extra = gateway === "none" ? 0 : 1
  if (request.at) {
    if (request.at.version !== version) {
      return {
        reason: `${request.name} is an IPv${request.at.version} subnet, and the parent is IPv${version}.`,
      }
    }
    // a /31 or /32 has no room for a gateway of its own, and the plan gives it none
    const room = request.at.prefix >= width - 1 ? 0 : extra
    return { prefix: request.at.prefix, needed: neededHosts(request, growth, room) }
  }
  if (request.prefix !== undefined) {
    return request.prefix <= width
      ? { prefix: request.prefix }
      : {
          reason: `${request.name} asks for a /${request.prefix}, and IPv${version} stops at /${width}.`,
        }
  }
  // slaac only works in a /64, so host counts do not size ipv6 subnets
  if (version === 6) return { prefix: 64 }

  const needed = neededHosts(request, growth, extra)!
  // a /31 has room for a gateway and one host, but no lan is built that way
  for (let prefix = gateway === "none" ? 32 : 30; prefix >= 0; prefix--) {
    if (usableIn(prefix) >= needed) return { prefix, needed }
  }
  return {
    reason: `${request.name} needs ${formatCount(needed)} hosts, which exceeds the IPv4 address space.`,
  }
}

const neededHosts = (request: SubnetRequest, growth: number, extra: number) =>
  request.hosts === undefined
    ? undefined
    : Math.ceil((request.hosts * (100 + growth)) / 100) + extra

interface Sized {
  request: SubnetRequest
  prefix: number
  needed?: number
}

// takes the front of the smallest free block that is big enough. sizes are powers of two and go
// in largest first, so nothing is lost to alignment and this fits whenever any order would
function pack(parent: Block, sized: readonly Sized[]) {
  const placed = new Map<Sized, Block>()
  const fixed = sized.filter((item) => item.request.at)
  for (const item of fixed) placed.set(item, item.request.at!)
  const free = gapsIn(
    parent,
    fixed.map((item) => rangeOf(item.request.at!))
  ).flatMap(rangeToBlocks)

  const rest = sized.filter((item) => !item.request.at).sort((a, b) => a.prefix - b.prefix)
  for (const item of rest) {
    let best = -1
    free.forEach((block, index) => {
      if (block.prefix <= item.prefix && (best < 0 || block.prefix > free[best].prefix))
        best = index
    })
    if (best < 0) continue
    const source = free[best]
    const block = blockAt(source.base, item.prefix, source.version)
    placed.set(item, block)
    const left: Block[] = []
    for (let prefix = item.prefix; prefix > source.prefix; prefix--) {
      left.push({ ...source, prefix, base: source.base + blockSize({ ...source, prefix }) })
    }
    free.splice(best, 1, ...left)
  }
  return { placed, free, fits: placed.size === sized.length }
}

function describeSubnet(item: Sized, block: Block, rule: GatewayRule): PlannedSubnet {
  const { request, needed } = item
  const v4 = block.version === 4
  const whole = widthOf(block.version) - block.prefix
  const first = whole <= 1 ? block.base : block.base + 1n
  const last = lastAddress(block) - (v4 && whole > 1 ? 1n : 0n)
  const usable = v4 ? usableIn(block.prefix) : null
  return {
    name: request.name,
    ...(request.note ? { note: request.note } : {}),
    ...(request.hosts !== undefined ? { hosts: request.hosts } : {}),
    ...(needed !== undefined ? { needed } : {}),
    fixed: Boolean(request.at),
    block,
    first,
    last,
    // a link or a single address has nobody to be a gateway for
    gateway: rule === "none" || whole <= 1 ? null : rule === "last" && v4 ? last : first,
    usable,
    spare: usable === null || needed === undefined ? null : usable - needed,
  }
}

export function planSubnets(
  parent: Block,
  requests: readonly SubnetRequest[],
  options: PlanOptions
): PlanResult {
  const failed = (
    reason: string,
    ways: string[] = [],
    bigger: Block | null = null,
    needs: NeededSize[] = []
  ): PlanResult => ({ ok: false, reason, ways, parent: bigger, needs })

  const sized: Sized[] = []
  for (const request of requests) {
    const size = sizeRequest(request, parent.version, options)
    if ("reason" in size) return failed(size.reason)
    sized.push({ request, ...size })
  }

  const name = formatBlock(parent)
  const fixed = requests.filter((request) => request.at)
  const outside = fixed.find((request) => !contains(rangeOf(parent), rangeOf(request.at!)))
  if (outside) {
    return failed(`${outside.name} at ${formatBlock(outside.at!)} is outside ${name}.`)
  }
  const [clash] = overlapPairs(
    fixed.map((request) => rangeOf(request.at!)),
    null,
    1
  ).pairs
  if (clash) {
    const [a, b] = clash.map((index) => fixed[index])
    return failed(
      `${a.name} at ${formatBlock(a.at!)} and ${b.name} at ${formatBlock(b.at!)} overlap.`
    )
  }

  const { placed, free, fits } = pack(parent, sized)
  if (!fits) {
    const needs = sized
      .map((item) => ({
        name: item.request.name,
        ...(item.request.hosts !== undefined ? { hosts: item.request.hosts } : {}),
        ...(item.needed !== undefined ? { needed: item.needed } : {}),
        prefix: item.prefix,
        placed: placed.has(item),
      }))
      .sort((a, b) => a.prefix - b.prefix)
    const { reason, ways, bigger } = explain(parent, sized, placed, requests, options)
    return failed(reason, ways, bigger, needs)
  }

  const subnets = sized
    .map((item) => describeSubnet(item, placed.get(item)!, options.gateway))
    .sort((a, b) => (a.block.base < b.block.base ? -1 : 1))
  const used = subnets.reduce((sum, subnet) => sum + blockSize(subnet.block), 0n)
  return {
    ok: true,
    plan: {
      parent,
      subnets,
      free,
      used,
      focus: commonParent(subnets.map((subnet) => rangeOf(subnet.block))),
    },
  }
}

const GROWTH_STEPS = [100, 50, 30, 20, 10, 0]
const TEN = blockAt(10n << 24n, 8, 4)
// rfc 1918
const PRIVATE = [TEN, blockAt(0xac100000n, 12, 4), blockAt(0xc0a80000n, 16, 4)]

function explain(
  parent: Block,
  sized: readonly Sized[],
  placed: ReadonlyMap<Sized, Block>,
  requests: readonly SubnetRequest[],
  options: PlanOptions
): { reason: string; ways: string[]; bigger: Block | null } {
  const name = formatBlock(parent)
  const size = (block: Block, prefix: number) => blockSize({ ...block, prefix })
  const total = sized.reduce((sum, item) => sum + size(parent, item.prefix), 0n)
  const whole = blockSize(parent)
  const left = sized.filter((item) => !placed.has(item)).sort((a, b) => a.prefix - b.prefix)
  const biggest = left[0]

  let reason: string
  if (biggest.prefix < parent.prefix) {
    reason = `${biggest.request.name} needs a /${biggest.prefix}, which is larger than ${name} itself.`
  } else if (total > whole) {
    reason = `These subnets need ${addresses(total, parent.version)} and ${name} has ${formatSpace(whole, parent.version)}: ${addresses(total - whole, parent.version)} short.`
  } else {
    reason = `${name} has enough free space in total, but no free block of /${biggest.prefix} for ${biggest.request.name}: the existing subnets are in the way.`
  }

  let bigger: Block | null = null
  for (let prefix = parent.prefix - 1; prefix >= 0 && !bigger; prefix--) {
    const candidate = blockAt(parent.base, prefix, parent.version)
    if (pack(candidate, sized).fits) bigger = candidate
  }
  const ways = bigger ? [`A /${bigger.prefix} would hold everything.`] : []
  const inside = (outer: Block, inner: Block) => contains(rangeOf(outer), rangeOf(inner))
  const space = PRIVATE.find((block) => inside(block, parent))
  if (bigger && space && !inside(space, bigger)) {
    const outgrown = `${formatBlock(bigger)} runs past private address space`
    const movable = bigger.prefix >= TEN.prefix && sized.every((item) => !item.request.at)
    bigger = movable ? { ...bigger, base: TEN.base } : null
    ways[0] = bigger
      ? `A /${bigger.prefix} would hold everything, but ${outgrown}. ${formatBlock(bigger)} does not.`
      : `Only a larger block would hold everything, and ${outgrown}.`
  }
  const lower = GROWTH_STEPS.filter((growth) => growth < options.growth).find((growth) => {
    const resized = requests.map((request) => {
      const next = sizeRequest(request, parent.version, { ...options, growth })
      return "reason" in next ? null : { request, ...next }
    })
    return resized.every((item) => item !== null) && pack(parent, resized as Sized[]).fits
  })
  if (lower !== undefined) {
    ways.push(lower === 0 ? "It fits with no growth headroom." : `It fits with ${lower}% growth.`)
  }
  return { reason, ways, bigger }
}

const formatSpace = (value: bigint, version: IpVersion) =>
  (version === 6 && countNetworks(value)) || formatCount(value)

// ipv6 space is only readable counted in /64 networks
export function addresses(value: bigint, version: IpVersion): string {
  return version === 6 ? describeV6(value) : counted(value, "address", "addresses")
}

// one /127 link leaves 63 scraps of its /64, so those are named by the /64 they are in
export function freeBlocks({ parent, free }: Plan): { blocks: Block[]; rest: string | null } {
  if (parent.version === 4 || parent.prefix > 64) return { blocks: free, rest: null }
  const scraps = free.filter((block) => block.prefix > 64)
  const networks = [...new Set(scraps.map((block) => formatBlock(blockAt(block.base, 64, 6))))]
  const more = networks.length - 3
  return {
    blocks: free.filter((block) => block.prefix <= 64),
    rest:
      networks.length === 0
        ? null
        : networks.slice(0, 3).join(", ") + (more > 0 ? ` and ${formatCount(more)} more` : ""),
  }
}

export function planSentence(plan: Plan): string {
  const { parent, subnets, free, used } = plan
  const whole = blockSize(parent)
  const largest = free.reduce<Block | null>(
    (best, block) => (!best || block.prefix < best.prefix ? block : best),
    null
  )
  const { version } = parent
  const short = subnets.filter((subnet) => subnet.spare !== null && subnet.spare < 0)
  const isSmall = ({ hosts = 0, gateway, usable }: PlannedSubnet) =>
    hosts + (gateway === null ? 0 : 1) > usable!
  const listed = (some: PlannedSubnet[], one: string, several: string) =>
    some.length === 0
      ? ""
      : ` ${some.map(({ name }) => name).join(", ")} ${some.length === 1 ? one : several}.`
  return (
    `${counted(subnets.length, "subnet")} ${subnets.length === 1 ? "fits" : "fit"} in ${formatBlock(parent)}, using ` +
    (used === whole
      ? "all of it."
      : `${formatSpace(used, version)} of ${addresses(whole, version)} (${percentOf(used, whole)}).`) +
    (largest ? ` The largest free block is ${formatBlock(largest)}.` : "") +
    listed(
      short.filter(isSmall),
      "is already there and too small for the hosts given",
      "are already there and too small for the hosts given"
    ) +
    listed(
      short.filter((subnet) => !isSmall(subnet)),
      "is already there and has no room for the growth",
      "are already there and have no room for the growth"
    )
  )
}
