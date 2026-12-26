"use client"

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { OctagonAlert } from "lucide-react"
import { Section } from "@/components/net/section"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Pager } from "@/components/ui/pager"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { Capture } from "@/lib/packet/capture"
import { plural } from "@/lib/packet/format"
import type { FirstLayer } from "@/lib/packet/types"
import { summariser } from "./summary"

const PAGE = 100
const JUMP = 10
// long enough to get somewhere, short enough that typing never stutters
const SLICE_MS = 12
const REPORT_MS = 150

interface Matches {
  found: number[]
  scanned: number
  // packets among them that no check could run on
  unread: number
  // the packets these positions belong to
  of: ReturnType<typeof summariser>
}

interface PacketListProps {
  capture: Capture
  first: FirstLayer | "auto"
  selected: number
  onSelect: (index: number) => void
}

export function PacketList({ capture, first, selected, onSelect }: PacketListProps) {
  const { packets } = capture
  const [filter, setFilter] = useState("")
  const [onlyBroken, setOnlyBroken] = useState(false)
  const [scan, setScan] = useState<Matches | null>(null)
  const [page, setPage] = useState(() => Math.floor(selected / PAGE))
  const body = useRef<HTMLTableSectionElement>(null)
  const moveFocus = useRef(false)

  const summary = useMemo(() => summariser(capture, first), [capture, first])

  const needle = filter.trim().toLowerCase()
  const isFiltered = needle !== "" || onlyBroken
  // a paste edited under an active filter leaves positions that may no longer exist
  const matches = isFiltered && scan?.of === summary ? scan : null
  const isSearching = isFiltered && (matches === null || matches.scanned < packets.length)

  useEffect(() => {
    if (!isFiltered) return
    const found: number[] = []
    let at = 0
    let unread = 0
    let reported = performance.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const work = () => {
      const start = performance.now()
      while (at < packets.length && performance.now() - start < SLICE_MS) {
        const { source, destination, protocol, info, broken, decoded } = summary(at)
        if (!decoded) unread++
        const text = `${source}\n${destination}\n${protocol}\n${info}`.toLowerCase()
        if ((!onlyBroken || broken) && text.includes(needle)) found.push(at)
        at++
      }
      const done = at >= packets.length
      if (done || performance.now() - reported > REPORT_MS) {
        reported = performance.now()
        setScan({ found: [...found], scanned: at, unread, of: summary })
      }
      if (!done) timer = setTimeout(work)
    }
    work()
    return () => clearTimeout(timer)
  }, [isFiltered, needle, onlyBroken, packets, summary])

  const total = matches ? matches.found.length : packets.length
  const indexAt = (position: number) => (matches ? matches.found[position] : position)
  const pages = Math.max(1, Math.ceil(total / PAGE))
  const shownPage = Math.min(page, pages - 1)
  const from = shownPage * PAGE
  const shown = Array.from({ length: Math.min(PAGE, total - from) }, (_, i) => indexAt(from + i))
  const tabStop = shown.includes(selected) ? selected : shown[0]
  const origin = packets[0].time
  const hasTimes = origin !== null

  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    body.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`)?.focus()
  }, [selected, shownPage])

  const handleKey = (event: KeyboardEvent, index: number) => {
    const position = from + shown.indexOf(index)
    const moves: Record<string, number> = {
      ArrowDown: position + 1,
      ArrowUp: position - 1,
      PageDown: Math.min(position + JUMP, total - 1),
      PageUp: Math.max(position - JUMP, 0),
      Home: 0,
      End: total - 1,
      Enter: position,
      " ": position,
    }
    const next = moves[event.key]
    if (next === undefined) return
    event.preventDefault()
    if (next < 0 || next >= total) return
    // staying put changes nothing, and the flag would steal focus at the next change
    moveFocus.current = next !== position
    setPage(Math.floor(next / PAGE))
    onSelect(indexAt(next))
  }

  return (
    <Section
      title="Packets"
      aside={
        // busy keeps the running count quiet until it is final
        <span role="status" aria-busy={isSearching}>
          {matches
            ? `${total.toLocaleString("en-US")} of ${packets.length.toLocaleString("en-US")}${isSearching ? `, ${matches.scanned.toLocaleString("en-US")} searched` : ""}`
            : packets.length.toLocaleString("en-US")}
        </span>
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Filter" className="w-full sm:w-80">
          {(control) => (
            <Input
              {...control}
              type="search"
              value={filter}
              placeholder="10.0.0.5, dns or client hello"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setFilter(event.target.value)
                setPage(0)
              }}
            />
          )}
        </Field>
        <Button
          type="button"
          variant={onlyBroken ? "default" : "outline"}
          aria-pressed={onlyBroken}
          onClick={() => {
            setOnlyBroken(!onlyBroken)
            setPage(0)
          }}
        >
          <OctagonAlert aria-hidden="true" />
          Only broken
        </Button>
      </div>

      {total === 0 ? (
        <p className="text-muted-foreground py-6 text-sm">
          {isSearching
            ? "Searching…"
            : onlyBroken && !needle
              ? noneBroken(matches?.unread ?? 0, packets.length)
              : "No packet matches."}
        </p>
      ) : (
        <div className="scrollbar-slim max-h-80 overflow-auto rounded-lg border [&_[data-slot=table-container]]:overflow-visible">
          <Table
            role="grid"
            aria-label="Packets"
            aria-rowcount={total + 1}
            className="text-xs [&_td]:py-1.5"
          >
            <TableHeader className="bg-background sticky top-0 z-10">
              <TableRow aria-rowindex={1}>
                <TableHead className="text-right">No.</TableHead>
                {hasTimes && <TableHead className="text-right max-md:hidden">Time, s</TableHead>}
                <TableHead className="max-md:hidden">Source</TableHead>
                <TableHead className="max-md:hidden">Destination</TableHead>
                <TableHead>Protocol</TableHead>
                <TableHead className="text-right max-md:hidden">Bytes</TableHead>
                <TableHead>Info</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody ref={body}>
              {shown.map((index, i) => {
                const { source, destination, protocol, info, broken } = summary(index)
                const { time, original } = packets[index]
                const isSelected = index === selected
                return (
                  <TableRow
                    key={index}
                    data-index={index}
                    aria-rowindex={from + i + 2}
                    aria-selected={isSelected}
                    tabIndex={index === tabStop ? 0 : -1}
                    onClick={() => onSelect(index)}
                    onKeyDown={(event) => handleKey(event, index)}
                    className={`focus-visible:ring-ring cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset ${isSelected ? "bg-primary text-primary-foreground hover:bg-primary" : ""}`}
                  >
                    <TableCell className="tabular text-right font-mono">{index + 1}</TableCell>
                    {hasTimes && (
                      <TableCell className="tabular text-right font-mono max-md:hidden">
                        {time === null ? "" : (time - origin).toFixed(6)}
                      </TableCell>
                    )}
                    <TableCell className="max-w-56 truncate font-mono max-md:hidden" title={source}>
                      {source}
                    </TableCell>
                    <TableCell
                      className="max-w-56 truncate font-mono max-md:hidden"
                      title={destination}
                    >
                      {destination}
                    </TableCell>
                    <TableCell>{protocol}</TableCell>
                    <TableCell className="tabular text-right font-mono max-md:hidden">
                      {original}
                    </TableCell>
                    <TableCell className="max-w-xl truncate max-md:whitespace-normal" title={info}>
                      {broken && (
                        <OctagonAlert
                          role="img"
                          aria-label="Broken"
                          className={`mr-1.5 inline size-4 align-text-bottom ${isSelected ? "" : "text-destructive"}`}
                        />
                      )}
                      {info}
                      {source && (
                        <span className="block font-mono break-words md:hidden">
                          {source} to {destination}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager
        label="Packets"
        page={BigInt(shownPage)}
        pages={BigInt(pages)}
        onChange={(next) => setPage(Number(next))}
      />
    </Section>
  )
}

function noneBroken(unread: number, total: number): string {
  if (unread === total) return "Nothing was checked: this page does not decode these packets."
  const rest =
    unread > 0
      ? ` ${plural(unread, "packet")} this page does not decode ${unread === 1 ? "was" : "were"} not checked.`
      : ""
  return `No packet failed a length or checksum check.${rest}`
}
