import { useId } from "react"
import { CalendarPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { ExportFormat } from "@/components/ui/export-menu"
import { dateStamp, downloadTextFile } from "@/lib/download"
import { renewDay } from "@/lib/x509/calendar"
import { daysBetween, formatDay } from "@/lib/x509/dates"

// on the last day itself it is too late for a calendar to help
export function Reminder({
  format,
  name,
  validTo,
  now,
}: {
  format: ExportFormat | undefined
  name: string
  validTo: number
  now: number
}) {
  const note = useId()
  if (!format || daysBetween(now, validTo) < 1) return null
  const renew = renewDay(validTo, now)
  return (
    <div className="max-w-xs space-y-1.5">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-describedby={note}
        onClick={() =>
          downloadTextFile(
            format.build(),
            `${name}-${dateStamp()}.${format.extension}`,
            format.mime
          )
        }
      >
        <CalendarPlus aria-hidden="true" />
        {renew === null ? "Download a calendar reminder" : "Download calendar reminders"}
      </Button>
      <p id={note} className="text-muted-foreground tabular text-xs text-pretty">
        {renew === null
          ? `Open the file to add the last day, ${formatDay(validTo)}. It ends within 14 days, so the file holds only that date.`
          : `Open the file to add two dates: ${formatDay(renew)}, 14 days before the end, and the last day, ${formatDay(validTo)}.`}
      </p>
    </div>
  )
}
