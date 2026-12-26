"use client"

import { useDeferredValue, useId, useMemo, useRef, useState, type RefObject } from "react"
import { Binary, FolderOpen, X } from "lucide-react"
import { parseAsStringLiteral, useQueryState } from "nuqs"
import { EmptyResult } from "@/components/net/run-status"
import { Button } from "@/components/ui/button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { SaveReport } from "@/components/ui/save-report"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import { findingsToText } from "@/lib/findings"
import {
  captureOf,
  decodeCaptured,
  isCapture,
  MAX_PACKETS,
  readCapture,
  type Capture,
} from "@/lib/packet/capture"
import { FIRST_LAYER_LABELS } from "@/lib/packet/detect"
import { parseDump } from "@/lib/packet/dump"
import { EXAMPLE_IDS, EXAMPLE_LABELS, exampleDump } from "@/lib/packet/examples"
import { plural, sizeText, stampText } from "@/lib/packet/format"
import type { DecodedPacket } from "@/lib/packet/types"
import { paragraphs } from "@/lib/projects/saved-report"
import { withoutSecrets } from "@/lib/projects/without-secrets"
import { cn } from "@/lib/utils"
import { formatsFor, headerTable } from "./export"
import { openFile } from "./files"
import { PacketList } from "./packet-list"
import { PacketView } from "./packet-view"

const LAYERS = [
  "auto",
  "ethernet",
  "ip",
  "sll",
  "sll2",
  "ppp",
  "loopback",
  "tcp",
  "udp",
  "dns",
  "tls",
] as const

// bytes; anything smaller opens before a message could be read
const SLOW_FILE = 5_000_000
// characters; past this a browser takes seconds to lay out the text box
const LONG_TEXT = 500_000

type Pasted = { capture: Capture; hint: string } | { error: string }

// what could not be read, and the control it came in through
interface Failure {
  from: "file" | "box"
  text: string
}

function readPaste(text: string): Pasted {
  const parsed = parseDump(text)
  if (!parsed.ok) return parsed
  const [only] = parsed.packets
  if (parsed.packets.length === 1 && isCapture(only)) {
    const file = readCapture(only)
    if (file.ok && file.packets.length > 0) {
      return { capture: file, hint: `Read as a ${file.format} file inside ${parsed.format}.` }
    }
  }
  const size =
    parsed.packets.length > 1 ? plural(parsed.packets.length, "packet") : sizeText(only.length)
  const hint = [`Read as ${parsed.format}, ${size}.`, ...parsed.notes].join(" ")
  return { capture: captureOf(parsed.packets), hint }
}

export function PacketDecoder() {
  const [example, setExample] = useQueryState(
    "example",
    parseAsStringLiteral(EXAMPLE_IDS).withDefault("syn").withOptions({ history: "replace" })
  )
  const [first, setFirst] = useQueryState(
    "layer",
    parseAsStringLiteral(LAYERS).withDefault("auto").withOptions({ history: "replace" })
  )
  // a packet can hold passwords and addresses, so a paste stays out of the url
  const [typed, setTyped] = useState<string | null>(null)
  const [file, setFile] = useState<{ id: number; name: string; capture: Capture } | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [reading, setReading] = useState<string | null>(null)
  // a large file can still be loading when the next one, or a paste, takes its place
  const turn = useRef(0)
  const [index, setIndex] = useState(0)
  const [over, setOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const closer = useRef<HTMLButtonElement>(null)
  const statusId = useId()

  const text = typed ?? exampleDump(example)
  const settled = useDeferredValue(text)
  const pasted = useMemo(() => (settled.trim() ? readPaste(settled) : null), [settled])
  const capture = file?.capture ?? (pasted && "capture" in pasted ? pasted.capture : null)
  const selected = capture ? Math.min(index, capture.packets.length - 1) : 0
  const packet = useMemo(
    () => (capture ? decodeCaptured(capture, selected, first) : null),
    [capture, selected, first]
  )

  const startOver = () => {
    turn.current++
    setReading(null)
    setFailure(null)
    setIndex(0)
  }

  const change = (value: string) => {
    startOver()
    setTyped(value)
    // a link that still named the example would open something else
    if (example !== "syn") void setExample(null)
  }

  // long text is listed the way a file is, without going through the box
  const load = (value: string, name: string, from: Failure["from"]) => {
    if (value.length < LONG_TEXT) {
      setFile(null)
      return change(value)
    }
    const read = readPaste(value)
    if ("error" in read) return setFailure({ from, text: read.error })
    startOver()
    setFile({ id: turn.current, name, capture: read.capture })
  }

  const open = async (picked: File | undefined) => {
    if (!picked) return
    const id = ++turn.current
    // the same message twice in a row is only announced when it goes away in between
    setFailure(null)
    if (picked.size > SLOW_FILE) setReading(picked.name)
    const opened = await openFile(picked)
    if (id !== turn.current) return
    setReading(null)
    if ("error" in opened) return setFailure({ from: "file", text: opened.error })
    if ("text" in opened) return load(opened.text, picked.name, "file")
    startOver()
    setFile({ id, name: picked.name, capture: opened.capture })
    // a capture names its own first layer, so a choice made for a paste must not outlive it
    if (first !== "auto") void setFirst(null)
  }

  const closeFile = () => {
    startOver()
    setFile(null)
    // the button that was pressed is gone, so focus goes back to the box it replaced
    requestAnimationFrame(() => box.current?.focus())
  }

  const unread = failure?.from === "file" ? failure.text : null
  const caution = file && cautionOf(file.capture)

  return (
    <div
      className="tool-container"
      // anywhere on the page: a near miss would make the browser open the file itself
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(event) => {
        setOver(false)
        if (event.dataTransfer.files.length === 0) return
        event.preventDefault()
        void open(event.dataTransfer.files[0])
      }}
    >
      <ToolHeader
        icon={Binary}
        title="Packet Decoder"
        description="Paste a hex dump or open a capture, and read every header field from Ethernet to TLS"
        actions={
          <>
            <ExportMenu
              name="packet"
              disabled={!packet}
              formats={packet && capture ? formatsFor(packet, capture, first) : []}
            />
            {packet && capture && (
              <SaveReport
                name={file?.name ?? `${packet.protocol} packet`}
                summary={withoutSecrets(packet.verdict)}
                text={() =>
                  paragraphs(captionOf(capture, selected) ?? "", findingsToText(packet.findings))
                }
                table={() => headerTable(packet)}
              />
            )}
          </>
        }
      />

      <div className={cn("space-y-3 rounded-lg", over && "ring-ring ring-2 ring-offset-4")}>
        {file ? (
          <OpenFile name={file.name} capture={file.capture} onClose={closeFile} closeRef={closer} />
        ) : (
          <Field
            label="Packet bytes"
            error={
              failure?.from === "box"
                ? failure.text
                : pasted && "error" in pasted
                  ? pasted.error
                  : null
            }
            hint={
              pasted && "hint" in pasted
                ? pasted.hint
                : "A hex dump from Wireshark, tcpdump or xxd, plain hex, a C array or base64. You can also drop a .pcap or .pcapng file here."
            }
          >
            {(control) => (
              <Textarea
                {...control}
                ref={box}
                value={text}
                onChange={(event) => change(event.target.value)}
                // pasting over the example replaces it instead of adding to it
                onPaste={(event) => {
                  const clip = event.clipboardData.getData("text")
                  if (!clip || (typed !== null && clip.length < LONG_TEXT)) return
                  event.preventDefault()
                  load(clip, "Pasted text", "box")
                  requestAnimationFrame(() => closer.current?.focus())
                }}
                placeholder="45 00 00 3c 1c 46 40 00 40 06 de 96 0a 00 00 05"
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="max-h-48 min-h-32 overflow-auto font-mono text-base whitespace-pre md:text-xs"
              />
            )}
          </Field>
        )}
        <p
          id={statusId}
          role="status"
          className={cn(
            "text-muted-foreground text-sm empty:hidden",
            caution && "text-warning",
            unread && "text-destructive"
          )}
        >
          {reading ? `Reading ${reading}…` : (unread ?? caution)}
        </p>
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <input
            ref={picker}
            type="file"
            hidden
            aria-label="Capture file"
            accept=".pcap,.pcapng,.cap,.dmp,.gz,.txt,.hex"
            onChange={(event) => {
              void open(event.target.files?.[0])
              event.target.value = ""
            }}
          />
          <Button
            type="button"
            variant="outline"
            aria-describedby={unread ? statusId : undefined}
            onClick={() => picker.current?.click()}
          >
            <FolderOpen aria-hidden="true" />
            Open a capture
          </Button>
          {!file && text && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                change("")
                box.current?.focus()
              }}
            >
              <X aria-hidden="true" />
              Clear
            </Button>
          )}
          <Field label="First layer" className="w-full sm:w-56">
            {(control) => (
              <Select value={first} onValueChange={(value) => void setFirst(value as typeof first)}>
                <SelectTrigger {...control}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LAYERS.map((layer) => (
                    <SelectItem key={layer} value={layer}>
                      {layer === "auto" ? autoLabel(first, packet) : FIRST_LAYER_LABELS[layer]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        {!file && (
          <Examples
            values={EXAMPLE_IDS.map((id) => EXAMPLE_LABELS[id])}
            onPick={(label) => {
              startOver()
              setTyped(null)
              void setExample(EXAMPLE_IDS.find((id) => EXAMPLE_LABELS[id] === label) ?? null)
            }}
          />
        )}
      </div>

      {!file && !text.trim() && (
        <EmptyResult>
          What the packet is, in one sentence, then every field next to the bytes it came from, with
          its checksums and lengths checked. Everything is read in this page and nothing is sent.
        </EmptyResult>
      )}

      {capture && packet && (
        <div className="space-y-8">
          {capture.packets.length > 1 && (
            <PacketList
              // a new source starts with an empty filter
              key={file?.id ?? "paste"}
              capture={capture}
              first={first}
              selected={selected}
              onSelect={setIndex}
            />
          )}
          <PacketView
            packet={packet}
            record={capture.packets[selected]}
            caption={captionOf(capture, selected)}
          />
        </div>
      )}
    </div>
  )
}

function captionOf({ packets }: Capture, index: number): string | undefined {
  const { time } = packets[index]
  const place =
    packets.length > 1
      ? `Packet ${(index + 1).toLocaleString("en-US")} of ${packets.length.toLocaleString("en-US")}`
      : ""
  const when = time === null ? "" : `captured ${stampText(time)}`
  const text = [place, when].filter(Boolean).join(", ")
  return text ? `${text[0].toUpperCase()}${text.slice(1)}.` : undefined
}

const autoLabel = (first: string, packet: DecodedPacket | null) =>
  first === "auto" && packet && packet.firstLayer !== "unknown"
    ? `Detected: ${FIRST_LAYER_LABELS[packet.firstLayer]}`
    : "Detect"

const cautionOf = ({ problem, more }: Capture): string | null =>
  problem ??
  (more
    ? `Only the first ${MAX_PACKETS.toLocaleString("en-US")} packets are listed. Split the file to see the rest.`
    : null)

interface OpenFileProps {
  name: string
  capture: Capture
  onClose: () => void
  closeRef: RefObject<HTMLButtonElement | null>
}

function OpenFile({ name, capture, onClose, closeRef }: OpenFileProps) {
  const { packets, format } = capture
  const start = packets[0].time
  const end = packets[packets.length - 1].time
  const span =
    start !== null && end !== null && end > start ? ` over ${durationText(end - start)}` : ""
  return (
    <div className="rounded-lg border px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="min-w-0">
          <span className="font-medium break-all">{name}</span>{" "}
          <span className="text-muted-foreground">
            {plural(packets.length, "packet")}
            {span}
            {format !== "paste" && `, ${format}`}
          </span>
        </p>
        <Button ref={closeRef} type="button" variant="ghost" size="sm" onClick={onClose}>
          <X aria-hidden="true" />
          {format === "paste" ? "Close" : "Close file"}
        </Button>
      </div>
    </div>
  )
}

function durationText(seconds: number): string {
  if (seconds < 1) return `${(seconds * 1000).toFixed(1)} ms`
  if (seconds < 120) return `${seconds.toFixed(1)} seconds`
  return seconds < 7200
    ? `${Math.round(seconds / 60)} minutes`
    : `${(seconds / 3600).toFixed(1)} hours`
}
