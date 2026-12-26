import { dateState, formatDay, lifetimeDays, plural, validityText } from "@/lib/x509/dates"
import { cn } from "@/lib/utils"

const FILL = {
  current: "bg-success",
  soon: "bg-warning",
  expired: "bg-destructive",
  early: "bg-destructive",
}

// how much of its life a certificate has used, with both dates in view
export function ValidityBar({
  validFrom,
  validTo,
  now,
  className,
}: {
  validFrom: number
  validTo: number
  now: number
  className?: string
}) {
  const validity = { validFrom, validTo }
  const used = Math.min(1, Math.max(0, (now - validFrom) / (validTo - validFrom || 1)))
  const state = dateState(validity, now)
  return (
    <div
      className={cn("max-w-2xl space-y-1.5", className)}
      role="img"
      aria-label={`${validityText(validity, now)}. Issued ${formatDay(validFrom)}, ends ${formatDay(validTo)}.`}
    >
      <div className="bg-muted relative h-2 rounded-full">
        <div
          className={cn("absolute inset-y-0 left-0 rounded-full", FILL[state])}
          style={{ width: `${Math.max(1, used * 100)}%` }}
        />
        {used > 0 && used < 1 && (
          <div
            className="bg-foreground absolute -inset-y-1 w-0.5"
            style={{ left: `calc(${used * 100}% - 1px)` }}
          />
        )}
      </div>
      <div className="text-muted-foreground tabular flex justify-between gap-4 text-xs">
        <span>{formatDay(validFrom)}</span>
        <span className="text-center">
          {used === 0 ? "" : `${Math.round(used * 100)}% of `}
          {plural(lifetimeDays(validity), "day")}
        </span>
        <span>{formatDay(validTo)}</span>
      </div>
    </div>
  )
}
