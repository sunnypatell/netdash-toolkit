import {
  EVERYTHING,
  parseNumbers,
  readRanges,
  selectAddresses,
  type Selection,
} from "@/lib/ip-enumerate"
import { specialUseScope } from "@/lib/ip-formats"
import { classifyIPv6 } from "@/lib/ipv6-address"
import { writeMac, type MacFormat } from "@/lib/mac-format"
import { bigIntToAddress } from "@/lib/net/cidr"
import { uniformIndex, type RandomFill } from "@/lib/password-gen"

export type { RandomFill }

// every bounded draw rejects the uneven tail, so no value in range is likelier than another

export function randomInt(min: number, max: number, fill?: RandomFill): number {
  if (!Number.isInteger(min) || !Number.isInteger(max)) throw new Error("bounds must be integers")
  if (max < min) throw new Error("max must be >= min")
  return min + uniformIndex(max - min + 1, fill)
}

export function randomBits(count: number, fill?: RandomFill): bigint {
  let value = 0n
  for (let left = count; left > 0; left -= 32) {
    const size = Math.min(left, 32)
    value = (value << BigInt(size)) | BigInt(randomInt(0, 2 ** size - 1, fill))
  }
  return value
}

export function randomBelow(size: bigint, fill?: RandomFill): bigint {
  if (size <= 0n) throw new Error("size must be positive")
  const width = (size - 1n).toString(2).length
  for (;;) {
    const value = randomBits(width, fill)
    if (value < size) return value
  }
}

export interface Pool {
  // completes "10 random addresses from ..."
  name: string
  // null when it is too big and too patchy to count
  size: bigint | null
  draw: (fill?: RandomFill) => string
}

const PUBLIC = /^(?:public|internet)(?:\s*ip)?\s*v?([46])?$/i

const publicIPv4: Pool = {
  name: "public IPv4 space",
  size: null,
  draw: (fill) => {
    for (;;) {
      const value = randomInt(0, 0xffffffff, fill)
      // .0 and .255 are network and broadcast addresses in most plans
      if (specialUseScope(value).name === "Public" && ![0, 255].includes(value & 0xff)) {
        return bigIntToAddress(BigInt(value), 4)
      }
    }
  },
}

const publicIPv6: Pool = {
  name: "global unicast IPv6 space",
  size: null,
  draw: (fill) => {
    for (;;) {
      const address = bigIntToAddress((1n << 125n) | randomBits(125, fill), 6)
      if (classifyIPv6(address).prefix === "2000::/3") return address
    }
  },
}

function poolOf(name: string, { count, at }: Selection): Pool {
  return {
    name,
    size: count,
    draw: (fill) => {
      const { value, version } = at(randomBelow(count, fill))
      return bigIntToAddress(value, version)
    },
  }
}

// a prefix, a range, a pattern, several of them, or "public ipv4"
export function readPool(text: string): Pool | { error: string } {
  const open = PUBLIC.exec(text.trim())
  if (open) return open[1] === "6" ? publicIPv6 : publicIPv4
  const { entries, problems } = readRanges(text)
  if (entries.length === 0 || problems.length > 0) {
    return {
      error: `${problems[0]?.reason ?? "Nothing to draw from yet."} Try 10.0.0.0/8, 192.168.1.50-99 or public ipv4.`,
    }
  }
  const usable = { ...EVERYTHING, includeNetwork: false, includeBroadcast: false }
  return poolOf(entries.map((entry) => entry.text).join(", "), selectAddresses(entries, usable))
}

export const MAC_KINDS = ["local", "universal", "multicast", "any"] as const
export type MacKind = (typeof MAC_KINDS)[number]

// ieee 802 8.2: the lowest bit of the first octet marks a group, the next one a locally made address
export function applyMacKind(firstOctet: number, kind: MacKind): number {
  switch (kind) {
    case "local":
      return (firstOctet & 0xfc) | 0x02
    case "universal":
      return firstOctet & 0xfc
    case "multicast":
      return firstOctet | 0x01
    case "any":
      return firstOctet
  }
}

// 2 to 11 hex digits in any notation: an oui, a longer company block, or part of one
export function readMacPrefix(text: string): string | null {
  const hex = text.trim().replace(/[:.\-\s]/g, "")
  return /^[0-9a-f]{2,11}$/i.test(hex) ? hex.toUpperCase() : null
}

export interface MacOptions {
  kind: MacKind
  // hex digits every address starts with; empty lets the kind decide
  prefix: string
  format: MacFormat
  upper: boolean
}

export function randomMac(options: MacOptions, fill?: RandomFill): string {
  const { prefix } = options
  const rest = 12 - prefix.length
  let hex =
    prefix +
    randomBits(rest * 4, fill)
      .toString(16)
      .padStart(rest, "0")
  if (!prefix) {
    const first = applyMacKind(Number.parseInt(hex.slice(0, 2), 16), options.kind)
    hex = first.toString(16).padStart(2, "0") + hex.slice(2)
  }
  return writeMac(hex, options.format, options.upper)
}

export function macPoolSize({ kind, prefix }: MacOptions): bigint {
  if (prefix) return 16n ** BigInt(12 - prefix.length)
  return 1n << BigInt({ local: 46, universal: 46, multicast: 47, any: 48 }[kind])
}

// rfc 4193 s3.2: fd, then a random 40-bit global id
export function randomUla(fill?: RandomFill): string {
  return `${bigIntToAddress(((0xfdn << 40n) | randomBits(40, fill)) << 80n, 6)}/48`
}

export function readPorts(text: string): number[] | null {
  return parseNumbers(text, 1, 65535)
}

export const UUID_STYLES = ["plain", "upper", "braces", "bare", "urn"] as const
export type UuidStyle = (typeof UUID_STYLES)[number]

export interface UuidOptions {
  version: "4" | "7"
  style: UuidStyle
}

const STYLE: Record<UuidStyle, (uuid: string) => string> = {
  plain: (uuid) => uuid,
  upper: (uuid) => uuid.toUpperCase(),
  braces: (uuid) => `{${uuid}}`,
  bare: (uuid) => uuid.replaceAll("-", ""),
  urn: (uuid) => `urn:uuid:${uuid}`,
}

// rfc 9562 s5.4 and s5.7. crypto.randomUUID only exists on https pages, and only makes version 4
export function randomUuid(
  { version, style }: UuidOptions,
  now: number,
  fill?: RandomFill
): string {
  const head = version === "4" ? randomBits(48, fill) : BigInt(now) & 0xffffffffffffn
  const value =
    (head << 80n) |
    (BigInt(version) << 76n) |
    (randomBits(12, fill) << 64n) |
    (0b10n << 62n) |
    randomBits(62, fill)
  const hex = value.toString(16).padStart(32, "0")
  return STYLE[style](hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"))
}

export const uuidTime = (uuid: string): number =>
  Number.parseInt(
    uuid
      .replace(/^urn:uuid:/, "")
      .replace(/[{}-]/g, "")
      .slice(0, 12),
    16
  )

// different values. entries that overlap hold fewer than they count, so the tries are limited
export function drawUnique(count: number, size: bigint | null, draw: () => string): string[] {
  const wanted = size !== null && size < BigInt(count) ? Number(size) : count
  const values = new Set<string>()
  for (let tries = wanted * 40 + 100; values.size < wanted && tries > 0; tries--) values.add(draw())
  return [...values]
}

export function drawPorts(count: number, ports: readonly number[], fill?: RandomFill): string[] {
  const left = [...ports]
  const wanted = Math.min(count, left.length)
  for (let index = 0; index < wanted; index++) {
    const pick = randomInt(index, left.length - 1, fill)
    ;[left[index], left[pick]] = [left[pick], left[index]]
  }
  return left.slice(0, wanted).map(String)
}

export type LegacyKind = "ipv4" | "ipv6"

// what the old kind menus drew from, as text the one field understands
export const LEGACY_POOLS: Record<LegacyKind, Record<string, string>> = {
  ipv4: {
    any: "1.0.0.0-223.255.255.255",
    public: "public ipv4",
    "private-a": "10.0.0.0/8",
    "private-b": "172.16.0.0/12",
    "private-c": "192.168.0.0/16",
    loopback: "127.0.0.0/8",
    "link-local": "169.254.1.0-169.254.254.255",
  },
  ipv6: {
    global: "public ipv6",
    ula: "fd00::/8",
    "link-local": "fe80::/64",
    documentation: "2001:db8::/32",
  },
}
