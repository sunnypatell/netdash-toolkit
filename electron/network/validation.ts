import { isIP, isIPv4, isIPv6 } from "net"
import { domainToASCII } from "url"

// what the renderer may ask for. nothing here is a substitute for spawning without a shell

export type Validation<T> = { valid: true; sanitized: T } | { valid: false; error: string }

const bad = (error: string) => ({ valid: false, error }) as const
const good = <T>(sanitized: T) => ({ valid: true, sanitized }) as const

export const MAX_HOST_LENGTH = 253
export const MAX_PORTS = 4096

const HOSTNAME = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.?$/
const SCOPED = /^(fe[89ab][0-9a-f]:[0-9a-f:]+)%[a-z0-9_.-]{1,16}$/i

const HOST_HELP = "Enter a host name or an IP address, such as example.com."

// everything reaching a command line goes through here
export function validateHost(host: unknown): Validation<string> {
  if (typeof host !== "string" || host.trim() === "") return bad(HOST_HELP)
  const trimmed = host.trim()
  // the idn conversion below would drop a line break instead of refusing it
  if (/[\p{Cc}\s]/u.test(trimmed)) return bad(HOST_HELP)
  if (trimmed.length > MAX_HOST_LENGTH) {
    return bad(`A host name has at most ${MAX_HOST_LENGTH} characters.`)
  }
  // a link-local address means nothing without its interface
  const scoped = SCOPED.exec(trimmed)
  if (scoped) return isIPv6(scoped[1]) ? good(trimmed) : bad(HOST_HELP)
  if (trimmed.includes("%")) return bad(HOST_HELP)
  if (isIP(trimmed)) return good(trimmed.toLowerCase())
  // inet_aton reads 010.0.0.1 as octal and 2130706433 as packed; two layers must not disagree
  if (/^[0-9.]+$/.test(trimmed)) return bad("That number is not a complete IPv4 address.")

  // non-ascii only: the conversion would otherwise turn 0x7f.1 into an address
  const name = (/^[\x20-\x7e]*$/.test(trimmed) ? trimmed : domainToASCII(trimmed)).toLowerCase()
  // the pattern also refuses a leading hyphen, which ping would read as a flag
  return HOSTNAME.test(name) ? good(name) : bad(HOST_HELP)
}

// never reaches a command line, so underscores, wildcards and rfc 2317 slashes are fine
const DNS_LABEL = /^[a-z0-9_*/=+-]{1,63}$/

export function validateDnsName(name: unknown): Validation<string> {
  const help = bad("Enter a name to look up, such as _dmarc.example.com.")
  if (typeof name !== "string" || name.trim() === "") return help
  const trimmed = name.trim()
  if (/[\p{Cc}\s]/u.test(trimmed)) return help
  if (trimmed === ".") return good(".")
  const ascii = /^[\x20-\x7e]*$/.test(trimmed)
    ? trimmed
    : trimmed
        .split(".")
        // whole-name conversion rejects the underscore labels beside an idn
        .map((label) => (/^[\x20-\x7e]*$/.test(label) ? label : domainToASCII(label)))
        .join(".")
  const plain = ascii.replace(/\.$/, "").toLowerCase()
  if (plain.length > MAX_HOST_LENGTH) return bad("A DNS name has at most 253 characters.")
  return plain.split(".").every((label) => DNS_LABEL.test(label)) ? good(plain) : help
}

export function validatePort(port: unknown): port is number {
  return typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65535
}

// the dedupe is the point: without it one port could be sent thousands of connections
export function validatePorts(ports: unknown): Validation<number[]> {
  if (!Array.isArray(ports) || ports.length === 0)
    return bad("Name at least one port, such as 443.")
  if (ports.length > MAX_PORTS) return bad(`Scan at most ${MAX_PORTS} ports at a time.`)
  const list = [...new Set(ports.filter(validatePort))]
  return list.length > 0 ? good(list) : bad("Ports run from 1 to 65535.")
}

export interface Endpoint {
  host: string
  port: number
}

// "9.9.9.9", "[2620:fe::fe]:5353", "ns1.example.com:53"
export function validateDnsServer(server: unknown): Validation<Endpoint | null> {
  if (server === undefined || server === null || server === "") return good(null)
  const help = bad("Enter the DNS server as an address or a name, such as 9.9.9.9.")
  if (typeof server !== "string") return help
  const text = server.trim()
  const parts = isIP(text) ? null : /^(?:\[([^\]]+)\]|([^:]+)):(\d{1,5})$/.exec(text)
  const host = validateHost(parts ? (parts[1] ?? parts[2]) : text.replace(/^\[(.+)\]$/, "$1"))
  const port = parts ? Number(parts[3]) : 53
  return host.valid && validatePort(port) ? good({ host: host.sanitized, port }) : help
}

export function validateUrl(url: unknown): Validation<URL> {
  const help = bad("Enter a web address, such as https://example.com.")
  if (typeof url !== "string" || url.length > 8192 || !URL.canParse(url)) return help
  const parsed = new URL(url)
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return help
  return parsed.hostname ? good(parsed) : help
}

export type WhoisQuery = { kind: "domain" | "ip" | "asn"; text: string }

// one line goes on the wire, so a line break here would be a second query
export function validateWhois(query: unknown): Validation<WhoisQuery> {
  const help = bad("Enter a domain, an IP address or an AS number, such as example.com or AS15169.")
  if (typeof query !== "string") return help
  const text = query.trim()
  if (/^as\d{1,10}$/i.test(text)) return good({ kind: "asn", text: text.toUpperCase() })
  const [address, prefix, extra] = text.split("/")
  if (isIP(address) && extra === undefined && !address.includes("%")) {
    const bits = isIPv4(address) ? 32 : 128
    if (prefix === undefined) return good({ kind: "ip", text: address.toLowerCase() })
    return /^\d{1,3}$/.test(prefix) && Number(prefix) <= bits
      ? good({ kind: "ip", text: `${address.toLowerCase()}/${Number(prefix)}` })
      : help
  }
  const host = validateHost(text)
  if (!host.valid || isIP(host.sanitized) || host.sanitized.includes("%")) return help
  return good({ kind: "domain", text: host.sanitized.replace(/\.$/, "") })
}
