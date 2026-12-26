import { nonPublicReason } from "@/lib/net/target"

// names and numbers set aside, so nothing on the public internet answers for them

// endings networks use inside; asking a public resolver would only leak the name
const LOCAL_ENDINGS = new Set(
  "corp home internal intranet lan local localdomain localhost private".split(" ")
)

export const isLocalEnding = (tld: string): boolean => LOCAL_ENDINGS.has(tld)

function isLocalName(host: string): boolean {
  if (host.includes(":")) return false
  const name = host.toLowerCase()
  return (
    !name.includes(".") ||
    /(?:^|\.)home\.arpa$/.test(name) ||
    isLocalEnding(name.slice(name.lastIndexOf(".") + 1))
  )
}

// why nothing on the internet can reach a host, for the start of a sentence
export function hiddenReason(hostname: string): string | null {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "")
  const reason = nonPublicReason(host)
  if (reason) return `${host} is not a public address (${reason})`
  return isLocalName(host) ? `${host} is a name only your network knows` : null
}

// rfc 6761 and its additions: names no registry will ever sell
const SPECIAL_TLDS = new Map([
  ["alt", "set aside for names outside DNS"],
  ["example", "set aside for documentation"],
  ["internal", "set aside for private networks"],
  ["invalid", "set aside for names that must never exist"],
  ["local", "used by multicast DNS on local networks"],
  ["localhost", "set aside for the machine itself"],
  ["onion", "used by Tor onion services"],
  ["test", "set aside for testing"],
])

export const specialUse = (tld: string): string | undefined => SPECIAL_TLDS.get(tld)

const PRIVATE_ASN = "private, so every network may use it internally (RFC 6996)"
const DOCUMENTATION_ASN = "reserved for documentation (RFC 5398)"

const SPECIAL_ASNS: [first: number, last: number, scope: string, is: string][] = [
  [0, 0, "reserved", "reserved (RFC 7607)"],
  [
    23456,
    23456,
    "reserved",
    "AS_TRANS, the stand-in old routers show for a 32-bit AS number (RFC 6793)",
  ],
  [64496, 64511, "documentation", DOCUMENTATION_ASN],
  [64512, 65534, "private use", PRIVATE_ASN],
  [65535, 65535, "reserved", "reserved (RFC 7300)"],
  [65536, 65551, "documentation", DOCUMENTATION_ASN],
  [65552, 131071, "reserved", "reserved by IANA"],
  [4200000000, 4294967294, "private use", PRIVATE_ASN],
  [4294967295, 4294967295, "reserved", "reserved (RFC 7300)"],
]

const specialAsn = (asn: number) =>
  SPECIAL_ASNS.find(([first, last]) => asn >= first && asn <= last)

// one or two words, for a table
export const asnScope = (asn: number): string | undefined => specialAsn(asn)?.[2]

export const specialAsnUse = (asn: number): string | undefined => specialAsn(asn)?.[3]
