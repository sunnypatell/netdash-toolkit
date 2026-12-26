import { cached } from "@/lib/net/cache"
import {
  addressToBigInt,
  blockAt,
  compareRanges,
  countAddresses,
  mergeRanges,
  rangeOf,
  type Block,
} from "@/lib/net/cidr"
import { ripestat } from "@/lib/net/providers/ripestat"
import { hedge } from "@/lib/net/providers/shared"
import { getJson } from "@/lib/net/request"

const ROUTINATOR_ENDPOINT = "https://rpki-validator.ripe.net/api/v1/validity"

// a validated roa payload: this network may announce this prefix, cut no finer than maxLength
export interface Vrp {
  asn: number
  prefix: string
  maxLength: number
}

export interface RouteValidity {
  asn: number
  prefix: string
  state: "valid" | "invalid" | "not-found"
  // for an invalid route: the wrong network, or the right one announcing too small a block
  reason: "as" | "length" | null
  // the roas that decided it
  vrps: Vrp[]
}

interface RoutinatorVrp {
  asn: string
  prefix: string
  max_length: string
}

interface RoutinatorAnswer {
  validated_route: {
    validity: {
      state: RouteValidity["state"]
      reason?: "as" | "length"
      VRPs: Record<"matched" | "unmatched_as" | "unmatched_length", RoutinatorVrp[]>
    }
  }
}

interface RipestatAnswer {
  status: string
  validating_roas: { origin: string; prefix: string; max_length: number }[]
}

export function readRoutinator(
  asn: number,
  prefix: string,
  { validated_route: { validity } }: RoutinatorAnswer
): RouteValidity {
  const { matched, unmatched_as, unmatched_length } = validity.VRPs
  const decisive = matched.length > 0 ? matched : [...unmatched_length, ...unmatched_as]
  return {
    asn,
    prefix,
    state: validity.state,
    reason: validity.state === "invalid" ? (validity.reason ?? null) : null,
    vrps: decisive.map((vrp) => ({
      asn: Number(vrp.asn.replace(/^AS/i, "")),
      prefix: vrp.prefix,
      maxLength: Number(vrp.max_length),
    })),
  }
}

export function readRipestat(asn: number, prefix: string, answer: RipestatAnswer): RouteValidity {
  const { status } = answer
  return {
    asn,
    prefix,
    state: status === "valid" ? "valid" : status.startsWith("invalid") ? "invalid" : "not-found",
    reason: status === "invalid_asn" ? "as" : status === "invalid_length" ? "length" : null,
    vrps: answer.validating_roas.map((roa) => ({
      asn: Number(roa.origin),
      prefix: roa.prefix,
      maxLength: roa.max_length,
    })),
  }
}

export function validateRoute(
  asn: number,
  prefix: string,
  signal?: AbortSignal
): Promise<RouteValidity> {
  return cached(
    `rpki:${asn}:${prefix}`,
    { ttlMs: 300_000 },
    (inner) =>
      hedge(
        async () =>
          readRoutinator(
            asn,
            prefix,
            await getJson<RoutinatorAnswer>(`${ROUTINATOR_ENDPOINT}/AS${asn}/${prefix}`, {
              signal: inner,
              timeoutMs: 8000,
            })
          ),
        async () =>
          readRipestat(
            asn,
            prefix,
            await ripestat<RipestatAnswer>(
              "rpki-validation",
              { resource: `AS${asn}`, prefix },
              inner
            )
          ),
        inner
      ),
    signal
  )
}

export function explainValidity(route: RouteValidity): string {
  const [vrp] = route.vrps
  if (route.state === "not-found") {
    return `No ROA covers ${route.prefix}, so a hijack of it would look the same as the real route.`
  }
  if (route.state === "valid") {
    return vrp
      ? `The ROA for ${vrp.prefix} lets AS${vrp.asn} announce blocks down to /${vrp.maxLength}.`
      : `A ROA lets AS${route.asn} announce ${route.prefix}.`
  }
  if (route.reason === "length" && vrp) {
    return `The ROA for ${vrp.prefix} stops at /${vrp.maxLength}, and ${route.prefix} is smaller than that.`
  }
  // rfc 6483: a roa for as0 says the space must not be routed at all
  if (vrp && route.vrps.every((entry) => entry.asn === 0)) {
    return `The ROA for ${vrp.prefix} names AS0, which means nobody may announce it.`
  }
  const allowed = [...new Set(route.vrps.map((entry) => `AS${entry.asn}`))]
  return allowed.length > 0
    ? `The ROA for ${vrp.prefix} names ${allowed.join(", ")}, not AS${route.asn}.`
    : `A ROA covers ${route.prefix}, but it does not allow AS${route.asn}.`
}

export function toBlock(prefix: string): Block | null {
  const [address, length] = prefix.split("/")
  const parsed = addressToBigInt(address)
  if (!parsed || !/^\d+$/.test(length ?? "")) return null
  return blockAt(parsed.value, Number(length), parsed.version)
}

// ipv4 first, then in address order, the wider block before the ones inside it
export function sortPrefixes(prefixes: readonly string[]): string[] {
  return prefixes
    .map((prefix) => ({ prefix, block: toBlock(prefix) }))
    .filter((entry): entry is { prefix: string; block: Block } => entry.block !== null)
    .sort((a, b) => compareRanges(rangeOf(a.block), rangeOf(b.block)))
    .map((entry) => entry.prefix)
}

// which of a network's own prefixes one of its own roas validates
export function signedPrefixes(prefixes: readonly string[], roas: readonly Vrp[]): Set<string> {
  const blocks = new Map<string, { block: Block; maxLength: number }[]>()
  for (const roa of roas) {
    const block = toBlock(roa.prefix)
    if (!block) continue
    const key = `${block.version}:${block.prefix}:${block.base}`
    blocks.set(key, [...(blocks.get(key) ?? []), { block, maxLength: roa.maxLength }])
  }
  return new Set(
    prefixes.filter((prefix) => {
      const route = toBlock(prefix)
      if (!route) return false
      for (let length = route.prefix; length >= 0; length--) {
        const parent = blockAt(route.base, length, route.version)
        const candidates = blocks.get(`${route.version}:${length}:${parent.base}`)
        if (candidates?.some((entry) => entry.maxLength >= route.prefix)) return true
      }
      return false
    })
  )
}

// addresses in a list of prefixes, counting overlaps once
export const distinctSize = (prefixes: readonly string[], version: 4 | 6): bigint =>
  countAddresses(
    mergeRanges(
      prefixes
        .map(toBlock)
        .filter((block): block is Block => block?.version === version)
        .map(rangeOf)
    )
  )
