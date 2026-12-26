"use client"

import { useId } from "react"
import {
  carriersFor,
  separate,
  widthsIn,
  type Carrier,
  type ChannelWidth,
  type Region,
  type WirelessBand,
} from "@/lib/wireless"
import { cn } from "@/lib/utils"

const WIDE = 1160
const GUTTER = 62
const ROW = 28
const GAP = 6
const AXIS = 24

const SPAN: Record<WirelessBand, { from: number; to: number; tick: number }> = {
  "2.4": { from: 2398, to: 2498, tick: 10 },
  "5": { from: 5150, to: 5895, tick: 100 },
  "6": { from: 5925, to: 7125, tick: 100 },
}

interface ChannelChartProps {
  band: WirelessBand
  width: ChannelWidth
  region: Region
  picked: Carrier | null
  label: string
}

export function ChannelChart({ band, width, region, picked, label }: ChannelChartProps) {
  const hatch = useId()
  const { from, to, tick } = SPAN[band]
  const x = (mhz: number) => GUTTER + ((mhz - from) / (to - from)) * (WIDE - GUTTER - 4)
  const widths = band === "2.4" ? [] : widthsIn(band)
  const body = band === "2.4" ? 150 : widths.length * (ROW + GAP)
  const ticks = Array.from(
    { length: Math.floor((to - Math.ceil(from / tick) * tick) / tick) + 1 },
    (_, i) => Math.ceil(from / tick) * tick + i * tick
  )

  return (
    <div className="space-y-3">
      <div
        role="region"
        aria-label={`${band} GHz channel chart`}
        tabIndex={0}
        className="scrollbar-slim focus-visible:ring-ring overflow-x-auto rounded-md outline-none focus-visible:ring-2"
      >
        <svg
          viewBox={`0 0 ${WIDE} ${AXIS + body + 2}`}
          role="img"
          aria-label={label}
          className="block w-full"
          style={{ minWidth: "54rem" }}
        >
          <defs>
            <pattern
              id={hatch}
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line y2="6" className="stroke-warning" strokeWidth="1.5" opacity="0.45" />
            </pattern>
          </defs>

          {ticks.map((mhz) => (
            <g key={mhz}>
              <line
                x1={x(mhz)}
                x2={x(mhz)}
                y1={AXIS - 6}
                y2={AXIS + body}
                className="stroke-border"
                strokeWidth="1"
              />
              <text
                x={x(mhz)}
                y={AXIS - 11}
                textAnchor={x(mhz) > WIDE - 24 ? "end" : "middle"}
                className="fill-muted-foreground tabular font-mono"
                fontSize="11"
              >
                {mhz}
              </text>
            </g>
          ))}
          <text x="0" y={AXIS - 11} className="fill-muted-foreground" fontSize="11">
            MHz
          </text>

          {band === "2.4" ? (
            <Domes
              carriers={carriersFor(band, width, region)}
              x={x}
              base={AXIS + body}
              picked={picked}
            />
          ) : (
            widths.map((lane, row) => {
              const y = AXIS + row * (ROW + GAP)
              const active = lane === width
              return (
                <g key={lane}>
                  <text
                    x="0"
                    y={y + ROW / 2 + 4}
                    className={active ? "fill-foreground" : "fill-muted-foreground"}
                    fontSize="12"
                    fontWeight={active ? 600 : 400}
                  >
                    {lane} MHz
                  </text>
                  {carriersFor(band, lane, region).map((item) => (
                    <Block
                      key={item.channel}
                      item={item}
                      // the two 320 MHz sets overlap, so the second sits half a row lower
                      y={lane === 320 && item.channel % 64 === 63 ? y + ROW / 2 : y}
                      height={lane === 320 ? ROW / 2 - 1 : ROW}
                      x={x}
                      active={active}
                      picked={active && picked?.channel === item.channel}
                      hatch={hatch}
                      // 59 numbers do not fit, so the scanning channels stand for the rest
                      named={!(band === "6" && lane === 20) || item.psc !== null}
                    />
                  ))}
                </g>
              )
            })
          )}
        </svg>
      </div>
      <Legend band={band} region={region} width={width} picked={picked !== null} />
    </div>
  )
}

function Block({
  item,
  y,
  height,
  x,
  active,
  picked,
  hatch,
  named,
}: {
  item: Carrier
  y: number
  height: number
  x: (mhz: number) => number
  active: boolean
  picked: boolean
  hatch: string
  named: boolean
}) {
  const left = x(item.low) + 1
  const size = x(item.high) - x(item.low) - 2
  const box = { x: left, y, width: size, height, rx: 2.5 }
  return (
    <g>
      <rect
        {...box}
        strokeWidth={active ? 1.5 : 1}
        strokeDasharray={item.allowed ? undefined : "3 3"}
        className={cn(
          picked
            ? "fill-foreground stroke-foreground"
            : !item.allowed
              ? "stroke-input fill-none"
              : item.dfs
                ? "fill-warning-surface stroke-warning"
                : "fill-info-surface stroke-info"
        )}
        opacity={active || picked ? 1 : 0.55}
      />
      {item.dfs && !picked && <rect {...box} fill={`url(#${hatch})`} opacity={active ? 1 : 0.5} />}
      {named && (
        <text
          x={left + size / 2}
          y={y + height / 2 + 3.5}
          textAnchor="middle"
          fontSize="10.5"
          fontWeight={active ? 600 : 400}
          className={cn(
            "font-mono",
            picked ? "fill-background" : item.allowed ? "fill-foreground" : "fill-muted-foreground"
          )}
        >
          {item.channel}
        </text>
      )}
    </g>
  )
}

// 2.4 GHz channels sit 5 MHz apart, so they are drawn as the overlapping humps they are
function Domes({
  carriers,
  x,
  base,
  picked,
}: {
  carriers: readonly Carrier[]
  x: (mhz: number) => number
  base: number
  picked: Carrier | null
}) {
  const clear = new Set(separate(carriers).map((item) => item.channel))
  const strong = (item: Carrier) =>
    picked ? item.channel === picked.channel : clear.has(item.channel)
  // the filled ones go last, on top
  const ordered = [...carriers].sort((a, b) => Number(strong(a)) - Number(strong(b)))
  return (
    <>
      <line x1={GUTTER} x2={WIDE} y1={base} y2={base} className="stroke-input" strokeWidth="1" />
      {ordered.map((item) => {
        const [left, right] = [x(item.low), x(item.high)]
        const top = base - 112
        const bend = (right - left) * 0.16
        return (
          <g key={item.channel}>
            <path
              d={`M${left} ${base} C${left + bend} ${top - 14} ${right - bend} ${top - 14} ${right} ${base}`}
              strokeWidth={strong(item) ? 2 : 1}
              strokeDasharray={item.allowed ? undefined : "3 3"}
              className={cn(
                strong(item)
                  ? "fill-info-surface stroke-info"
                  : item.allowed
                    ? "stroke-muted-foreground fill-none"
                    : "stroke-input fill-none"
              )}
              fillOpacity="0.75"
            />
          </g>
        )
      })}
      {ordered.map((item) => (
        <text
          key={item.channel}
          x={x(item.centre)}
          y={base - 104}
          textAnchor="middle"
          fontSize={strong(item) ? 14 : 11}
          fontWeight={strong(item) ? 600 : 400}
          className={cn("font-mono", strong(item) ? "fill-foreground" : "fill-muted-foreground")}
        >
          {item.channel}
        </text>
      ))}
    </>
  )
}

function Legend({
  band,
  region,
  width,
  picked,
}: {
  band: WirelessBand
  region: Region
  width: ChannelWidth
  picked: boolean
}) {
  const all =
    band === "2.4"
      ? carriersFor(band, width, region)
      : widthsIn(band).flatMap((lane) => carriersFor(band, lane, region))
  const keys: Array<[string, string]> = [
    ...(band === "2.4"
      ? ([
          ["bg-info-surface border-info", picked ? "Your channel" : "Clear of each other"],
          ["border-muted-foreground", "Overlaps its neighbours"],
        ] as Array<[string, string]>)
      : ([["bg-info-surface border-info", "No radar checks"]] as Array<[string, string]>)),
    ...(all.some((item) => item.dfs)
      ? ([["bg-warning-surface border-warning", "Radar checks (DFS)"]] as Array<[string, string]>)
      : []),
    ...(all.some((item) => !item.allowed)
      ? ([["border-input border-dashed", "Not allowed here"]] as Array<[string, string]>)
      : []),
    ...(picked && band !== "2.4"
      ? ([["bg-foreground border-foreground", "Your channel"]] as Array<[string, string]>)
      : []),
  ]
  return (
    <ul className="text-muted-foreground flex flex-wrap gap-x-5 gap-y-1 text-xs">
      {keys.map(([look, text]) => (
        <li key={text} className="flex items-center gap-1.5">
          <svg
            viewBox="0 0 20 12"
            aria-hidden="true"
            className={cn("h-3 w-5 rounded-sm border", look)}
          >
            {look.includes("warning") && (
              <path
                d="M-2 10 10-2M4 14 18 0M13 15 24 4"
                className="stroke-warning"
                strokeWidth={1.5}
              />
            )}
          </svg>
          {text}
        </li>
      ))}
      {band === "6" && <li>In the 20 MHz row, only preferred scanning channels are numbered.</li>}
    </ul>
  )
}
