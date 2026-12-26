import { cached } from "@/lib/net/cache"
import { hedge } from "@/lib/net/providers/shared"
import { NetError, getJson } from "@/lib/net/request"

const GEOJS_ENDPOINT = "https://get.geojs.io/v1/ip/geo"
const COUNTRY_IS_ENDPOINT = "https://api.country.is"

export interface GeoPlace {
  // how far the answer can be trusted; "none" is usual for anycast addresses
  precision: "city" | "country" | "none"
  city: string | null
  region: string | null
  country: string | null
  countryCode: string | null
  timezone: string | null
  // only set when it is a place rather than the middle of a country
  latitude: number | null
  longitude: number | null
  accuracyKm: number | null
  source: GeoSource
}

export type GeoSource = "GeoJS" | "country.is"

// maxmind's marker for "somewhere in this country", drawn at its centre
const CENTROID_KM = 1000

const regionNames = new Intl.DisplayNames(["en"], { type: "region" })

export function countryName(code: string): string {
  try {
    return regionNames.of(code.toUpperCase()) ?? code
  } catch {
    return code
  }
}

const number = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "" || value === "nil") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

interface RawPlace {
  city?: string | null
  region?: string | null
  countryCode?: string | null
  timezone?: string | null
  latitude?: unknown
  longitude?: unknown
  accuracy?: number | null
}

export function toPlace(raw: RawPlace, source: GeoSource): GeoPlace {
  const latitude = number(raw.latitude)
  const longitude = number(raw.longitude)
  const accuracy = raw.accuracy ?? null
  const pinned =
    latitude !== null &&
    longitude !== null &&
    (accuracy === null ? Boolean(raw.city) : accuracy < CENTROID_KM)
  const countryCode = raw.countryCode || null
  return {
    precision: pinned ? "city" : countryCode ? "country" : "none",
    city: raw.city || null,
    region: raw.region || null,
    country: countryCode ? countryName(countryCode) : null,
    countryCode,
    timezone: raw.timezone || null,
    latitude: pinned ? latitude : null,
    longitude: pinned ? longitude : null,
    accuracyKm: pinned ? accuracy : null,
    source,
  }
}

interface GeoJs {
  city?: string
  region?: string
  country_code?: string
  timezone?: string
  latitude?: string
  longitude?: string
  accuracy?: number
}

interface CountryIs {
  country: string
  city: string | null
  subdivision: string | null
  location: {
    latitude: number
    longitude: number
    accuracy_radius: number
    time_zone: string
  } | null
}

async function fromGeoJs(ip: string, signal?: AbortSignal): Promise<GeoPlace> {
  const data = await getJson<GeoJs>(`${GEOJS_ENDPOINT}/${ip}.json`, {
    signal,
    timeoutMs: 8000,
  })
  return toPlace(
    {
      city: data.city,
      region: data.region,
      countryCode: data.country_code,
      timezone: data.timezone,
      latitude: data.latitude,
      longitude: data.longitude,
      accuracy: data.accuracy,
    },
    "GeoJS"
  )
}

async function fromCountryIs(ip: string, signal?: AbortSignal): Promise<GeoPlace> {
  try {
    const data = await getJson<CountryIs>(
      `${COUNTRY_IS_ENDPOINT}/${ip}?fields=city,subdivision,location`,
      { signal, timeoutMs: 8000 }
    )
    return toPlace(
      {
        city: data.city,
        region: data.subdivision,
        countryCode: data.country,
        timezone: data.location?.time_zone,
        latitude: data.location?.latitude,
        longitude: data.location?.longitude,
        accuracy: data.location?.accuracy_radius,
      },
      "country.is"
    )
  } catch (error) {
    // a 404 is an address the database holds no place for, not a failure
    if (error instanceof NetError && error.kind === "not-found") return toPlace({}, "country.is")
    throw error
  }
}

// both services read maxmind geolite, so the second is a spare and not a second opinion
export function locate(ip: string, signal?: AbortSignal): Promise<GeoPlace> {
  return cached(
    `geo:${ip}`,
    { ttlMs: 3_600_000 },
    (inner) =>
      hedge(
        () => fromGeoJs(ip, inner),
        () => fromCountryIs(ip, inner),
        inner
      ),
    signal
  )
}
