import type { ExportFormat } from "@/components/ui/export-menu"
import { expiryCalendar, neverExpires, type Expiry } from "@/lib/x509/calendar"
import type { TlsObservation } from "@/lib/x509/live"

// a calendar needs at least one entry, so there is nothing to offer once everything has expired
export function calendarFormat(entries: readonly Expiry[], checkedAt: number): ExportFormat[] {
  if (!entries.some(({ validTo }) => validTo > checkedAt && !neverExpires(validTo))) return []
  return [
    {
      label: "Calendar reminders",
      extension: "ics",
      mime: "text/calendar",
      build: () => expiryCalendar(entries, Date.now()),
    },
  ]
}

export const isoDates = <T extends { validFrom: number; validTo: number }>(item: T) => ({
  ...item,
  validFrom: new Date(item.validFrom).toISOString(),
  validTo: new Date(item.validTo).toISOString(),
})

export const readable = ({ certificate, ...seen }: TlsObservation) => ({
  ...seen,
  certificate: certificate && isoDates(certificate),
})
