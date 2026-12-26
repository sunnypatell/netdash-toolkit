import type { GpLocation, ProbeInfo } from "./types"

export interface Place {
  code: string
  name: string
  continent: GpLocation["continent"]
}

// countries that reliably have a home-network probe, so a pick rarely comes back empty
export const PLACES: Place[] = [
  { code: "US", name: "United States", continent: "NA" },
  { code: "CA", name: "Canada", continent: "NA" },
  { code: "MX", name: "Mexico", continent: "NA" },
  { code: "BR", name: "Brazil", continent: "SA" },
  { code: "AR", name: "Argentina", continent: "SA" },
  { code: "CL", name: "Chile", continent: "SA" },
  { code: "CO", name: "Colombia", continent: "SA" },
  { code: "GB", name: "United Kingdom", continent: "EU" },
  { code: "DE", name: "Germany", continent: "EU" },
  { code: "FR", name: "France", continent: "EU" },
  { code: "NL", name: "Netherlands", continent: "EU" },
  { code: "ES", name: "Spain", continent: "EU" },
  { code: "IT", name: "Italy", continent: "EU" },
  { code: "PL", name: "Poland", continent: "EU" },
  { code: "SE", name: "Sweden", continent: "EU" },
  { code: "FI", name: "Finland", continent: "EU" },
  { code: "TR", name: "Turkey", continent: "AS" },
  { code: "AE", name: "United Arab Emirates", continent: "AS" },
  { code: "IN", name: "India", continent: "AS" },
  { code: "SG", name: "Singapore", continent: "AS" },
  { code: "ID", name: "Indonesia", continent: "AS" },
  { code: "HK", name: "Hong Kong", continent: "AS" },
  { code: "JP", name: "Japan", continent: "AS" },
  { code: "KR", name: "South Korea", continent: "AS" },
  { code: "AU", name: "Australia", continent: "OC" },
  { code: "NZ", name: "New Zealand", continent: "OC" },
  { code: "ZA", name: "South Africa", continent: "AF" },
  { code: "NG", name: "Nigeria", continent: "AF" },
  { code: "KE", name: "Kenya", continent: "AF" },
  { code: "EG", name: "Egypt", continent: "AF" },
]

export const PRESETS = {
  quick: { label: "5 regions", codes: ["US", "DE", "SG", "BR", "AU"] },
  world: {
    label: "20 countries",
    codes: [
      "US",
      "CA",
      "MX",
      "BR",
      "AR",
      "GB",
      "DE",
      "FR",
      "ES",
      "PL",
      "SE",
      "TR",
      "IN",
      "SG",
      "JP",
      "KR",
      "AU",
      "NZ",
      "ZA",
      "AE",
    ],
  },
} as const

export type PresetId = keyof typeof PRESETS

const byCode = new Map(PLACES.map((place) => [place.code, place]))

export function placeName(code: string): string {
  const known = byCode.get(code)
  if (known) return known.name
  try {
    return new Intl.DisplayNames("en", { type: "region" }).of(code) ?? code
  } catch {
    return code
  }
}

export interface LocationOptions {
  // home and mobile networks rather than datacentres, for "what do visitors see"
  eyeball?: boolean
}

export function toLocations(codes: readonly string[], options: LocationOptions = {}): GpLocation[] {
  return codes.map((country) =>
    options.eyeball ? { country, tags: ["eyeball-network"], limit: 1 } : { country, limit: 1 }
  )
}

// places with no probe are dropped without an error, so the caller has to notice
export function missingPlaces(
  asked: readonly string[],
  results: readonly { probe: Pick<ProbeInfo, "country"> }[]
): string[] {
  const got = new Set(results.map((result) => result.probe.country))
  return asked.filter((code) => !got.has(code))
}

export function probeLabel(probe: ProbeInfo): string {
  const place = probe.state ? `${probe.city}, ${probe.state}` : probe.city
  return `${place}, ${placeName(probe.country)}`
}

export function probeNetwork(probe: ProbeInfo): string {
  return `${probe.network} (AS${probe.asn})`
}
