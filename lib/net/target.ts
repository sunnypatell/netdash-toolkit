import {
  addressToBigInt,
  contains,
  excludeRanges,
  overlaps,
  parsePrefix,
  rangeOf,
  widthOf,
  type AddressRange,
  type Block,
} from "@/lib/net/cidr"
import {
  compressIPv6,
  ipv4ToInt,
  isValidIPv4,
  isValidIPv6,
  parsePrefixText,
  prefixToMaskInt,
  intToIpv4,
  ipv6NetworkPrefix,
} from "@/lib/network-utils"
import { asciiHost } from "@/lib/punycode"

// one reading of whatever someone pastes: a url, a defanged indicator, host:port, an asn, a prefix

export type Target =
  | { kind: "domain"; host: string; port?: number; path?: string; scheme?: "http" | "https" }
  | {
      kind: "ip"
      ip: string
      version: 4 | 6
      port?: number
      path?: string
      scheme?: "http" | "https"
    }
  | { kind: "prefix"; prefix: string; version: 4 | 6; length: number }
  | { kind: "asn"; asn: number }

// hxxps://evil[.]com and 1.1.1[.]1, the way indicators are shared so nobody clicks them
export function refang(input: string): string {
  return input
    .replace(/^hxxp/i, "http")
    .replace(/\[(?:\.|dot)\]|\((?:\.|dot)\)|\{(?:\.|dot)\}/gi, ".")
    .replace(/\[(:|:\/\/)\]/g, "$1")
}

function parsePort(text: string | undefined): number | undefined {
  if (!text) return undefined
  const port = Number(text)
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : undefined
}

// url does the punycode and lower-casing; anything it rejects is not a host name
function cleanHost(host: string): string | null {
  const bare = host.replace(/\.$/, "")
  if (!bare || /[\s/@?#\\:%]/.test(bare)) return null
  const ascii = asciiHost(bare)
  if (!ascii || ascii.length > 253) return null
  const labels = ascii.split(".")
  if (labels.length < 2) return null
  // underscores are not host names but are real dns names: _dmarc.example.com
  const ok = labels.every((label) => /^(?!-)[a-z0-9_-]{1,63}(?<!-)$/.test(label))
  if (!ok || /^\d+$/.test(labels[labels.length - 1])) return null
  return ascii
}

function ipTarget(text: string): { ip: string; version: 4 | 6 } | null {
  if (isValidIPv4(text)) return { ip: text, version: 4 }
  const bare = text.replace(/^\[|\]$/g, "").replace(/%.*$/, "")
  if (bare.includes(":") && isValidIPv6(bare)) return { ip: compressIPv6(bare), version: 6 }
  return null
}

export function parseTarget(input: string): Target | null {
  const text = refang(input.trim().replace(/^["'<]+|["'>,;]+$/g, ""))
  const asn = /^(?:asn?)[\s:-]?(\d{1,10})$/i.exec(text)
  if (asn) {
    const value = Number(asn[1])
    return value > 0 && value <= 4294967295 ? { kind: "asn", asn: value } : null
  }
  if (!text || /\s/.test(text)) return null

  const slash = /^([0-9a-f.:]+)\/(\d{1,3})$/i.exec(text)
  if (slash) {
    const ip = ipTarget(slash[1])
    const length = ip && parsePrefixText(slash[2], ip.version === 4 ? 32 : 128)
    if (ip && length !== null) {
      const network =
        ip.version === 4
          ? intToIpv4((ipv4ToInt(ip.ip) & prefixToMaskInt(length)) >>> 0)
          : ipv6NetworkPrefix(ip.ip, length).replace(/\/\d+$/, "")
      const base = ip.version === 6 ? compressIPv6(network) : network
      return { kind: "prefix", prefix: `${base}/${length}`, version: ip.version, length }
    }
    return null
  }

  const plainIp = ipTarget(text)
  if (plainIp) return { kind: "ip", ...plainIp }

  const url = /^(?:(https?):\/\/)?(?:[^/@]*@)?(\[[^\]]+\]|[^/:?#]+)(?::(\d+))?([/?#].*)?$/i.exec(
    text
  )
  if (!url) return null
  const [, rawScheme, rawHost, rawPort, path] = url
  if (rawPort && parsePort(rawPort) === undefined) return null
  const extra = {
    ...(rawPort ? { port: parsePort(rawPort) } : {}),
    ...(path && path !== "/" ? { path } : {}),
    ...(rawScheme ? { scheme: rawScheme.toLowerCase() as "http" | "https" } : {}),
  }
  const ip = ipTarget(rawHost)
  if (ip) return { kind: "ip", ...ip, ...extra }
  const host = cleanHost(rawHost)
  return host ? { kind: "domain", host, ...extra } : null
}

export function targetText(target: Target): string {
  switch (target.kind) {
    case "domain":
      return target.host
    case "ip":
      return target.ip
    case "prefix":
      return target.prefix
    case "asn":
      return `AS${target.asn}`
  }
}

// host name or address, for tools that connect to something
export function parseHost(input: string): Extract<Target, { kind: "domain" | "ip" }> | null {
  const target = parseTarget(input)
  return target && (target.kind === "domain" || target.kind === "ip") ? target : null
}

const rangesOf = (blocks: string): AddressRange[] =>
  blocks.split(" ").flatMap((text) => {
    const parsed = parsePrefix(text, { 4: 32, 6: 128 })
    return parsed.ok ? [rangeOf(parsed.block)] : []
  })

// from the iana special-purpose registries, a block inside another one first
const REGISTERED = (
  [
    ["this network", "0.0.0.0/8"],
    ["private", "10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 fc00::/7"],
    ["carrier-grade NAT", "100.64.0.0/10"],
    ["loopback", "127.0.0.0/8 ::1/128"],
    ["unspecified", "::/128"],
    ["link-local", "169.254.0.0/16 fe80::/10"],
    ["documentation", "192.0.2.0/24 198.51.100.0/24 203.0.113.0/24 2001:db8::/32 3fff::/20"],
    ["a retired 6to4 relay", "192.88.99.0/24"],
    ["benchmarking", "198.18.0.0/15 2001:2::/48"],
    ["protocol assignments", "192.0.0.0/24 2001::/23"],
    ["multicast", "224.0.0.0/4 ff00::/8"],
    ["reserved", "240.0.0.0/4"],
  ] as const
).flatMap(([reason, blocks]) => rangesOf(blocks).map((range) => ({ reason, range })))

// everything handed out so far sits in 2000::/3, and 64:ff9b is nat64 in front of it
const UNASSIGNED = excludeRanges(rangesOf("::/0"), [
  ...rangesOf("2000::/3 64:ff9b::/96"),
  ...REGISTERED.map(({ range }) => range),
])
const SPECIAL = [
  ...REGISTERED,
  ...UNASSIGNED.map((range) => ({ reason: "reserved" as const, range })),
]

// what the registries call globally reachable inside the protocol assignments, and teredo
const REACHABLE = rangesOf(
  "192.0.0.9/32 192.0.0.10/32 2001::/32 2001:1::1/128 2001:1::2/128 2001:1::3/128 2001:3::/32 2001:4:112::/48 2001:20::/28 2001:30::/28"
)

// why a block has no public answer, "mixed" when only a part of it has none, null when it is public
export function nonPublicBlock(block: Block): string | null {
  const range = rangeOf(block)
  if (REACHABLE.some((outer) => contains(outer, range))) return null
  const special = SPECIAL.filter((entry) => overlaps(entry.range, range))
  if (special.length === 0) return null
  return special.find((entry) => contains(entry.range, range))?.reason ?? "mixed"
}

// why an address has no public answer; null for routable addresses and for host names
export function nonPublicReason(ip: string): string | null {
  const parsed = addressToBigInt(ip.replace(/%.*$/, ""))
  if (!parsed) return null
  const { version, value } = parsed
  return nonPublicBlock({ version, base: value, prefix: widthOf(version) })
}

export function reverseName(ip: string): string {
  if (isValidIPv4(ip)) return `${ip.split(".").reverse().join(".")}.in-addr.arpa`
  const [head, tail = ""] = ip.split("::")
  const left = head ? head.split(":") : []
  const right = tail ? tail.split(":") : []
  const groups = ip.includes("::")
    ? [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right]
    : left
  const nibbles = groups.map((group) => group.padStart(4, "0")).join("")
  return `${[...nibbles].reverse().join(".")}.ip6.arpa`
}

// the page about this thing, so any address, name or asn in any result can be followed
export function lookupHref(value: string): string {
  return `/tools/lookup/?q=${encodeURIComponent(value)}`
}
