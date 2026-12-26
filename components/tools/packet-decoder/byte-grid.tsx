"use client"

import { memo, useSyncExternalStore, type KeyboardEvent, type RefObject } from "react"
import { asciiChar, hex } from "@/lib/packet/format"
import { cn } from "@/lib/utils"

export interface Range {
  start: number
  end: number
}

// 2,048 bytes on screen at once; only offloaded segments and jumbo frames ever need a second page
export const BYTES_PER_PAGE = 2048

const WIDE = "(min-width: 40rem)"
const subscribe = (changed: () => void) => {
  const query = window.matchMedia(WIDE)
  query.addEventListener("change", changed)
  return () => query.removeEventListener("change", changed)
}

const useColumns = () =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => true
  )
    ? 16
    : 8

interface ByteGridProps {
  bytes: Uint8Array
  page: number
  // where the arrow keys are
  cursor: number
  selected: Range | null
  layer: Range | null
  bad: ReadonlySet<number>
  onMove: (byte: number) => void
  onPick: (byte: number) => void
  gridRef: RefObject<HTMLDivElement | null>
}

export function ByteGrid({
  bytes,
  page,
  cursor,
  selected,
  layer,
  bad,
  onMove,
  onPick,
  gridRef,
}: ByteGridProps) {
  const columns = useColumns()
  const first = page * BYTES_PER_PAGE
  const end = Math.min(bytes.length, first + BYTES_PER_PAGE)
  const tabStop = cursor >= first && cursor < end ? cursor : first

  const handleKey = (event: KeyboardEvent) => {
    const at = Number((event.target as HTMLElement).dataset.at)
    if (Number.isNaN(at)) return
    const row = at - (at % columns)
    const moves: Record<string, number> = {
      ArrowRight: at + 1,
      ArrowLeft: at - 1,
      ArrowDown: at + columns,
      ArrowUp: at - columns,
      Home: event.ctrlKey ? 0 : row,
      End: event.ctrlKey ? bytes.length - 1 : Math.min(row + columns, bytes.length) - 1,
      PageDown: Math.min(at + columns * 8, bytes.length - 1),
      PageUp: Math.max(at - columns * 8, 0),
    }
    const next = moves[event.key]
    if (next === undefined) return
    event.preventDefault()
    if (next >= 0 && next < bytes.length) onMove(next)
  }

  const rows = []
  for (let at = first; at < end; at += columns) {
    const stop = Math.min(at + columns, end)
    const within = (range: Range | null, edge: "start" | "end") =>
      range ? Math.min(Math.max(range[edge], at), stop) : at
    rows.push(
      <ByteRow
        key={at}
        at={at}
        end={stop}
        columns={columns}
        bytes={bytes}
        bad={bad}
        from={within(selected, "start")}
        to={within(selected, "end")}
        layerFrom={within(layer, "start")}
        layerTo={within(layer, "end")}
        tabStop={tabStop >= at && tabStop < stop ? tabStop : -1}
        onPick={onPick}
      />
    )
  }

  return (
    <div
      ref={gridRef}
      role="grid"
      aria-label="Packet bytes"
      aria-rowcount={Math.ceil(bytes.length / columns)}
      aria-colcount={columns + 1}
      onKeyDown={handleKey}
      className="w-max"
    >
      {rows}
    </div>
  )
}

interface ByteRowProps {
  at: number
  end: number
  columns: number
  bytes: Uint8Array
  bad: ReadonlySet<number>
  from: number
  to: number
  layerFrom: number
  layerTo: number
  tabStop: number
  onPick: (byte: number) => void
}

// every prop is a plain value, so moving the selection redraws only the rows it touches
const ByteRow = memo(function ByteRow({
  at,
  end,
  columns,
  bytes,
  bad,
  from,
  to,
  layerFrom,
  layerTo,
  tabStop,
  onPick,
}: ByteRowProps) {
  const cells = Array.from({ length: end - at }, (_, i) => at + i)
  const isSelected = (byte: number) => byte >= from && byte < to
  const tone = (byte: number) =>
    isSelected(byte)
      ? "bg-primary text-primary-foreground"
      : cn(
          byte >= layerFrom && byte < layerTo && "bg-muted",
          bytes[byte] === 0 && "text-muted-foreground",
          bad.has(byte) && "text-destructive"
        )
  return (
    <div
      role="row"
      aria-rowindex={at / columns + 1}
      className="flex items-center font-mono text-xs"
    >
      <span role="rowheader" className="text-muted-foreground w-11 shrink-0">
        {hex(at).slice(2)}
      </span>
      {cells.map((byte) => (
        <button
          key={byte}
          type="button"
          role="gridcell"
          data-at={byte}
          tabIndex={byte === tabStop ? 0 : -1}
          aria-selected={isSelected(byte)}
          onClick={() => onPick(byte)}
          className={cn(
            "focus-visible:ring-ring ring-offset-background relative size-6 shrink-0 outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-offset-2",
            byte % 8 === 0 && byte > at && "ml-2",
            tone(byte),
            bad.has(byte) && "underline underline-offset-2"
          )}
        >
          {bytes[byte].toString(16).padStart(2, "0")}
        </button>
      ))}
      <span
        aria-hidden="true"
        className="flex pl-3"
        style={{
          marginLeft: `${(columns - cells.length) * 1.5 + (columns > 8 && cells.length < 9 ? 0.5 : 0)}rem`,
        }}
      >
        {cells.map((byte) => (
          <span key={byte} className={cn("w-[1ch] whitespace-pre", tone(byte))}>
            {asciiChar(bytes[byte])}
          </span>
        ))}
      </span>
    </div>
  )
})
