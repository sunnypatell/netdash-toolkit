import { readAddress } from "@/lib/ip-formats"
import { parseMac, type MacInfo } from "@/lib/mac-format"
import {
  addressToBigInt,
  bigIntToAddress,
  blockAt,
  formatBlock,
  rangeOf,
  type Block,
} from "@/lib/net/cidr"
import { reverseName } from "@/lib/net/target"
import {
  compressIPv6,
  expandIPv6,
  parsePrefixText,
  solicitedNodeMulticast,
} from "@/lib/network-utils"
import { MULTICAST_GROUPS, SOLICITED_NODE, scopeOf } from "@/lib/reference/ipv6-multicast"
import { IETF_PROTOCOL_BLOCK, IPV6_SPECIAL_RANGES } from "@/lib/reference/ipv6-ranges"
import type { IPv6RangeEntry, Routable } from "@/lib/reference/types"

export interface IPv6Classification {
  type: string
  prefix: string
  source: string
}

export interface IPv6Kind extends IPv6RangeEntry {
  block: Block
}

export function blockOf(cidr: string): Block {
  const [address, length] = cidr.split("/")
  return blockAt(addressToBigInt(address)!.value, Number(length), 6)
}

// the longest matching prefix wins, so the narrow blocks come first
export const IPV6_KINDS: readonly IPv6Kind[] = [...IPV6_SPECIAL_RANGES, IETF_PROTOCOL_BLOCK]
  .map((entry) => ({ ...entry, block: blockOf(entry.range) }))
  .sort((a, b) => b.block.prefix - a.block.prefix)

const UNASSIGNED: IPv6RangeEntry = {
  range: "::/0",
  name: "Reserved by IETF",
  routable: "No",
  rfc: "RFC 4291",
  description: "Outside every block handed out so far",
}

export const SEVERAL_BLOCKS = "Several blocks"
// global unicast, unique local, link-local, site-local and multicast; the rest are small assignments
const LARGE_BLOCK = 10

// a network is in a block only when the block is at least as large
function kindOf(value: bigint, length = 128): IPv6RangeEntry {
  const outer = IPV6_KINDS.find(
    ({ block }) => block.prefix <= length && blockAt(value, block.prefix, 6).base === block.base
  )
  const around = outer ?? UNASSIGNED
  const inside = IPV6_KINDS.filter(
    ({ block }) => block.prefix > length && blockAt(block.base, length, 6).base === value
  )
  if (inside.length === 0) return around
  const routable = inside.every((kind) => kind.routable === around.routable)
    ? around.routable
    : "Varies"
  if (outer) return { ...outer, routable }
  const several = inside.some(({ block }) => block.prefix <= LARGE_BLOCK)
  return {
    ...UNASSIGNED,
    routable,
    ...(several
      ? {
          name: SEVERAL_BLOCKS,
          description: "Wider than any one block, and each block inside it has its own rules",
        }
      : { description: "Not handed out, apart from special assignments inside it" }),
  }
}

const parse = (address: string): bigint => {
  const parsed = addressToBigInt(address.replace(/%.*$/, ""))
  if (parsed?.version !== 6) throw new Error("Invalid IPv6 address")
  return parsed.value
}

// a length asks about the whole network that starts at the address
export function classifyIPv6(address: string, length?: number): IPv6Classification {
  const kind = kindOf(parse(address), length)
  return { type: kind.name, prefix: kind.range, source: kind.rfc }
}

// rfc 4291 appendix a: insert fffe in the middle and invert the u/l bit (0x02)
export function eui64InterfaceId(mac: string): string {
  const hex = parseMac(mac)?.hex.toLowerCase()
  if (!hex) throw new Error("Invalid MAC address")
  const octets = hex.match(/../g)!
  const flipped = (Number.parseInt(octets[0], 16) ^ 0x02).toString(16).padStart(2, "0")
  return `${flipped}${octets[1]}:${octets[2]}ff:fe${octets[3]}:${octets[4]}${octets[5]}`
}

// an eui-64 interface identifier is 64 bits wide, so it needs a /64 or shorter
export function eui64Address(networkPrefix: string, mac: string, prefixLength: number): string {
  if (prefixLength > 64) {
    throw new Error("EUI-64 interface identifiers need a prefix of /64 or shorter")
  }
  const base = expandIPv6(networkPrefix).split(":").slice(0, 4)
  return compressIPv6(`${base.join(":")}:${eui64InterfaceId(mac)}`)
}

export const linkLocalFromMac = (mac: string): string => eui64Address("fe80::", mac, 64)

export const solicitedNode = (address: string): string => solicitedNodeMulticast(address)

// rfc 2464 s7: 33:33 and the last 32 bits of the group
export function groupMac(group: string): string {
  const low = (parse(group) & 0xffffffffn).toString(16).padStart(8, "0")
  return `33:33:${low.match(/../g)!.join(":")}`
}

const bits = (value: bigint, from: number, to: number): bigint =>
  (value >> BigInt(128 - to)) & ((1n << BigInt(to - from)) - 1n)

const ipv4 = (value: bigint): string => bigIntToAddress(value & 0xffffffffn, 4)

export interface AddressPart {
  // first bit, and the bit after the last one
  from: number
  to: number
  label: string
  hex: string
  meaning: string
}

export interface EmbeddedIPv4 {
  label: string
  address: string
}

export type InterfaceIdKind =
  "eui-64" | "isatap" | "anycast" | "written-ipv4" | "low" | "by-hand" | "random"

export interface InterfaceIdReading {
  kind: InterfaceIdKind
  // completes "The interface ID ..."
  says: string
  why: string
  mac?: string
  ipv4?: string
}

function part(
  value: bigint,
  from: number,
  to: number,
  label: string,
  meaning: string
): AddressPart {
  const hex = bits(value, from, to)
    .toString(16)
    .padStart(Math.ceil((to - from) / 4), "0")
  return { from, to, label, hex, meaning }
}

const hexPair = (value: bigint, count: number) =>
  value
    .toString(16)
    .padStart(count * 2, "0")
    .match(/../g)!
    .join(":")

// what the last 64 bits say about where they came from; only patterns are proof, the rest is a guess
export function readInterfaceId(address: string): InterfaceIdReading {
  const id = parse(address) & 0xffffffffffffffffn
  if (id === 0n) {
    return {
      kind: "anycast",
      says: "is all zeros",
      why: "This is the subnet-router anycast address: any router on the network may answer it (RFC 4291).",
    }
  }
  if (id >> 7n === 0xfdffffffffffff80n >> 7n) {
    return {
      kind: "anycast",
      says: "is a reserved anycast number",
      why: "The top 128 numbers of a network are set aside for anycast services such as Mobile IPv6 home agents (RFC 2526).",
    }
  }
  if (((id >> 24n) & 0xffffn) === 0xfffen) {
    const flipped = (((id >> 40n) & 0xffffffn) << 24n) | (id & 0xffffffn)
    const mac = hexPair(flipped ^ 0x020000000000n, 6)
    // rfc 2464 4: made from the address of the interface itself, and a group has no interface
    if ((flipped >> 40n) & 1n) {
      return {
        kind: "by-hand",
        says: "has a pattern",
        why: `The ff:fe in the middle marks an ID made from a MAC address, but this one would come from ${mac}, a group address that no device has. Set by hand, handed out by DHCPv6, or random and alike by chance.`,
      }
    }
    return {
      kind: "eui-64",
      mac,
      says: `was made from the MAC address ${mac}`,
      why: "It stays the same on every network the device joins, so it can be followed from place to place. Privacy addresses (RFC 8981) avoid that.",
    }
  }
  if (((id >> 32n) & 0xfdffffffn) === 0x5efen) {
    return {
      kind: "isatap",
      ipv4: ipv4(id),
      says: `is an ISATAP tunnel endpoint at ${ipv4(id)}`,
      why: "ISATAP carries IPv6 over an IPv4 network, and 5efe marks its addresses (RFC 5214).",
    }
  }
  const groups = [48n, 32n, 16n, 0n].map((shift) => ((id >> shift) & 0xffffn).toString(16))
  if (groups[0] !== "0" && groups.every((group) => /^\d{1,3}$/.test(group) && +group <= 255)) {
    return {
      kind: "written-ipv4",
      ipv4: groups.join("."),
      says: `reads as the IPv4 address ${groups.join(".")}`,
      why: "Administrators often copy the IPv4 address into the last four groups of a dual-stack host. It is a habit, not a standard.",
    }
  }
  if (id <= 0xffffn) {
    return {
      kind: "low",
      says: "is a small number",
      why: "Set by hand, or handed out by DHCPv6. Easy to guess, so scanners try these first.",
    }
  }
  if (groups.includes("0")) {
    return {
      kind: "by-hand",
      says: "has a pattern",
      why: "Set by hand, or handed out by DHCPv6. A random one has an empty group about once in 16,000.",
    }
  }
  return {
    kind: "random",
    says: "looks random",
    why: "Either a temporary privacy address (RFC 8981) or one that stays the same on this network only (RFC 7217). The address cannot tell which.",
  }
}

function multicastParts(value: bigint): AddressPart[] {
  const flags = Number(bits(value, 8, 12))
  const scope = scopeOf(Number(bits(value, 12, 16)))
  const [rendezvous, fromPrefix, temporary] = [flags & 4, flags & 2, flags & 1]
  const parts = [
    part(value, 0, 8, "Multicast", "Every group address starts with ff"),
    part(
      value,
      8,
      12,
      "Flags",
      [
        temporary ? "T: made up for this use" : "Permanent, assigned by IANA",
        fromPrefix && "P: built from a unicast prefix",
        rendezvous && "R: carries the rendezvous point",
      ]
        .filter(Boolean)
        .join(". ")
    ),
    part(value, 12, 16, "Scope", scope ? `${scope.name}. ${scope.reach}` : "Not assigned"),
  ]
  if (blockAt(value, 104, 6).base === blockOf(SOLICITED_NODE.address).base) {
    return [
      ...parts,
      part(value, 16, 104, "Solicited-node prefix", "Fixed by RFC 4291"),
      part(value, 104, 128, "Copied bits", "The last 24 bits of the address being looked for"),
    ]
  }
  if (!fromPrefix) return [...parts, part(value, 16, 128, "Group ID", "Which group this is")]

  const length = Number(bits(value, 24, 32))
  const prefix = formatBlock(blockAt(bits(value, 32, 96) << 64n, Math.min(length, 64), 6))
  const middle = rendezvous
    ? [
        part(value, 16, 20, "Reserved", "Zero"),
        part(value, 20, 24, "RP interface ID", "The end of the rendezvous point address"),
      ]
    : [part(value, 16, 24, "Reserved", "Zero")]
  return [
    ...parts,
    ...middle,
    part(value, 24, 32, "Prefix length", `${length} bits of the next part count`),
    part(
      value,
      32,
      96,
      "Network prefix",
      length === 0
        ? "Empty: source-specific multicast (RFC 4607)"
        : `The group belongs to ${prefix}`
    ),
    part(value, 96, 128, "Group ID", "Which group this is"),
  ]
}

const interfacePart = (value: bigint) =>
  part(value, 64, 128, "Interface ID", "Which device on the network")

function partsOf(value: bigint, kind: IPv6RangeEntry): AddressPart[] {
  switch (kind.range) {
    case "::/128":
    case "::1/128":
      return []
    case "::/96":
    case "::ffff:0:0/96":
    case "64:ff9b::/96":
      return [
        part(value, 0, 96, "Prefix", kind.name),
        part(value, 96, 128, "IPv4 address", ipv4(value)),
      ]
    case "64:ff9b:1::/48":
      return [
        part(value, 0, 48, "Prefix", kind.name),
        part(value, 48, 96, "Translator prefix", "Chosen by the network"),
        part(value, 96, 128, "IPv4 address", `${ipv4(value)}, if the translator uses a /96`),
      ]
    case "2001::/32":
      return [
        part(value, 0, 32, "Prefix", kind.name),
        part(value, 32, 64, "Teredo server", ipv4(bits(value, 32, 64))),
        part(value, 64, 80, "Flags", bits(value, 64, 65) ? "Behind a cone NAT" : "No cone NAT"),
        part(value, 80, 96, "Client port", `UDP ${bits(value, 80, 96) ^ 0xffffn}, stored inverted`),
        part(
          value,
          96,
          128,
          "Client IPv4 address",
          `${ipv4(value ^ 0xffffffffn)}, stored inverted`
        ),
      ]
    case "2002::/16":
      return [
        part(value, 0, 16, "Prefix", "6to4"),
        part(value, 16, 48, "Site IPv4 address", ipv4(bits(value, 16, 48))),
        part(value, 48, 64, "Subnet ID", "Which network inside the site"),
        interfacePart(value),
      ]
    case "fc00::/7":
    case "fd00::/8":
      return [
        part(value, 0, 8, "Prefix", kind.name),
        part(value, 8, 48, "Global ID", "40 random bits, so two sites can merge without a clash"),
        part(value, 48, 64, "Subnet ID", "Which network inside the site"),
        interfacePart(value),
      ]
    case "fe80::/10":
    case "fec0::/10":
      return [
        part(value, 0, 10, "Prefix", kind.name),
        part(
          value,
          10,
          64,
          kind.range === "fe80::/10" ? "Zero" : "Subnet ID",
          kind.range === "fec0::/10"
            ? "Which network inside the site"
            : bits(value, 10, 64) === 0n
              ? "Always zero"
              : "Should be zero (RFC 4291), and some systems drop it"
        ),
        interfacePart(value),
      ]
    case "ff00::/8":
      return multicastParts(value)
    case "2001:10::/28":
    case "2001:20::/28":
    case "2001:30::/28":
      return [
        part(value, 0, 28, "Prefix", kind.name),
        part(value, 28, 128, "Identifier", "Derived from a key, not a place on a network"),
      ]
    default:
      if (kind.range === "::/0") return []
      return [part(value, 0, 64, "Network", "The first 64 bits route to it"), interfacePart(value)]
  }
}

// rfc 4291 s2.5.1 fixes 64-bit interface ids for ordinary unicast, and these kinds follow it
const HAS_INTERFACE_ID = new Set([
  "2000::/3",
  "2001:db8::/32",
  "3fff::/20",
  "2002::/16",
  "fc00::/7",
  "fd00::/8",
  "fe80::/10",
  "fec0::/10",
])

function embeddedIn(value: bigint, kind: IPv6RangeEntry, length: number): EmbeddedIPv4[] {
  const upTo = (to: number, label: string, address: bigint) =>
    to <= length ? [{ label, address: ipv4(address) }] : []
  switch (kind.range) {
    case "::ffff:0:0/96":
    case "::/96":
    case "64:ff9b::/96":
      return upTo(128, "IPv4 address", value)
    case "2001::/32":
      return [
        ...upTo(128, "Client IPv4 address", value ^ 0xffffffffn),
        ...upTo(64, "Teredo server", bits(value, 32, 64)),
      ]
    case "2002::/16":
      return upTo(48, "Site IPv4 address", bits(value, 16, 48))
    default:
      return []
  }
}

// the registered meaning of a group, whatever scope it was sent with
export function multicastGroupName(address: string): { name: string; use: string } | null {
  const value = parse(address)
  if (blockAt(value, 104, 6).base === blockOf(SOLICITED_NODE.address).base) return SOLICITED_NODE
  // flags other than zero mean the number was not assigned by iana
  if (bits(value, 0, 12) !== 0xff0n) return null
  const text = bigIntToAddress(value, 6)
  const anyScope = text.replace(/^(ff0)[0-9a-f]/, "$1x")
  return (
    MULTICAST_GROUPS.find((group) => group.address === text || group.address === anyScope) ?? null
  )
}

export interface IPv6Report {
  compressed: string
  expanded: string
  kind: IPv6RangeEntry
  // how far it reaches, in the words of rfc 4007
  scope: string
  routable: Routable
  parts: AddressPart[]
  embedded: EmbeddedIPv4[]
  interfaceId: InterfaceIdReading | null
  // neighbour discovery only applies to an address a device can hold
  solicitedNode: string | null
  group: { name: string; use: string } | null
  // the ethernet destination of a multicast packet
  groupMac: string | null
  reverse: string
}

// a length below 128 describes the network that starts at the address, so only the bits it fixes
export function describeIPv6(address: string, length = 128): IPv6Report {
  const value = parse(address)
  const kind = kindOf(value, length)
  const compressed = bigIntToAddress(value, 6)
  const multicast = kind.range === "ff00::/8"
  const single = length === 128
  const onLink = HAS_INTERFACE_ID.has(kind.range) && single
  // the reserved space that starts at :: holds :: and ::1
  const mixed = kind.name === SEVERAL_BLOCKS || (kind.range === "::/0" && value === 0n)
  const varies = mixed || (multicast && length < 16)
  return {
    compressed,
    expanded: expandIPv6(compressed),
    kind,
    scope: varies
      ? "Varies"
      : multicast
        ? (scopeOf(Number(bits(value, 12, 16)))?.name ?? "Not assigned")
        : kind.range === "fe80::/10" || kind.range === "::1/128"
          ? "Link-local"
          : kind.range === "::/128"
            ? "None"
            : "Global",
    routable: multicast && !varies && Number(bits(value, 12, 16)) < 14 ? "No" : kind.routable,
    parts: partsOf(value, kind).filter((item) => item.to <= length),
    embedded: embeddedIn(value, kind, length),
    interfaceId: onLink ? readInterfaceId(compressed) : null,
    solicitedNode: onLink ? solicitedNodeMulticast(compressed) : null,
    group: multicast ? multicastGroupName(compressed) : null,
    groupMac: multicast && single ? groupMac(compressed) : null,
    reverse: reverseName(expandIPv6(compressed)),
  }
}

export interface SubnetRow {
  index: bigint
  cidr: string
  // the address people give the gateway
  first: string
}

export function subnetAt(block: Block, length: number, index: bigint): SubnetRow {
  const base = block.base + (index << BigInt(128 - length))
  return {
    index,
    cidr: formatBlock({ version: 6, base, prefix: length }),
    first: bigIntToAddress(base + 1n, 6),
  }
}

// each step is one hex digit, so a subnet can be read off the address
export const planLengths = (prefix: number): number[] =>
  [32, 36, 40, 44, 48, 52, 56, 60, 64].filter((length) => length > prefix)

export const holds = (block: Block, value: bigint): boolean => {
  const range = rangeOf(block)
  return value >= range.start && value <= range.end
}

// the base of a block names the block, not a device in it
export const lengthOf = ({ value, prefix }: NonNullable<IPv6Input["address"]>): number =>
  prefix !== null && prefix < 127 && blockAt(value, prefix, 6).base === value ? prefix : 128

export interface IPv6Input {
  // null when only a mac was given
  address: { text: string; value: bigint; prefix: number | null; zone?: string } | null
  mac: MacInfo | null
}

export type IPv6InputResult = ({ ok: true } & IPv6Input) | { ok: false; error: string }

const NOT_IPV6 =
  "Not an IPv6 address or a MAC address. Try 2001:db8::1, 2001:db8::/48 or 00:11:22:33:44:55."

// an address or prefix in any notation, a mac, or one of each
export function readIPv6Input(text: string): IPv6InputResult {
  const alone = parseMac(text)
  if (alone) return { ok: true, address: null, mac: alone }

  let address: IPv6Input["address"] = null
  let mac: MacInfo | null = null
  for (const token of text.split(/[\s,;]+/).filter(Boolean)) {
    const asMac = parseMac(token)
    if (asMac) {
      mac ??= asMac
      continue
    }
    const [, written, length] = /^([^/]+)\/([^/]*)$/.exec(token) ?? [undefined, token, undefined]
    const reading = readAddress(written)
    if (reading?.version === 4) {
      return {
        ok: false,
        error: `${reading.address} is an IPv4 address. IP Converter shows its IPv6 forms.`,
      }
    }
    if (!reading || address) return { ok: false, error: NOT_IPV6 }
    const prefix = length === undefined ? null : parsePrefixText(length, 128)
    if (length !== undefined && prefix === null) {
      return {
        ok: false,
        error: "Prefix length must be a whole number from 0 to 128, such as /64.",
      }
    }
    address = { text: reading.address, value: reading.value, prefix, zone: reading.zone }
  }
  return address || mac ? { ok: true, address, mac } : { ok: false, error: NOT_IPV6 }
}
