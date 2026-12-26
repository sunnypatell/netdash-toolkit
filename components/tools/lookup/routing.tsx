"use client"

import type { Route, RouteOrigin } from "@/lib/net/providers/ripestat"
import { explainValidity, validateRoute, type RouteValidity } from "@/lib/net/providers/rpki"
import type { NetworkRecord } from "@/lib/net/rdap/network"
import { State, useSource, type Source } from "./parts"

const RPKI_TONE = { valid: "good", invalid: "bad", "not-found": "neutral" } as const
const RPKI_WORDS = { valid: "Valid", invalid: "Invalid", "not-found": "No ROA" } as const

// more origins than this is worth a warning, not a hundred lookups
export const MAX_ORIGINS = 5

export const originsOf = (route: Route | null) => (route?.prefix ? route.origins : [])

// one answer per origin, in the order the route lists them
export function useValidity(route: Route | null): Source<RouteValidity[]> {
  const origins = originsOf(route).slice(0, MAX_ORIGINS)
  return useSource(
    origins.length > 0 ? `${route?.prefix} ${origins.map((origin) => origin.asn).join()}` : null,
    (signal) =>
      Promise.all(origins.map(({ asn }) => validateRoute(asn, route?.prefix ?? "", signal)))
  )
}

export function RpkiState({
  validity,
  brief = false,
}: {
  validity: RouteValidity
  brief?: boolean
}) {
  return (
    <span className="block">
      <State tone={RPKI_TONE[validity.state]}>{RPKI_WORDS[validity.state]}</State>
      {!brief && (
        <span className="text-muted-foreground block font-sans text-xs font-normal text-pretty">
          {explainValidity(validity)}
        </span>
      )}
    </span>
  )
}

export const rpkiSummary = (states: readonly RouteValidity[]) =>
  states.map((s) => `AS${s.asn} ${RPKI_WORDS[s.state]}. ${explainValidity(s)}`).join(" ")

export const originText = (origins: readonly RouteOrigin[]) =>
  origins.map((origin) => `AS${origin.asn} ${origin.holder?.name ?? ""}`.trim()).join(", ")

// the export carries what was read, not the registry's whole answer
export function withoutRaw(record: NetworkRecord | null) {
  if (!record) return null
  const { raw: _raw, ...rest } = record
  return rest
}
