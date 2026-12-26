"use client"

import { useState, type PointerEvent, type ReactNode } from "react"
import { formatMs } from "@/lib/net/globalping/results"
import { formatMbps, median, percentile, type Load } from "@/lib/net/speed"

interface Point {
  x: number
  y: number
}

// the next round number above a value, for the top of an axis
function ceiling(value: number): number {
  if (value <= 0) return 1
  const unit = 10 ** Math.floor(Math.log10(value))
  return [1, 1.5, 2, 3, 4, 5, 7.5, 10].map((step) => step * unit).find((top) => top >= value)!
}

function Frame({
  title,
  aside,
  top,
  children,
  axis,
}: {
  title: string
  aside: string
  top: string
  children: ReactNode
  axis: ReactNode
}) {
  return (
    <figure className="min-w-0 space-y-2">
      <figcaption className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium">{title}</span>
        <span className="text-muted-foreground tabular font-mono text-xs">{aside}</span>
      </figcaption>
      <div>
        <p className="text-muted-foreground tabular font-mono text-[0.6875rem] leading-5">{top}</p>
        <div className="relative h-24 border-y">{children}</div>
      </div>
      <div className="text-muted-foreground tabular flex justify-between font-mono text-[0.6875rem] leading-4">
        {axis}
      </div>
    </figure>
  )
}

export function LineChart({
  title,
  points,
  width,
  label,
  valueText,
  pointText,
  start,
  end,
}: {
  title: string
  points: readonly Point[]
  // the x value at the right edge
  width: number
  label: string
  valueText: (y: number) => string
  pointText: (point: Point) => string
  start: string
  end: string
}) {
  const [active, setActive] = useState<number | null>(null)
  const top = ceiling(Math.max(0, ...points.map((point) => point.y)))
  const place = ({ x, y }: Point) => ({ x: (x / width) * 100, y: 100 - (y / top) * 100 })
  const placed = points.map(place)
  const line = placed.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join("")
  const peak = points.reduce<Point | null>((best, p) => (!best || p.y > best.y ? p : best), null)
  const shown = active === null ? undefined : points[active]

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    if (points.length === 0) return
    const box = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - box.left) / box.width) * width
    let nearest = 0
    points.forEach((point, i) => {
      if (Math.abs(point.x - x) < Math.abs(points[nearest].x - x)) nearest = i
    })
    setActive(nearest)
  }

  return (
    <Frame
      title={title}
      aside={shown ? pointText(shown) : peak ? `peak ${valueText(peak.y)}` : ""}
      top={valueText(top)}
      axis={
        <>
          <span>{start}</span>
          <span>{end}</span>
        </>
      }
    >
      <div
        className="absolute inset-0 touch-pan-y"
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setActive(null)}
      >
        <svg
          role="img"
          aria-label={label}
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="stroke-chart-1 size-full overflow-visible"
          fill="none"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          {placed.length > 1 && (
            <>
              <path
                d={`${line}L${placed.at(-1)!.x} 100L${placed[0].x} 100Z`}
                className="fill-chart-1"
                fillOpacity={0.1}
                stroke="none"
              />
              <path d={line} vectorEffect="non-scaling-stroke" />
            </>
          )}
          {placed.length === 1 && <Dot {...placed[0]} />}
          {active !== null && placed[active] && (
            <>
              <path
                d={`M${placed[active].x} 0V100`}
                className="stroke-muted-foreground"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
              <Dot {...placed[active]} />
            </>
          )}
        </svg>
      </div>
    </Frame>
  )
}

// a zero-length round-capped stroke stays circular in a stretched viewbox
function Dot({ x, y, className }: Point & { className?: string }) {
  return (
    <path
      d={`M${x} ${y}h0`}
      strokeWidth={8}
      vectorEffect="non-scaling-stroke"
      className={className}
    />
  )
}

export function SpeedChart({ title, load, maxMs }: { title: string; load: Load; maxMs: number }) {
  const width = Math.max(maxMs, load.ms, 1)
  return (
    <LineChart
      title={title}
      points={load.rates.map((rate) => ({ x: rate.at, y: rate.mbps }))}
      width={width}
      label={`${title} speed over ${(load.ms / 1000).toFixed(1)} seconds, ${load.rates.length} samples, 90th percentile ${formatMbps(load.mbps)}. Every sample is listed under Every sample.`}
      valueText={formatMbps}
      pointText={(point) => `${(point.x / 1000).toFixed(2)} s, ${formatMbps(point.y)}`}
      start="0 s"
      end={`${(width / 1000).toFixed(1)} s`}
    />
  )
}

export interface LatencyGroup {
  label: string
  values: readonly number[]
}

// every round trip as a dot, side by side, so a queue building up is visible at a glance
export function LatencyChart({ groups }: { groups: readonly LatencyGroup[] }) {
  const all = groups.flatMap((group) => group.values)
  const middles = groups.map((group) => median(group.values))
  // one stray reply must not flatten the rest, so it is counted beside the title instead
  const usual = Math.max(percentile(all, 0.9) ?? 1, ...middles.map((ms) => (ms ?? 0) * 1.5))
  const top = ceiling(usual)
  const above = all.filter((ms) => ms > top).length
  const share = 100 / groups.length
  return (
    <Frame
      title="Latency"
      aside={`${all.length} round trips${above > 0 ? `, ${above} above` : ""}`}
      top={formatMs(top)}
      axis={groups.map((group, i) => (
        <span key={group.label} className="flex-1 text-center">
          {group.label}
          <span className="text-foreground block">{formatMs(middles[i])}</span>
        </span>
      ))}
    >
      <svg
        role="img"
        aria-label={`Latency by phase: ${groups
          .map((g, i) => `${g.label.toLowerCase()} median ${formatMs(middles[i])}`)
          .join(", ")}. Every round trip is listed under Every sample.`}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="stroke-chart-1 absolute inset-0 size-full overflow-visible"
        fill="none"
        strokeLinecap="round"
      >
        {groups.map((group, g) => (
          <g key={group.label}>
            {group.values.map((ms, i) => (
              <path
                key={i}
                d={`M${g * share + share * (0.18 + (0.64 * (i + 0.5)) / group.values.length)} ${100 - Math.min(1, ms / top) * 100}h0`}
                strokeWidth={5}
                strokeOpacity={0.5}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {middles[g] !== null && (
              <path
                d={`M${g * share + share * 0.12} ${100 - (middles[g] / top) * 100}h${share * 0.76}`}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                className="stroke-foreground"
              />
            )}
          </g>
        ))}
      </svg>
    </Frame>
  )
}
