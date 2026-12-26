"use client"

import { useCallback, useMemo, useState } from "react"
import { BAND_FILL } from "@/components/net/latency"
import { useEscape } from "@/components/use-escape"
import { LAND_ROWS, MAP_STEP, MAP_TOP } from "@/lib/net/map-land"
import { formatMs, latencyBand } from "@/lib/net/globalping/results"
import { cn } from "@/lib/utils"

export interface MapPoint {
  id: string
  label: string
  latitude: number
  longitude: number
  // null is "no reply"; undefined has no latency to show, only a place
  ms?: number | null
  // status points for non-latency maps, such as dns propagation
  tone?: "ok" | "bad" | "muted"
  detail?: string
}

const WIDTH = 360
const HEIGHT = LAND_ROWS.length * MAP_STEP

function landPath(): string {
  let path = ""
  LAND_ROWS.forEach((row, y) => {
    let x = 0
    for (const digit of row) {
      const bits = parseInt(digit, 16)
      for (let bit = 3; bit >= 0; bit--, x++) {
        if ((bits >> bit) & 1) path += `M${(x + 0.5) * MAP_STEP} ${(y + 0.5) * MAP_STEP}h0`
      }
    }
  })
  return path
}

const TONE_FILL = { ok: "fill-success", bad: "fill-destructive", muted: "fill-muted-foreground" }

// one path of round-capped zero-length strokes: 2,500 dots as a single node
export function WorldMap({
  points,
  label,
  className,
}: {
  points: readonly MapPoint[]
  // what the map shows, for people who cannot see it; the table beside it holds the values
  label: string
  className?: string
}) {
  const land = useMemo(() => landPath(), [])
  const [active, setActive] = useState<string | null>(null)
  const clear = useCallback(() => setActive(null), [])
  useEscape(active !== null, clear)
  const current = points.find((point) => point.id === active)
  const place = (point: MapPoint) => ({
    x: point.longitude + WIDTH / 2,
    y: Math.min(HEIGHT - 4, Math.max(4, MAP_TOP + MAP_STEP / 2 - point.latitude)),
  })

  return (
    <div className={cn("relative", className)} onPointerLeave={clear}>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={label}
        className="block w-full"
      >
        <path
          d={land}
          className="stroke-map-dot"
          strokeWidth={1.5}
          strokeLinecap="round"
          fill="none"
        />
        {points.map((point) => {
          const { x, y } = place(point)
          const failed = point.ms === null
          return (
            <g key={point.id} onPointerEnter={() => setActive(point.id)}>
              {failed ? (
                <path
                  d={`M${x - 2} ${y - 2}l4 4m0 -4l-4 4`}
                  className="stroke-destructive"
                  strokeWidth={1.4}
                  strokeLinecap="round"
                />
              ) : (
                <circle
                  cx={x}
                  cy={y}
                  r={point.id === active ? 3.6 : 2.8}
                  className={cn(
                    "stroke-background",
                    point.tone
                      ? TONE_FILL[point.tone]
                      : typeof point.ms === "number"
                        ? BAND_FILL[latencyBand(point.ms)]
                        : "fill-foreground"
                  )}
                  strokeWidth={0.8}
                />
              )}
              {/* bigger than the mark, so a finger can land on it */}
              <circle cx={x} cy={y} r={7} fill="transparent" />
            </g>
          )
        })}
      </svg>
      {current && (
        <div
          className="bg-popover text-popover-foreground pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border px-2 py-1 text-xs whitespace-nowrap shadow-md"
          style={{
            left: `${Math.min(88, Math.max(12, (place(current).x / WIDTH) * 100))}%`,
            top: `calc(${(place(current).y / HEIGHT) * 100}% - 0.5rem)`,
          }}
        >
          <span className="font-medium">{current.label}</span>{" "}
          <span className="tabular font-mono">
            {current.detail ?? (current.ms === null ? "no reply" : formatMs(current.ms))}
          </span>
        </div>
      )}
    </div>
  )
}
