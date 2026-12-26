"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Download } from "lucide-react"
import { Entity } from "@/components/net/entity"
import { FindingList } from "@/components/net/findings"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Pager } from "@/components/ui/pager"
import { canSave, type CapturedPacket } from "@/lib/packet/capture"
import { fieldsAt, findField } from "@/lib/packet/decode"
import { toHexDump } from "@/lib/packet/dump"
import { sizeText } from "@/lib/packet/format"
import type { DecodedPacket, Field } from "@/lib/packet/types"
import { ByteGrid, BYTES_PER_PAGE } from "./byte-grid"
import { FieldTree } from "./field-tree"
import { savePcap } from "./files"
import { rangeText, SelectedField } from "./selected-field"

interface Selection {
  cursor: number
  // the label guards the id: in the next packet the same place may hold another field
  id: string | null
  label: string
  from: "tree" | "bytes"
}

const NOTHING: Selection = { cursor: 0, id: null, label: "", from: "tree" }

const every = (fields: readonly Field[]): Field[] =>
  fields.flatMap((field) => [field, ...every(field.children ?? [])])

// one more row in view past the selected one
const MARGIN = 28

// scrollIntoView would drag the page along with the pane
function reveal(pane: HTMLElement | null, selector: string) {
  const item = pane?.querySelector<HTMLElement>(selector)
  if (!pane || !item) return
  const top = item.getBoundingClientRect().top - pane.getBoundingClientRect().top
  const bottom = top + item.offsetHeight
  if (top < 0) pane.scrollTop += top - MARGIN
  else if (bottom > pane.clientHeight) pane.scrollTop += bottom - pane.clientHeight + MARGIN
}

interface PacketViewProps {
  packet: DecodedPacket
  // its entry in the capture, which knows when it was taken and how long it really was
  record: CapturedPacket
  // which packet of the list this is, and when it was captured
  caption?: string
}

export function PacketView({ packet, record, caption }: PacketViewProps) {
  const { layers, bytes } = packet
  const [selection, setSelection] = useState(NOTHING)
  const [folds, setFolds] = useState<Record<string, boolean>>({})
  const [page, setPage] = useState(0)
  const tree = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const treePane = useRef<HTMLDivElement>(null)
  const bytePane = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)

  const found = selection.id === null ? null : findField(layers, selection.id)
  const field = found?.label === selection.label ? found : null
  const layer = field ? layers[Number(field.id.split(".")[0])] : null
  const last = Math.max(bytes.length - 1, 0)
  const cursor = Math.min(
    field ? Math.min(Math.max(selection.cursor, field.start), field.end - 1) : selection.cursor,
    last
  )
  const pages = Math.ceil(bytes.length / BYTES_PER_PAGE)

  const bad = useMemo(() => {
    const set = new Set<number>()
    for (const { bad: isBad, start, end, children } of every(layers)) {
      if (!isBad || children) continue
      for (let at = start; at < end; at++) set.add(at)
    }
    return set
  }, [layers])

  const isOpen = useCallback((item: Field) => folds[item.id] ?? item.open ?? false, [folds])
  const toggle = useCallback(
    (item: Field, open: boolean) => setFolds((all) => ({ ...all, [item.id]: open })),
    []
  )
  const foldAll = (open: boolean) =>
    setFolds(Object.fromEntries(every(layers).flatMap((f) => (f.children ? [[f.id, open]] : []))))

  const selectField = useCallback((item: Field) => {
    setSelection({ cursor: item.start, id: item.id, label: item.label, from: "tree" })
    setPage(Math.floor(item.start / BYTES_PER_PAGE))
  }, [])

  const selectByte = (byte: number, next: boolean) => {
    const here = fieldsAt(layers, byte)
    const current = here.findIndex((item) => item === field)
    // several fields can share a byte, and picking it again steps through them
    const pick = here[current < 0 ? 0 : next ? (current + 1) % here.length : current]
    setSelection({ cursor: byte, id: pick?.id ?? null, label: pick?.label ?? "", from: "bytes" })
    setPage(Math.floor(byte / BYTES_PER_PAGE))
    if (!pick) return
    const parents = pick.id.split(".").map((_, i, parts) => parts.slice(0, i).join("."))
    setFolds((all) => ({ ...all, ...Object.fromEntries(parents.slice(1).map((id) => [id, true])) }))
  }

  const pickByte = useRef(selectByte)
  useEffect(() => {
    pickByte.current = selectByte
  })
  const handlePick = useCallback((byte: number) => {
    moveFocus.current = true
    pickByte.current(byte, true)
  }, [])

  useEffect(() => {
    if (selection.id === null && selection.from === "tree") return
    reveal(treePane.current, `[data-id="${selection.id}"]`)
    reveal(bytePane.current, `[data-at="${selection.cursor}"]`)
    if (!moveFocus.current) return
    moveFocus.current = false
    const cell = grid.current?.querySelector<HTMLElement>(`[data-at="${selection.cursor}"]`)
    cell?.focus({ preventScroll: true })
  }, [selection])

  const spoken = field && selection.from === "bytes" ? `${field.label}: ${field.value}` : ""

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <Answer spoken={packet.verdict}>
          <Verdict packet={packet} />
        </Answer>
        {caption && <p className="text-muted-foreground tabular text-sm">{caption}</p>}
      </div>

      {packet.findings.length > 0 && (
        <Section title="Checks">
          <FindingList findings={packet.findings} />
        </Section>
      )}

      {bytes.length > 0 && (
        <Section
          title="Fields and bytes"
          aside={
            <span className="flex flex-wrap items-center gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={() => foldAll(true)}>
                Expand all
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => foldAll(false)}>
                Collapse all
              </Button>
            </span>
          }
        >
          <div className="grid items-start gap-x-8 gap-y-4 xl:grid-cols-[minmax(0,1fr)_auto]">
            <div
              ref={treePane}
              className="scrollbar-slim max-h-[55vh] min-w-0 overflow-y-auto border-b xl:max-h-[70vh]"
            >
              <FieldTree
                layers={layers}
                isOpen={isOpen}
                selected={field?.id ?? null}
                onSelect={selectField}
                onToggle={toggle}
                treeRef={tree}
              />
            </div>
            <div className="min-w-0 space-y-3 xl:max-w-[36rem]">
              <div className="min-h-24">
                <SelectedField packet={packet} field={field} />
                <span role="status" className="sr-only">
                  {spoken && field && `${spoken}. ${rangeText(field)}.`}
                </span>
              </div>
              <div
                ref={bytePane}
                className="scrollbar-slim max-h-[45vh] overflow-auto border-y py-2 pr-2 pl-1 xl:max-h-[50vh]"
              >
                <ByteGrid
                  bytes={bytes}
                  page={Math.min(page, pages - 1)}
                  cursor={cursor}
                  selected={field}
                  layer={layer}
                  bad={bad}
                  onMove={(byte) => {
                    moveFocus.current = true
                    selectByte(byte, false)
                  }}
                  onPick={handlePick}
                  gridRef={grid}
                />
              </div>
              <Pager
                label="Bytes"
                page={BigInt(Math.min(page, pages - 1))}
                pages={BigInt(pages)}
                onChange={(next) => setPage(Number(next))}
              />
              <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-sm">
                {sizeText(bytes.length)}
                <CopyButton value={toHexDump(bytes)} label="packet as a hex dump" />
                {canSave(packet.firstLayer) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      savePcap(
                        { bytes, time: record.time, original: record.original },
                        packet.firstLayer
                      )
                    }
                  >
                    <Download aria-hidden="true" />
                    Save as .pcap
                  </Button>
                )}
              </p>
            </div>
          </div>
        </Section>
      )}
    </div>
  )
}

// the sentence, with every address or name that has a page of its own linked to it
function Verdict({ packet: { verdict, entities } }: { packet: DecodedPacket }) {
  if (entities.length === 0) return verdict
  const names = [...entities]
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  const parts = verdict.split(new RegExp(`(?<![\\w.:-])(${names.join("|")})(?![\\w-]|\\.\\w)`))
  return parts.map((part, i) =>
    i % 2 ? <Entity key={i} value={part} className="break-words" /> : part
  )
}
