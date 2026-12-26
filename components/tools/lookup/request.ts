import {
  addressToBigInt,
  bigIntToAddress,
  blockAt,
  contains,
  lastAddress,
  rangeOf,
  type Block,
} from "@/lib/net/cidr"
import { toBlock } from "@/lib/net/providers/rpki"
import { specialAsnUse } from "@/lib/net/special-use"
import { nonPublicReason, parseTarget, refang, targetText, type Target } from "@/lib/net/target"
import { IPV4_SPECIAL_RANGES } from "@/lib/reference/ipv4-ranges"
import { IPV6_SPECIAL_RANGES } from "@/lib/reference/ipv6-ranges"

export const MAX_TARGETS = 100

export type LookupRequest =
  | { kind: "empty" }
  | { kind: "invalid"; error: string }
  | { kind: "one"; target: Target }
  // dropped: how many went over the cap
  | { kind: "many"; targets: Target[]; dropped: number }

// a /32 or /128 is one address, and people paste them out of route tables and allow lists
function single(target: Target): Target {
  if (target.kind !== "prefix" || target.length !== (target.version === 4 ? 32 : 128)) return target
  return { kind: "ip", ip: target.prefix.split("/")[0], version: target.version }
}

const isAddress = (target: Target) => target.kind === "ip" || target.kind === "prefix"

function readWord(word: string): Target | null {
  const whole = parseTarget(word) ?? parseTarget(word.replace(/[.:]+$/, ""))
  if (whole) return whole
  // logs write unknown[45.33.32.156]: and [client 45.33.32.156:51234]
  const parts = word.split(/[[\]]/).flatMap((part) => parseTarget(part) ?? [])
  return parts.find(isAddress) ?? parts.at(0) ?? null
}

// one thing, a list of things, or a log line with addresses somewhere in it
export function readRequest(text: string): LookupRequest {
  const pasted = text.trim()
  if (!pasted) return { kind: "empty" }
  // route tables and whois answers often leave the "AS" out
  const whole = parseTarget(/^\d{1,6}$/.test(pasted) ? `AS${pasted}` : pasted)
  if (whole) return { kind: "one", target: single(whole) }

  const words = refang(pasted)
    .split(/[\s,;|<>"'`()=]+/)
    .filter((word) => /\w/.test(word))
  const read = words.map(readWord)
  // in free text only a number is unmistakable: "auth.log" would pass for a host name
  const wanted = read.every((target) => target !== null)
    ? read
    : read.filter((target) => target !== null && target.kind !== "domain")
  const targets = [
    ...new Map(
      wanted
        .filter((target) => target !== null)
        .map(single)
        .map((target) => [targetText(target), target])
    ).values(),
  ]
  if (targets.length === 0) {
    return {
      kind: "invalid",
      error: `Nothing to look up in "${pasted.slice(0, 60)}". Enter a domain, an address such as 8.8.8.8, a prefix such as 1.1.1.0/24, or an AS number such as AS13335.`,
    }
  }
  if (targets.length === 1) return { kind: "one", target: targets[0] }
  return {
    kind: "many",
    targets: targets.slice(0, MAX_TARGETS),
    dropped: Math.max(0, targets.length - MAX_TARGETS),
  }
}

// what was recognised and nothing else: a pasted link or log line can carry a password or a token
export function requestText(request: LookupRequest): string {
  if (request.kind === "one") return targetText(request.target)
  return request.kind === "many" ? request.targets.map(targetText).join(" ") : ""
}

export interface SpecialSpace {
  // completes "10.0.0.1 is ..."
  says: string
  why: string
  range: string | null
  registryName: string | null
  rfc: string | null
  use: string | null
  // the ipv4 address inside a mapped, translated or tunnelled ipv6 one
  embedded: string | null
}

const SAYS: Record<string, string> = {
  "this network": "a placeholder for “this network”",
  private: "private address space",
  "carrier-grade NAT": "carrier-grade NAT space",
  loopback: "loopback space",
  "link-local": "link-local space",
  "protocol assignments": "held for IETF protocols",
  documentation: "reserved for documentation",
  benchmarking: "reserved for benchmarking",
  "a retired 6to4 relay": "retired 6to4 relay space",
  multicast: "multicast space",
  reserved: "reserved space",
  unspecified: "the unspecified address",
}

const WHY: Record<string, string> = {
  private:
    "It only means something inside the network that uses it, and thousands of networks use the same one.",
  "carrier-grade NAT":
    "A provider uses it between its own equipment and its customers, so it never appears on the internet.",
  loopback: "It never leaves the machine that uses it.",
  "link-local": "It only works on one network link and is never routed.",
  documentation: "It appears in manuals and examples and is never routed.",
  multicast: "It names a group of receivers, not a host, so nobody owns it.",
  "a retired 6to4 relay": "RFC 7526 withdrew it in 2015, so nothing should answer from it.",
}

const SPECIAL = [
  ...IPV4_SPECIAL_RANGES.map((row) => ({ ...row, name: row.type, routable: "No" as const })),
  ...IPV6_SPECIAL_RANGES,
].map((row) => ({ ...row, block: toBlock(row.range)! }))

const LOW_32 = 0xffffffffn
const CARRIES = "Each address carries an IPv4 address, and that one has an owner."

interface Wording {
  says: string
  why: string
  // the ipv4 address inside, from the ipv6 one
  inside?: (value: bigint) => bigint
}

// ranges the general words above would describe wrongly
const BY_RANGE: Record<string, Wording> = {
  "::ffff:0:0/96": {
    says: "IPv4 written as IPv6",
    why: CARRIES,
    inside: (value) => value & LOW_32,
  },
  "64:ff9b::/96": {
    says: "NAT64 space, which a translator turns into IPv4",
    why: CARRIES,
    inside: (value) => value & LOW_32,
  },
  "2002::/16": {
    says: "6to4 tunnel space",
    why: CARRIES,
    inside: (value) => (value >> 80n) & LOW_32,
  },
  "2001::/32": {
    says: "Teredo tunnel space",
    why: CARRIES,
    // rfc 4380: the client's address is stored with every bit flipped
    inside: (value) => ~value & LOW_32,
  },
  "255.255.255.255/32": {
    says: "the broadcast address",
    why: "It reaches every host on the local link and goes no further.",
  },
}

const local = (says: string, why: string): SpecialSpace => ({
  says,
  why,
  range: null,
  registryName: null,
  rfc: null,
  use: null,
  embedded: null,
})

// answered here, because outside sources return made-up ports and places for reserved space
export function specialSpace(text: string): SpecialSpace | null {
  const [address, length] = text.split("/")
  const parsed = addressToBigInt(address)
  if (!parsed) return null
  const { version, value } = parsed
  const width = version === 4 ? 32 : 128
  const block: Block = blockAt(value, length ? Number(length) : width, version)

  const row = SPECIAL.filter(
    (entry) => entry.routable !== "Yes" && contains(rangeOf(entry.block), rangeOf(block))
  )
    .sort((a, b) => b.block.prefix - a.block.prefix)
    .at(0)
  // a block can begin in special space and run on into public space, so both ends have to agree
  const first = nonPublicReason(address)
  const last = nonPublicReason(bigIntToAddress(lastAddress(block), version))
  const reason = (first === last && first) || ""
  if (row || reason) {
    const named = row && BY_RANGE[row.range]
    return {
      says: named?.says ?? SAYS[reason] ?? "special-purpose space",
      why:
        named?.why ?? WHY[reason] ?? "It is not handed out for public use, so nobody announces it.",
      range: row?.range ?? null,
      registryName: row?.name ?? null,
      rfc: row?.rfc ?? null,
      use: row?.description ?? null,
      embedded:
        named?.inside && block.prefix === width
          ? bigIntToAddress(named.inside(block.base), 4)
          : null,
    }
  }

  // wider than anything a registry hands out, so no single holder or route
  if (block.prefix >= (version === 4 ? 8 : 12)) return null
  return local(
    block.prefix === 0
      ? `every IPv${version} address there is`
      : `1/${(1 << block.prefix).toLocaleString("en")} of all IPv${version} addresses`,
    "No registry hands out a block this wide, so it has no holder or route of its own. Look up a smaller prefix."
  )
}

export function specialAsn(asn: number): SpecialSpace | null {
  const says = specialAsnUse(asn)
  return says
    ? local(
        says,
        "No network on the internet uses it as its own, so there is nothing public to look up."
      )
    : null
}
