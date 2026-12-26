import type { ReactNode } from "react"
import type { ToolCategory } from "@/lib/registry/types"

// the strip along the bottom of a share image: one drawing per category, 1056 by 72
const WIDTH = 1056
const HEIGHT = 72
const INK = "#16181b"
const FAINT = "#d3d5d1"
const BLUE = "#1a57c7"
const GREEN = "#137a3f"
const HEX_SIZE = 26

const range = (count: number) => Array.from({ length: count }, (_, index) => index)

// a /26 drawn as 32 bits in four octets
function bits(): ReactNode {
  return range(32).map((bit) => (
    <rect
      key={bit}
      x={bit * 32 + Math.floor(bit / 8) * 10.6}
      y={12}
      width={26}
      height={48}
      rx={3}
      fill={bit < 26 ? BLUE : FAINT}
    />
  ))
}

// round trips from many places, most of them quick
const TRIPS = [
  12, 14, 11, 18, 22, 16, 13, 28, 24, 19, 15, 33, 26, 21, 38, 30, 17, 23, 44, 35, 27, 20, 31, 52,
  40, 29, 25, 36, 60, 46, 34, 28, 39, 66, 48, 37, 30, 42, 55, 41, 33, 47, 62, 50,
]

function trips(): ReactNode {
  return TRIPS.map((height, index) => (
    <rect
      key={index}
      x={index * 24}
      y={HEIGHT - height}
      width={16}
      height={height}
      rx={2}
      fill={height > 50 ? INK : BLUE}
    />
  ))
}

const NODES = [
  [16, 40],
  [150, 16],
  [168, 58],
  [330, 34],
  [480, 14],
  [510, 58],
  [680, 36],
  [820, 14],
  [850, 58],
  [1040, 36],
]
const LINKS = [
  [0, 1],
  [0, 2],
  [1, 3],
  [2, 3],
  [3, 4],
  [3, 5],
  [4, 6],
  [5, 6],
  [6, 7],
  [6, 8],
  [7, 9],
  [8, 9],
]

function graph(): ReactNode {
  return [
    ...LINKS.map(([from, to]) => (
      <line
        key={`${from}-${to}`}
        x1={NODES[from][0]}
        y1={NODES[from][1]}
        x2={NODES[to][0]}
        y2={NODES[to][1]}
        stroke={FAINT}
        strokeWidth={3}
      />
    )),
    ...NODES.map(([x, y], index) => (
      <circle key={index} cx={x} cy={y} r={index === 3 ? 13 : 9} fill={index === 3 ? BLUE : INK} />
    )),
  ]
}

const UP = new Set([0, 1, 2, 5, 6, 9, 12, 13, 14, 20, 21, 24, 25, 26, 30, 33, 34, 40, 41, 47])

// a 48 port switch with some links up
function ports(): ReactNode {
  return range(48).map((port) => (
    <rect
      key={port}
      x={(port % 24) * 43.4 + Math.floor((port % 24) / 6) * 5}
      y={port < 24 ? 4 : 40}
      width={34}
      height={28}
      rx={3}
      fill={UP.has(port) ? GREEN : FAINT}
    />
  ))
}

const ROWS = [
  [60, 220, 410, 180],
  [60, 160, 350, 240],
  [60, 260, 300, 140],
]
const COLUMNS = [0, 110, 420, 860]

function table(): ReactNode {
  return ROWS.flatMap((row, y) =>
    row.map((width, column) => (
      <rect
        key={`${y}-${column}`}
        x={COLUMNS[column]}
        y={y * 28 + 2}
        width={Math.min(width, WIDTH - COLUMNS[column])}
        height={12}
        rx={2}
        fill={column === 0 ? INK : y === 1 && column === 1 ? BLUE : FAINT}
      />
    ))
  )
}

const DRAWINGS: Record<Exclude<ToolCategory, "developer">, () => ReactNode> = {
  investigate: graph,
  measure: trips,
  addressing: bits,
  design: ports,
  reference: table,
}

// "GET / HTTP/1.1" and the line that follows it, as a capture shows them
const REQUEST = "47 45 54 20 2f 20 48 54 54 50 2f 31 2e 31 0d 0a 48 6f 73 74 3a"

export function CategoryArt({ category }: { category?: ToolCategory }) {
  if (category === "developer")
    return (
      <div style={{ display: "flex", fontFamily: "Mono", fontSize: HEX_SIZE, color: "#1a57c7" }}>
        {REQUEST}
      </div>
    )
  return (
    <svg width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      {DRAWINGS[category ?? "addressing"]()}
    </svg>
  )
}
