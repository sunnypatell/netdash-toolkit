import {
  LATENCY_BANDS,
  formatMs,
  latencyBand,
  type LatencyBand,
} from "@/lib/net/globalping/results"
import { cn } from "@/lib/utils"

const BAND_BG: Record<LatencyBand, string> = {
  1: "bg-ramp-1",
  2: "bg-ramp-2",
  3: "bg-ramp-3",
  4: "bg-ramp-4",
}

export const BAND_FILL: Record<LatencyBand, string> = {
  1: "fill-ramp-1",
  2: "fill-ramp-2",
  3: "fill-ramp-3",
  4: "fill-ramp-4",
}

// the number in text ink with a bar beside it; the bar carries the colour so the figure stays legible
export function Latency({
  ms,
  max,
  className,
}: {
  ms: number | null | undefined
  // the slowest value in the same table, so bars compare
  max?: number
  className?: string
}) {
  if (ms === null || ms === undefined) {
    return <span className={cn("text-destructive text-sm", className)}>No reply</span>
  }
  const share = max && max > 0 ? Math.max(4, (ms / max) * 100) : null
  return (
    <span className={cn("inline-flex w-full items-center justify-end gap-2", className)}>
      {share !== null && (
        <span className="hidden h-1.5 w-20 sm:block" aria-hidden="true">
          <span
            className={cn("block h-full rounded-r-[4px]", BAND_BG[latencyBand(ms)])}
            style={{ width: `${share}%` }}
          />
        </span>
      )}
      <span className="tabular min-w-16 text-right font-mono text-sm">{formatMs(ms)}</span>
    </span>
  )
}

export function LatencyLegend({ className }: { className?: string }) {
  return (
    <ul
      className={cn("text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs", className)}
      aria-label="Latency colours"
    >
      {LATENCY_BANDS.map(({ band, label }) => (
        <li key={band} className="flex items-center gap-1.5">
          <span className={cn("size-2 rounded-full", BAND_BG[band])} aria-hidden="true" />
          {label}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span className="text-destructive leading-none font-bold" aria-hidden="true">
          ×
        </span>
        no reply
      </li>
    </ul>
  )
}
