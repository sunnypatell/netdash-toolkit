import { runDesktop } from "@/lib/desktop"
import { RECORD_TYPES, type RecordType } from "@/lib/net/dns-records"
import { RR_TYPES, typeName } from "@/lib/net/dns-wire"
import {
  RESOLVERS,
  askResolver,
  joinTxt,
  toReply,
  type AskOptions,
  type ResolverId,
  type ResolverReply,
} from "@/lib/net/doh"
import { nonPublicReason, parseTarget, refang, reverseName } from "@/lib/net/target"
import { compressIPv6 } from "@/lib/network-utils"

export interface DnsQuery {
  // the name sent, without its final dot
  name: string
  // the address behind a reverse lookup
  address?: string
  type?: RecordType
  // from "@1.1.1.1" on a dig line
  server?: string
}

const COMMANDS = /^(?:dig|delv|nslookup|host|drill|kdig|doggo|resolve-dnsname)(?:\.exe)?$/i
// dig options whose value says nothing about the name, such as -p 53
const VALUE_OPTION = /^-[bcfkpy]$/
const LABEL = "[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?"
// also a lone tld and a wildcard, which are dns names without being host names
const DNS_NAME = new RegExp(`^(?:\\*\\.)?${LABEL}(?:\\.${LABEL})*$`, "i")

// also type65, the way an older dig writes https
const typeWord = (word: string) => word.toUpperCase().replace(/^TYPE(\d+)$/, (_, n) => typeName(+n))
const asType = (word: string): RecordType | undefined =>
  RECORD_TYPES.find((type) => type === typeWord(word))
// a type this tool does not offer is still not a name or a server
const isOtherType = (word: string) =>
  /^(?:any|axfr|ixfr|spf|type\d+)$/i.test(word) || Object.hasOwn(RR_TYPES, word.toUpperCase())

export function addressOfReverseName(name: string): string | null {
  const v4 = /^((?:\d{1,3}\.){4})in-addr\.arpa$/i.exec(name)
  if (v4) return v4[1].split(".").filter(Boolean).reverse().join(".")
  const v6 = /^((?:[0-9a-f]\.){32})ip6\.arpa$/i.exec(name)
  if (!v6) return null
  const nibbles = v6[1].replaceAll(".", "").split("").reverse().join("")
  return compressIPv6(nibbles.match(/.{4}/g)!.join(":"))
}

function readName(text: string): Pick<DnsQuery, "name" | "address"> | null {
  if (text === ".") return { name: "." }
  const target = parseTarget(text)
  if (target?.kind === "ip") return { name: reverseName(target.ip), address: target.ip }
  if (target?.kind === "prefix" || target?.kind === "asn") return null
  if (target?.kind === "domain") {
    const address = addressOfReverseName(target.host)
    return address ? { name: target.host, address } : { name: target.host }
  }
  const bare = refang(text).replace(/\.$/, "").toLowerCase()
  return DNS_NAME.test(bare) && bare.length <= 253 && !/(?:^|\.)\d+$/.test(bare)
    ? { name: bare }
    : null
}

// a name, a url, an address, or a whole dig, nslookup or zone file line
export function parseDnsQuery(input: string): DnsQuery | null {
  const words = input
    .trim()
    .replace(/^[$>#;]+\s*/, "")
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 1) {
    const only = readName(words[0])
    return only && (only.address ? { ...only, type: "PTR" } : only)
  }

  const isCommand = COMMANDS.test(words[0] ?? "")
  if (isCommand) words.shift()
  let type: RecordType | undefined
  let server: string | undefined
  const names: string[] = []
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    const option = /^-(?:type|querytype|qt|q)=(\w+)$/i.exec(word)
    if (option) type = asType(option[1])
    else if (/^-(?:t|type)$/i.test(word)) type = asType(words[++i] ?? "")
    else if (/^-server$/i.test(word)) server = words[++i]
    else if (isCommand && VALUE_OPTION.test(word)) i++
    else if (word.startsWith("@")) server = word.slice(1)
    // a class or a ttl, which a zone file may write as 1h30m
    else if (/^[-+]/.test(word) || /^(?:in|\d+(?:[smhdw]\d+)*[smhdw]?)$/i.test(word)) continue
    else if (asType(word) && (names.length > 0 || isCommand || words.length > 1)) {
      type = asType(word)
      // what follows the type on a zone file line is its data
      if (!isCommand && names.length > 0) break
    } else if (!isOtherType(word)) names.push(word)
  }
  const found = names.length > 0 ? readName(names[0]) : null
  if (!found) return null
  // several words without a command are a zone file line or a sentence
  if (!isCommand && (names.length > 1 || !/[.:]/.test(names[0]))) return null
  // nslookup takes the server as a second bare word
  if (isCommand && names[1]) server ??= names[1]
  return { ...found, type: found.address ? "PTR" : type, ...(server ? { server } : {}) }
}

export interface DnsServer {
  id: string
  label: string
  address?: string
  // port 53 from the desktop app rather than https from the page
  direct: boolean
}

const WEB_SERVERS: readonly DnsServer[] = RESOLVERS.map(({ id, label, address }) => ({
  id,
  label,
  address,
  direct: false,
}))

const DIRECT_SERVERS: readonly DnsServer[] = [
  { id: "system", label: "This device's resolver", direct: true },
  { id: "quad9", label: "Quad9", address: "9.9.9.9", direct: true },
  { id: "opendns", label: "OpenDNS", address: "208.67.222.222", direct: true },
  { id: "adguard", label: "AdGuard", address: "94.140.14.14", direct: true },
]

const OTHER_ADDRESSES: Record<string, string> = {
  "1.0.0.1": "1.1.1.1",
  "2606:4700:4700::1111": "1.1.1.1",
  "2606:4700:4700::1001": "1.1.1.1",
  "one.one.one.one": "1.1.1.1",
  "8.8.4.4": "8.8.8.8",
  "2001:4860:4860::8888": "8.8.8.8",
  "2001:4860:4860::8844": "8.8.8.8",
  "dns.google": "8.8.8.8",
  "45.11.45.11": "185.222.222.222",
  "76.76.10.0": "76.76.2.0",
  "86.54.11.200": "86.54.11.100",
  "149.112.112.112": "9.9.9.9",
  "2620:fe::fe": "9.9.9.9",
  "dns.quad9.net": "9.9.9.9",
  "208.67.220.220": "208.67.222.222",
  "94.140.15.15": "94.140.14.14",
}

export const serversFor = (desktop: boolean): readonly DnsServer[] =>
  desktop ? [DIRECT_SERVERS[0], ...WEB_SERVERS, ...DIRECT_SERVERS.slice(1)] : WEB_SERVERS

// `wanted` is a server id from a link, or "@address" from a pasted command
export function pickServer(
  wanted: string,
  desktop: boolean
): { server: DnsServer; notice: string | null } {
  const id = wanted === "native" ? "system" : wanted
  const address = id.startsWith("@") ? id.slice(1).toLowerCase().replace(/\.$/, "") : null
  const known = [...WEB_SERVERS, ...DIRECT_SERVERS].find((server) =>
    address ? server.address === (OTHER_ADDRESSES[address] ?? address) : server.id === id
  )
  if (known && (desktop || !known.direct)) return { server: known, notice: null }
  if (address && desktop) {
    return { server: { id, label: address, address, direct: true }, notice: null }
  }
  const server = WEB_SERVERS[0]
  const label = known?.label ?? address
  return {
    server,
    notice: label
      ? `${label} does not answer web pages, so ${server.label} is asked instead.`
      : null,
  }
}

export async function askServer(
  server: DnsServer,
  name: string,
  type: string,
  options: AskOptions = {}
): Promise<ResolverReply> {
  if (!server.direct) return askResolver(server.id as ResolverId, name, type, options)
  const reply = await runDesktop(
    "dns",
    { name, type, server: server.address, dnssec: options.dnssec },
    { signal: options.signal }
  )
  const clean = (records: typeof reply.answers) =>
    records.map((record) => ({
      ...record,
      name: record.name.replace(/(.)\.$/, "$1").toLowerCase(),
      data: record.type === "TXT" ? joinTxt(record.data) : record.data,
    }))
  return toReply(
    {
      status: reply.status,
      authoritative: reply.authoritative,
      authenticated: reply.authenticated,
      truncated: false,
      answers: clean(reply.answers),
      authority: clean(reply.authority),
      errors: reply.errors ?? [],
    },
    { name, type, resolver: reply.server, ms: reply.ms }
  )
}

// why a public resolver cannot know this address
export function privateAddressText({ address }: DnsQuery): string | null {
  const reason = address ? nonPublicReason(address) : null
  return (
    reason && `${address} is not a public address (${reason}), so public DNS has no name for it.`
  )
}
