import {
  addressToBigInt,
  bigIntToAddress,
  blockAt,
  blockSize,
  type Block,
  type IpVersion,
} from "@/lib/net/cidr"
import { ipv4ToInt, isValidIPv4, netmaskToPrefix, parsePrefixText } from "@/lib/network-utils"

export interface LineProblem {
  line: number
  text: string
  reason: string
}

// what an interface name can hold on any of these systems, and nothing a shell or a config would act on
export const isInterfaceWord = (text: string): boolean => /^[A-Za-z][\w./:@-]*$/.test(text)

// a word alone is a typo more often than a port, so a bare one needs a number in it
export const looksLikeInterface = (text: string): boolean =>
  isInterfaceWord(text) && /\d/.test(text)

const IOS_TYPE =
  /^(?:(?:fast|(?:two|five|ten|forty)?gigabit|twentyfivegig|fortygig|hundredgig)?(?:ethernet|e)|ethernet|tengige|bundle-ether|fa|gi|te|twe|fo|hu|eth|vlan|vl|loopback|lo|tunnel|tu|port-channel|po|serial|se|null|bdi|dialer|cellular)$/i

// "GigabitEthernet 0/1" is one name written with a space
export function joinInterfaceNames(tokens: readonly string[]): string[] {
  const joined: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    const next = tokens[i + 1]
    if (
      IOS_TYPE.test(tokens[i]) &&
      next !== undefined &&
      /^\d+(?:[/:.]\d+)*$/.test(next) &&
      !isAddress(next) &&
      readCidr(next) === null
    ) {
      joined.push(tokens[i] + next)
      i++
    } else {
      joined.push(tokens[i])
    }
  }
  return joined
}

export function maskLength(text: string | undefined): number | null {
  if (text === undefined || !isValidIPv4(text)) return null
  try {
    return netmaskToPrefix(text)
  } catch {
    return null
  }
}

export function wildcardLength(text: string | undefined): number | null {
  if (text === undefined || !isValidIPv4(text)) return null
  const value = ipv4ToInt(text)
  return (value & (value + 1)) === 0 ? 32 - Math.log2(value + 1) : null
}

// "10.0.10.0 0.0.0.255", the way ios writes a network statement
export const withWildcard = (block: Block): string =>
  `${bigIntToAddress(block.base, 4)} ${bigIntToAddress(blockSize(block) - 1n, 4)}`

export interface ReadPrefix {
  block: Block
  // written with an address inside the network rather than the network itself
  hostBits: boolean
}

export function toPrefix(address: string, length: number): ReadPrefix | null {
  const parsed = addressToBigInt(address)
  if (!parsed) return null
  const block = blockAt(parsed.value, length, parsed.version)
  return { block, hostBits: block.base !== parsed.value }
}

// "10.0.0.0/8" or "2001:db8::/32"
export function readCidr(token: string): ReadPrefix | null {
  const [address, length, extra] = token.split("/")
  if (length === undefined || extra !== undefined) return null
  const parsed = addressToBigInt(address)
  if (!parsed) return null
  const prefix = parsePrefixText(length, parsed.version === 4 ? 32 : 128)
  return prefix === null ? null : toPrefix(address, prefix)
}

export const defaultRoute = (version: IpVersion): Block => ({ version, base: 0n, prefix: 0 })

export const isAddress = (text: string | undefined): text is string =>
  text !== undefined && addressToBigInt(text) !== null

export const isLinkLocal = (address: string): boolean => /^fe[89ab][0-9a-f]:/i.test(address)

// names and comments come from a paste, so they can never open a line or a quote of their own
export const word = (text: string, max = 50): string =>
  text
    .trim()
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)

export const plain = (text: string, max = 80): string =>
  text
    .replace(/[\u0000-\u001f\u007f"'\\?$`]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
