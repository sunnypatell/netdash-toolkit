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
