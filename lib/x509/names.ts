import { compressIPv6, isValidIPv4, isValidIPv6 } from "@/lib/network-utils"

const sameAddress = (a: string, b: string) =>
  a === b || (isValidIPv6(a) && isValidIPv6(b) && compressIPv6(a) === compressIPv6(b))

export const isAddress = (host: string) => isValidIPv4(host) || isValidIPv6(host)

// rfc 9525 6.3: a wildcard stands for exactly one label, and never for part of an address
export function nameMatches(pattern: string, host: string): boolean {
  const name = pattern.trim().toLowerCase().replace(/\.$/, "")
  const wanted = host.toLowerCase().replace(/\.$/, "")
  if (isAddress(wanted)) return sameAddress(name, wanted)
  if (!name.startsWith("*.")) return name === wanted
  const dot = wanted.indexOf(".")
  return dot > 0 && wanted.slice(dot) === name.slice(1)
}

export const coversHost = (names: readonly string[], host: string) =>
  names.some((name) => nameMatches(name, host))

// "a.com", "a.com and b.com", "a.com, b.com and 12 more"
export function listNames(names: readonly string[], shown = 2): string {
  if (names.length === 0) return "no names"
  const visible = names.slice(0, shown)
  const rest = names.length - visible.length
  const parts = rest > 0 ? [...visible, `${rest} more`] : visible
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
}
