import { parseCidrList, plainDashes, type ListEntry } from "@/lib/cidr-list"
import { classifyIPv6 } from "@/lib/ipv6-address"
import { findMacs, linkLocalOf, macFromEui64, macInfo, parseMac, writeMac } from "@/lib/mac-format"
import {
  aggregate,
  bigIntToAddress,
  blockSize,
  countAddresses,
  formatBlock,
  lastAddress,
  parsePrefix,
  rangeOf,
  type Block,
} from "@/lib/net/cidr"
import { specialAsnUse } from "@/lib/net/special-use"
import { nonPublicBlock, nonPublicReason, parseTarget, refang, reverseName } from "@/lib/net/target"
import {
  calculateIPv4Subnet,
  compressIPv6,
  expandIPv6,
  intToIpv4,
  ipv4ToInt,
  isValidIPv4,
  netmaskToPrefix,
} from "@/lib/network-utils"
import {
  clip,
  count,
  many,
  open,
  paste,
  sentence,
  type QuickAction,
  type QuickAnswer,
} from "./shared"

const scopeOf = (ip: string) => {
  const reason = nonPublicReason(ip)
  if (!reason) return "Public"
  return reason === "private" && isValidIPv4(ip) ? "Private (RFC 1918)" : sentence(reason)
}

// the tools that ask about one address, for the second list
export const addressTools = (ip: string): QuickAction[] => [
  open("whois-lookup", ip),
  open("port-scanner", ip),
  open("dns-tools", ip, { label: "Look up its reverse name" }),
  open("subnet-calculator", ip),
  open("ip-converter", ip, { label: "Write it in every format" }),
]

function ipv4Address(ip: string): QuickAnswer {
  const isPublic = nonPublicReason(ip) === null
  return {
    kind: "ipv4-address",
    title: `IPv4 address ${ip}`,
    facts: [
      { label: "Scope", value: scopeOf(ip) },
      { label: "In its /24", value: calculateIPv4Subnet(ip, 24).cidr },
      { label: "Reverse name", value: reverseName(ip) },
    ],
    actions: isPublic
      ? [open("lookup", ip), open("ping-traceroute", ip), open("blocklist-check", ip)]
      : [
          open("subnet-calculator", ip),
          open("ip-converter", ip, { label: "Write it in every format" }),
          open("lookup", ip, { label: "See what this space is for" }),
        ],
    more: isPublic ? addressTools(ip) : undefined,
  }
}

function ipv4Network(ip: string, prefix: number): QuickAnswer {
  if (prefix === 32) return ipv4Address(ip)
  const r = calculateIPv4Subnet(ip, prefix)
  const cidr = `${r.network}/${prefix}`
  const reason = nonPublicBlock({ version: 4, base: BigInt(ipv4ToInt(r.network)), prefix })
  const facts = [
    { label: "Network", value: cidr },
    { label: "Mask", value: r.netmask },
  ]
  if (prefix <= 30) {
    facts.push(
      { label: "Usable range", value: `${r.firstHost} to ${r.lastHost}` },
      { label: "Broadcast", value: r.broadcast }
    )
  }
  facts.push({ label: "Usable hosts", value: count(r.hostCount) })
  if (reason !== "mixed") facts.push({ label: "Scope", value: scopeOf(r.network) })
  const isPublic = reason === null
  return {
    kind: "ipv4-network",
    title: `IPv4 network ${cidr}`,
    facts,
    bits: { address: ip, prefix },
    actions: [
      open("subnet-calculator", `${ip}/${prefix}`),
      isPublic
        ? open("lookup", cidr, { label: "See who announces it" })
        : open("vlsm-planner", cidr),
      open("ip-enumerator", cidr),
    ],
    more: isPublic
      ? [open("vlsm-planner", cidr), open("cidr-workbench", cidr)]
      : [open("cidr-workbench", cidr)],
  }
}

function ipv6(address: string, block: Block | null): QuickAnswer {
  const plain = address.replace(/%.*$/, "")
  const compressed = compressIPv6(plain)
  // fe80::1/64 is still about the address, and only 2001::/16 about the network
  const whole = block && bigIntToAddress(block.base, 6) === compressed ? block.prefix : 128
  const facts = [{ label: "Type", value: classifyIPv6(plain, whole).type }]
  if (block && block.prefix < 128) {
    facts.push(
      { label: "Network", value: formatBlock(block) },
      { label: "Last address", value: bigIntToAddress(lastAddress(block), 6) }
    )
    if (block.prefix <= 64)
      facts.push({ label: "/64 networks", value: count(1n << BigInt(64 - block.prefix)) })
    else facts.push({ label: "Addresses", value: count(blockSize(block)) })
  } else {
    facts.push(
      { label: "Compressed", value: compressed },
      { label: "Expanded", value: expandIPv6(plain) }
    )
    const mac = macFromEui64(plain)
    if (mac && !macInfo(mac).isMulticast)
      facts.push({ label: "Made from MAC", value: writeMac(mac, "colon") })
  }
  const isPublic = (block ? nonPublicBlock(block) : nonPublicReason(plain)) === null
  const text = block && block.prefix < 128 ? `${compressed}/${block.prefix}` : compressed
  const local = [open("ipv6-tools", text), open("subnet-calculator", text)]
  return {
    kind: "ipv6",
    title: `IPv6 ${block && block.prefix < 128 ? "network" : "address"} ${text}`,
    facts,
    actions: isPublic
      ? [
          open("lookup", block && block.prefix < 128 ? formatBlock(block) : compressed),
          ...(block && block.prefix < 128 ? local.reverse() : local),
        ]
      : local,
    more:
      isPublic && !block
        ? [open("ping-traceroute", compressed), open("whois-lookup", compressed)]
        : undefined,
  }
}

const isWildcard = (text: string) =>
  isValidIPv4(text) && ((ipv4ToInt(text) + 1) & ipv4ToInt(text)) >>> 0 === 0

function maskPrefix(text: string): number | null {
  if (!isValidIPv4(text)) return null
  if (isWildcard(text) && text !== "0.0.0.0")
    return netmaskToPrefix(intToIpv4(~ipv4ToInt(text) >>> 0))
  try {
    return netmaskToPrefix(text)
  } catch {
    return null
  }
}

// "/24", "255.255.255.0" and "0.0.0.255" on their own
function mask(text: string): QuickAnswer | null {
  const slash = /^\/\s*(\d{1,2})$/.exec(text)
  const dotted = /^255\.|^0\.0\.0\.\d+$|^0\.0\.\d+\.255$|^0\.\d+\.255\.255$/.test(text)
  if (!slash && !dotted) return null
  const prefix = slash ? Number(slash[1]) : text === "255.255.255.255" ? 32 : maskPrefix(text)
  if (prefix === null || prefix > 32 || text === "0.0.0.0") return null
  const r = calculateIPv4Subnet("0.0.0.0", prefix)
  return {
    kind: "mask",
    title: `IPv4 mask /${prefix}`,
    facts: [
      { label: "Mask", value: r.netmask },
      { label: "Wildcard", value: r.wildcardMask },
      { label: "Addresses", value: count(2 ** (32 - prefix)) },
      { label: "Usable hosts", value: count(r.hostCount) },
    ],
    actions: [
      open("subnet-mask-converter", `/${prefix}`),
      open("cidr-reference", `/${prefix}`),
      open("subnet-calculator", `192.168.0.0/${prefix}`, { label: "Try it on a network" }),
    ],
  }
}

// "172.16/12" and "10/8", the way rfc 1918 writes them
function padded(text: string): string {
  const [, digits, length] = /^(\d{1,3}(?:\.\d{1,3}){0,2})\/(\d{1,2})$/.exec(text) ?? []
  const parts = digits?.split(".") ?? []
  if (!digits || (parts.length === 1 && length !== "8")) return text
  return `${[...parts, "0", "0", "0"].slice(0, 4).join(".")}/${length}`
}

export function readAddress(input: string): QuickAnswer | null {
  const text = padded(refang(input).replace(/^\[([0-9a-f:.]+)\]$/i, "$1"))
  const asMask = mask(text)
  if (asMask) return asMask
  if (!/^[0-9a-f:.]+(?:%[\w.-]+)?(?:\s*\/\s*|\s+|$)/i.test(text) || !/[.:]/.test(text)) return null

  const [first, second, extra] = text.split(/\s+/)
  // an access list writes the mask upside down
  if (second && !extra && isValidIPv4(first) && /^0\./.test(second) && isWildcard(second)) {
    return ipv4Network(first, maskPrefix(second)!)
  }
  const bare = !/[\s/]/.test(text)
  const parsed = parsePrefix(text.replace(/%[\w.-]+/, ""), { 4: 32, 6: 128 })
  if (!parsed.ok) return null
  const { address, block } = parsed
  if (block.version === 6) return ipv6(address, bare ? null : block)
  return bare ? ipv4Address(address) : ipv4Network(address, block.prefix)
}

const isNetwork = ({ range }: ListEntry) => range.start !== range.end

// an interface, a route or an access list entry: one line of a config around one network
export function readConfigLine(text: string): QuickAnswer | null {
  if (!/\s/.test(text) || text.length > 300) return null
  const plain = text
    .replace(/\b(?:0x|(?:net)?mask:?\s+)([0-9a-f]{8})\b/gi, (_, hex: string) =>
      intToIpv4(Number.parseInt(hex, 16))
    )
    .replace(/\b(?:net)?mask:?\s+/gi, "")
  const { entries } = parseCidrList(plain)
  const networks = entries.filter(isNetwork)
  const answer = networks.length === 1 ? readAddress(networks[0].text) : null
  const others = entries.filter((entry) => !isNetwork(entry)).map((entry) => entry.text)
  if (others.length > 0)
    answer?.facts.splice(1, 0, { label: "Also on the line", value: clip(others.join(", ")) })
  return answer
}

const RANGE =
  /^[0-9a-f.:]+(?:\s*(?:[-\u2013\u2014,;]|\.{2,3})\s*|\s+(?:(?:to|through|thru)\s+)?)[0-9a-f.:]+$/i

const joined = (blocks: readonly Block[]) => {
  const shown = blocks.slice(0, 4).map(formatBlock).join(", ")
  return blocks.length > 4 ? `${shown} and ${count(blocks.length - 4)} more` : shown
}

// 192.168.1.* and 10.0.0.x
const WILD = /^\d{1,3}(?:\.\d{1,3}){0,2}(?:\.[*x]){1,3}$/i

export function readRange(text: string): QuickAnswer | null {
  if (WILD.test(text)) {
    const [entry] = parseCidrList(text.replace(/x/gi, "*")).entries
    const [block, ...others] = entry ? aggregate([entry.range]) : []
    return block && others.length === 0 ? readAddress(formatBlock(block)) : null
  }
  if (!RANGE.test(plainDashes(text))) return null
  const { entries, problems } = parseCidrList(text)
  if (entries.length !== 1 || problems.length > 0) return null
  const { range, span, text: written } = entries[0]
  // "10.0.0.0,255.255.255.0" and "10.0.0.0,24" are one network
  if (!span) return range.start === range.end ? null : readAddress(written)
  const from = bigIntToAddress(range.start, range.version)
  const to = bigIntToAddress(range.end, range.version)
  const blocks = aggregate([range])
  return {
    kind: "range",
    title: `IPv${range.version} range ${from} to ${to}`,
    facts: [
      { label: "Addresses", value: count(countAddresses([range])) },
      { label: "As CIDR", value: joined(blocks) },
    ],
    actions: [
      open("cidr-workbench", `${from}-${to}`, {
        label: "Turn it into CIDR",
        params: { op: "merge" },
      }),
      open("ip-enumerator", `${from}-${to}`),
    ],
  }
}

// AS65000.10 is how some routers write a 32-bit number
const fromDotted = (text: string) =>
  text.replace(
    /^(asn?)\s*(\d{1,5})\.(\d{1,5})$/i,
    (whole, as: string, high: string, low: string) =>
      Number(high) < 65536 && Number(low) < 65536 ? `${as}${+high * 65536 + +low}` : whole
  )

export function readAsn(text: string): QuickAnswer | null {
  const target = /^as/i.test(text) ? parseTarget(fromDotted(text).replace(/\s+/g, " ")) : null
  if (target?.kind !== "asn") return null
  const { asn } = target
  const facts = [
    { label: "Scope", value: sentence(specialAsnUse(asn) ?? "public") },
    { label: "Size", value: asn > 65535 ? "32-bit" : "16-bit" },
  ]
  if (asn > 65535)
    facts.push({ label: "Dotted form", value: `${Math.floor(asn / 65536)}.${asn % 65536}` })
  return {
    kind: "asn",
    title: `Network AS${asn}`,
    facts,
    actions: [
      open("lookup", `AS${asn}`, { label: "See who runs it and what it announces" }),
      open("whois-lookup", `AS${asn}`),
    ],
  }
}

export function readMac(text: string): QuickAnswer | null {
  const info = parseMac(text)
  if (info) {
    const group = info.isMulticast ? "Multicast" : "Unicast"
    const kind = `${group}, ${info.isLocallyAdministered ? "locally administered, set by software" : "vendor assigned"}`
    return {
      kind: "mac",
      title: `MAC address ${info.colon}`,
      facts: [
        {
          label: "Kind",
          value: info.isBroadcast ? "Broadcast, every device on the network" : kind,
        },
        { label: "OUI", value: info.oui },
        { label: "Cisco", value: info.cisco },
        // rfc 2464 makes it from the interface's own address, and a group has no interface
        ...(info.isMulticast ? [] : [{ label: "Link-local IPv6", value: linkLocalOf(info) }]),
      ],
      actions: [open("oui-lookup", info.colon), open("mac-formatter", info.colon)],
    }
  }
  if (!/^[0-9a-f]{2}([:-])[0-9a-f]{2}\1[0-9a-f]{2}$/i.test(text)) return null
  const oui = text.replaceAll("-", ":").toUpperCase()
  return {
    kind: "oui",
    title: `MAC vendor prefix ${oui}`,
    facts: [{ label: "Covers", value: many(2 ** 24, "address", "addresses") }],
    actions: [open("oui-lookup", oui)],
  }
}

// an address, prefix or AS number that cannot exist
export function whyNotAddress(text: string): string | null {
  if (/^asn?\s*\d+$/i.test(text)) return "AS numbers go from 1 to 4294967295."
  const [, address, prefix] = /^(\d+(?:\.\d*)+)(?::\d+|\s*\/\s*(\d+))?$/.exec(text) ?? []
  if (!address) return null
  const parts = address.split(".")
  const over = parts.find((part) => Number(part) > 255)
  if (over && parts.length === 4) return `${address} is not an IPv4 address: ${over} is over 255.`
  if (parts.length > 4) return `${address} has ${parts.length} numbers. An IPv4 address has four.`
  if (parts.length < 4 || parts.includes("")) return null
  if (parts.some((part) => /^0\d/.test(part))) {
    const plain = parts.map(Number).join(".")
    return `Leading zeros are read two ways: some programs take them as octal. Write ${plain} if that is what you mean.`
  }
  if (prefix && Number(prefix) > 32)
    return `An IPv4 prefix is /0 to /32, so /${prefix} is too long.`
  return null
}

// the start of an address, so the rest of it is what is missing
export function unfinishedAddress(text: string): string | null {
  if (/^[0-9a-f]*(?::[0-9a-f]*){2,}(?:\/\d*)?$/i.test(text))
    return text.split(":").every((part) => part.length <= 2)
      ? `${text} is not whole yet. A MAC address has six pairs, an IPv6 address eight groups.`
      : `${text} is not a whole IPv6 address. It takes eight groups, or :: once for a run of zeros.`
  const [address] = /^\d+(?:\.\d*)+/.exec(text) ?? []
  return address && /^[\d./\s]+$/.test(text)
    ? `${address.replace(/\.$/, "")} is not a whole IPv4 address yet. It takes four numbers.`
    : null
}

export const LIST_MAX = 200_000

// what one bulk lookup takes
const LOOKUP_MAX = 100

export const lookupMany = (targets: readonly string[]): QuickAction =>
  open("lookup", targets.slice(0, LOOKUP_MAX).join(" "), {
    label:
      targets.length > LOOKUP_MAX
        ? `Look up the first ${LOOKUP_MAX} of ${count(targets.length)}`
        : targets.length === 1
          ? `Look up ${targets[0]}`
          : `Look up all ${targets.length}`,
  })

const isPublicStart = (value: bigint, version: 4 | 6) =>
  nonPublicReason(bigIntToAddress(value, version)) === null

// one answer for a pasted list of addresses, prefixes and ranges
export function readAddressList(text: string): QuickAnswer | null {
  if (!/[\s,;]/.test(text) || text.length > LIST_MAX) return null
  // the list reader finds addresses in anything, and a log is not a list
  const rest = text.replace(/#.*$/gm, "").replace(/\b(?:to|through|thru|and)\b|[0-9a-f.:/]+/gi, "")
  // two addresses with their devices are an arp table
  if (/[a-z]/i.test(rest) || findMacs(text).length > 1) return null
  const { entries, problems } = parseCidrList(text)
  if (entries.length < 2 || problems.length > 0) return null
  if (!/[\r\n]/.test(text)) {
    const [head, ...rest] = entries
    const repeated = rest.every((entry) => entry.text === head.text) && readAddress(head.text)
    if (repeated) return repeated
    // "10.0.0.5 255.255.255.0 10.0.0.1" is a network and its gateway
    const masked = isNetwork(head) && / (?:255\.|0\.0\.0\.0$)/.test(head.text)
    if (masked && !/[,;]/.test(text) && !rest.some(isNetwork)) return null
  }
  const ranges = entries.map((entry) => entry.range)
  const blocks = aggregate(ranges)
  const single = ranges.every((range) => range.start === range.end)
  const facts = [
    { label: "Addresses", value: count(countAddresses(blocks.map(rangeOf))) },
    { label: "Merged", value: joined(blocks) },
  ]
  const outside = entries.flatMap(({ range }) => {
    const [block, ...more] = aggregate([range])
    // a lookup takes an address or a prefix, and most ranges are neither
    if (more.length > 0 || !isPublicStart(range.start, range.version)) return []
    return range.start === range.end
      ? bigIntToAddress(range.start, range.version)
      : formatBlock(block)
  })
  const merge = paste("cidr-workbench", text, { params: { op: "merge" } })
  return {
    kind: "address-list",
    title: single
      ? `List of ${many(entries.length, "address", "addresses")}`
      : `List of ${many(entries.length, "address, prefix or range", "addresses, prefixes and ranges")}`,
    facts,
    actions: outside.length > 0 ? [lookupMany([...new Set(outside)]), merge] : [merge],
  }
}
