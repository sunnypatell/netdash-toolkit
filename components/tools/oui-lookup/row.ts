import { describe, formatPrefix, type Reading } from "@/lib/oui/describe"
import type { ListingEntry } from "@/lib/oui/listing"
import { countryName, type Registration } from "@/lib/oui/lookup"

export interface Row {
  entry: ListingEntry
  // lower case with colons, whole or only the digits given
  address: string
  registration: Registration | undefined
  // undefined while the registry file is on its way, or when it did not arrive
  reading: Reading | undefined
  pending: boolean
  country: string
  prefix: string
}

export function toRow(
  entry: ListingEntry,
  registration: Registration | undefined,
  busy: boolean
): Row {
  const assigned = registration?.status === "assigned" ? registration : null
  return {
    entry,
    address: formatPrefix(entry.hex),
    registration,
    reading: registration && describe(entry.hex, registration),
    pending: registration === undefined && busy,
    country: assigned ? countryName(assigned.country) : "",
    prefix: assigned ? `${formatPrefix(assigned.prefix)}/${assigned.bits}` : "",
  }
}

export const vendorText = (row: Row) =>
  row.reading?.vendor ?? (row.pending ? "Checking" : "Not checked")
