"use client"

import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Image from "next/image"
import { parseAsStringLiteral, useQueryStates } from "nuqs"
import { CornerLeftUp, Download, FileCode, X } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Choose } from "@/components/tools/shared/choose"
import { OpenFiles, useFileDrop } from "@/components/tools/shared/files"
import { OutputRows, Preview, type OutputRow } from "@/components/tools/shared/output-rows"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import {
  MAX_BASE58,
  decodeAs,
  detect,
  hexDump,
  isReadable,
  readText,
  sniff,
  toBase32,
  toBase58,
  toBase64,
  toHexText,
  unpack,
  utf8Bytes,
  type DataUrl,
  type Encoding,
  type Reading,
  type Unpacked,
} from "@/lib/base64"
import { downloadBlob } from "@/lib/download"
import { formatBytes } from "@/lib/format"
import { cn } from "@/lib/utils"

const READ_AS = [
  { value: "auto", label: "Work it out" },
  { value: "text", label: "Plain text, encode it" },
  { value: "base64", label: "Base64 or Base64url" },
  { value: "base32", label: "Base32" },
  { value: "base58", label: "Base58" },
  { value: "hex", label: "Hex" },
] as const

const NAMES: Record<Encoding | "data-url", string> = {
  base64: "Base64",
  base32: "Base32",
  base58: "Base58",
  hex: "hex",
  "data-url": "a data URL",
}

const SAMPLES = [
  { label: "Text", value: "café 日本語 😀" },
  { label: "Base64", value: "SGVsbG8sIFdvcmxkIQ==" },
  { label: "Hex", value: "48 65 6c 6c 6f" },
  { label: "Base32", value: "JBSWY3DPEBLW64TMMQ======" },
  {
    label: "Image",
    value:
      "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA0OCAyNCIgd2lkdGg9IjE5MiIgaGVpZ2h0PSI5NiI+PHJlY3Qgd2lkdGg9IjQ4IiBoZWlnaHQ9IjI0IiBmaWxsPSIjODg4Ii8+PGNpcmNsZSBjeD0iMjQiIGN5PSIxMiIgcj0iOCIgZmlsbD0iI2ZmZiIvPjwvc3ZnPg==",
  },
]

const MAX_FILE = 50 * 1024 * 1024
// a longer paste is held, because a box that size makes every keystroke slow
const MAX_TYPED = 200_000
const MAX_PICTURE = 8 * 1024 * 1024
// whole base64 and base32 groups, so the start shown is the start of the full text
const HEAD_BYTES = 3_000

interface Held {
  name: string
  bytes: Uint8Array
  // a long paste is read like typed text, an opened file is encoded unless asked otherwise
  pasted: boolean
}

const TOKEN = /^\s*eyJ[\w-]+\.[\w-]+\.[\w-]*\s*$/

const count = (value: number) => value.toLocaleString("en-US")
const sizeOf = (bytes: Uint8Array) =>
  bytes.length < 1024
    ? `${bytes.length} byte${bytes.length === 1 ? "" : "s"}`
    : formatBytes(bytes.length)

function place(text: string, offset: number): string {
  const lines = text.slice(0, offset).split("\n")
  const column = lines[lines.length - 1].length + 1
  return lines.length > 1
    ? `line ${lines.length}, character ${count(column)}`
    : `character ${count(column)}`
}

export function Base64Encoder() {
  // the payload is routinely a whole file or a secret, so only the choice is in the url
  const [{ as, mode }, setQuery] = useQueryStates(
    {
      as: parseAsStringLiteral(READ_AS.map(({ value }) => value)),
      // links made before the direction was worked out
      mode: parseAsStringLiteral(["encode", "decode"] as const),
    },
    { history: "replace" }
  )
  const choice = as ?? (mode === "decode" ? "base64" : mode === "encode" ? "text" : "auto")

  const [text, setText] = useState("")
  const [held, setHeld] = useState<Held | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  const change = (value: string) => {
    setFileError(null)
    const long = value.length > MAX_TYPED
    setHeld(long ? { name: "Pasted text", bytes: utf8Bytes(value), pasted: true } : null)
    setText(long ? "" : value)
  }

  const open = async ([file]: File[]) => {
    if (!file) return
    if (file.size > MAX_FILE) {
      setFileError(
        `${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_FILE)}.`
      )
      return
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      setText("")
      setFileError(null)
      setHeld({ name: file.name, bytes, pasted: false })
    } catch {
      setFileError(`${file.name} could not be read. Try opening it again.`)
    }
  }
  const drop = useFileDrop((files) => void open(files))

  const settled = useDeferredValue(text)
  const source = useMemo(() => {
    if (!held) return { bytes: utf8Bytes(settled), text: settled }
    const read = readText(held.bytes)
    return { bytes: held.bytes, text: read.ok ? read.text : null }
  }, [held, settled])

  const reading = useMemo((): Reading => {
    if (source.bytes.length === 0 || choice === "text") return { as: "text" }
    if (choice === "auto") {
      return held && !held.pasted ? { as: "text" } : detect(source.text ?? "")
    }
    if (source.text === null) {
      const error = "This file is not text, so there is nothing in it to decode."
      return { as: choice, decoded: { ok: false, error, offset: null } }
    }
    const dataUrl = choice === "base64" ? detect(source.text) : null
    if (dataUrl?.as === "data-url") return dataUrl
    return { as: choice, decoded: decodeAs(source.text, choice) }
  }, [source, choice, held])

  // an opened file is encoded, but one that holds base64 was probably opened to be read
  const inside = useMemo((): Encoding | "data-url" | null => {
    if (!held || held.pasted || choice !== "auto" || source.text === null) return null
    const found = detect(source.text)
    return found.as === "text" ? null : found.as
  }, [held, source, choice])

  const near = useMemo(
    () => (choice === "auto" && reading.as === "text" && !held ? nearlyBase64(settled) : null),
    [choice, reading, held, settled]
  )

  const failure = reading.as !== "text" && !reading.decoded.ok ? reading.decoded : null
  const where = failure?.offset != null && source.text ? place(source.text, failure.offset) : null
  const error =
    failure &&
    `${failure.error}${where ? ` It is at ${where}.` : ""}${
      reading.as === "data-url" ? "" : ` To encode this instead, read it as plain text.`
    }`

  const showProblem = (offset: number) => {
    box.current?.focus()
    box.current?.setSelectionRange(offset, offset + 1)
  }

  return (
    <div className="tool-container">
      <ToolHeader
        icon={FileCode}
        title="Base64 Encoder and Decoder"
        description="Encode text and files, or decode Base64, Base64url, Base32, Base58, hex and data URLs"
      />

      <div className="space-y-2" {...drop.target}>
        <div className="grid gap-4 md:grid-cols-[1fr_15rem]">
          <Field
            label="Text to encode, or something to decode"
            error={fileError ?? error}
            hint="Which way round is worked out from what you paste. Files stay on this device."
          >
            {(control) =>
              held ? (
                <Input
                  {...control}
                  readOnly
                  value={`${held.name}, ${formatBytes(held.bytes.length)}`}
                  className={cn("h-10 font-mono", drop.over && "border-ring")}
                />
              ) : (
                <Textarea
                  {...control}
                  ref={box}
                  value={text}
                  onChange={(event) => change(event.target.value)}
                  placeholder="Paste here, or drop a file"
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className={cn(
                    "scrollbar-slim max-h-72 min-h-28 overflow-y-auto font-mono break-all md:text-sm",
                    drop.over && "border-ring"
                  )}
                />
              )
            }
          </Field>
          <Choose
            label="Read the input as"
            value={choice}
            options={READ_AS}
            onChange={(value) => void setQuery({ as: value === "auto" ? null : value, mode: null })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <OpenFiles label="Open a file" onFiles={(files) => void open(files)} />
          {(text || held) && (
            <Button type="button" variant="ghost" onClick={() => change("")}>
              <X aria-hidden="true" />
              Clear
            </Button>
          )}
          {failure?.offset != null && !held && (
            <Button type="button" variant="outline" onClick={() => showProblem(failure.offset!)}>
              Show the character
            </Button>
          )}
          {!text && !held && (
            <Examples
              values={SAMPLES.map(({ label }) => label)}
              onPick={(label) => change(SAMPLES.find((sample) => sample.label === label)!.value)}
            />
          )}
        </div>
      </div>

      {source.bytes.length === 0 ? (
        <EmptyResult>
          Text comes out in every encoding at once. Encoded data comes out as the text, picture or
          file inside it.
        </EmptyResult>
      ) : reading.as === "text" ? (
        <Encoded
          bytes={source.bytes}
          name={held?.pasted ? null : (held?.name ?? null)}
          note={
            inside ? (
              <Suggestion
                text={`This file holds ${NAMES[inside]}.`}
                action="Decode it"
                onClick={() => void setQuery({ as: inside === "data-url" ? "base64" : inside })}
              />
            ) : TOKEN.test(settled) ? (
              <Elsewhere text="This looks like a sign-in token." href="/tools/jwt-decoder/">
                Read it in the JWT decoder
              </Elsewhere>
            ) : near ? (
              <Suggestion
                text={`Encoded as text, but it is nearly Base64. ${near}`}
                action="Read as Base64"
                onClick={() => void setQuery({ as: "base64" })}
              />
            ) : null
          }
        />
      ) : (
        reading.decoded.ok && (
          <DecodedBytes
            bytes={reading.decoded.bytes}
            from={NAMES[reading.as]}
            onEncode={
              choice === "auto" && reading.as !== "data-url" && !reading.labelled
                ? () => void setQuery({ as: "text" })
                : null
            }
            url={reading.as === "data-url" ? reading : null}
            note={reading.decoded.note}
            onAgain={change}
          />
        )
      )}
    </div>
  )
}

// one stray or missing character should not turn a decode into an encode without a word
function nearlyBase64(text: string): string | null {
  const packed = text.replace(/\s/g, "")
  if (/\S[^\S\r\n]+\S/.test(text.trim()) || packed.length < 12) return null
  if (!/[a-z]/.test(packed) || !/[A-Z]/.test(packed) || !/[0-9=+/]/.test(packed)) return null
  const strange = packed.replace(/[A-Za-z0-9+/=_-]/g, "").length
  if (strange > packed.length * 0.06) return null
  const decoded = decodeAs(text, "base64")
  if (decoded.ok) return null
  return (
    decoded.error + (decoded.offset === null ? "" : ` It is at ${place(text, decoded.offset)}.`)
  )
}

function Suggestion({
  text,
  action,
  onClick,
}: {
  text: string
  action: string
  onClick: () => void
}) {
  return (
    <span className="mt-1 flex flex-wrap items-center gap-2 text-base">
      {text}
      <Button type="button" variant="outline" size="sm" onClick={onClick}>
        {action}
      </Button>
    </span>
  )
}

interface ElsewhereProps {
  text: string
  href: string
  children: string
}

const Elsewhere = ({ text, href, children }: ElsewhereProps) => (
  <span className="mt-1 block text-base">
    {text}{" "}
    <AppLink href={href} className="text-link underline-offset-4 hover:underline">
      {children}
    </AppLink>
  </span>
)

interface EncodedProps {
  bytes: Uint8Array
  // null for text from the box
  name: string | null
  note: ReactNode
}

function Encoded({ bytes, name, note }: EncodedProps) {
  const rows = useMemo(() => encodings(bytes, name), [bytes, name])
  const what = name ?? "text"
  const sentence = `${sizeOf(bytes)} of ${what}, encoded.`
  return (
    <div className="space-y-6">
      <Answer spoken={sentence}>
        <span className="break-words">{sentence}</span>
        {note}
      </Answer>
      <Section title="Encoded">
        <OutputRows rows={rows} />
      </Section>
    </div>
  )
}

function encodings(bytes: Uint8Array, name: string | null): OutputRow[] {
  const size = bytes.length
  const stem = name ?? "encoded"
  const row = (
    label: string,
    length: number,
    encode: (part: Uint8Array) => string,
    note?: string
  ): OutputRow => ({
    label,
    note,
    file: `${stem}.${label.toLowerCase().replace(" ", "-")}.txt`,
    value:
      size <= HEAD_BYTES
        ? encode(bytes)
        : { head: encode(bytes.subarray(0, HEAD_BYTES)), length, all: () => encode(bytes) },
  })
  const mime = sniff(bytes)?.mime ?? "application/octet-stream"
  const prefix = `data:${mime};base64,`
  const base64 = Math.ceil(size / 3) * 4
  return [
    row("Base64", base64, toBase64),
    row(
      "Base64url",
      Math.ceil((size * 4) / 3),
      (part) => toBase64(part, true),
      "Safe in URLs and file names."
    ),
    ...(name ? [row("Data URL", prefix.length + base64, (part) => prefix + toBase64(part))] : []),
    row("Base32", Math.ceil(size / 5) * 8, toBase32),
    row("Hex", size * 2, toHexText),
    ...(size <= MAX_BASE58 ? [row("Base58", 0, toBase58)] : []),
  ]
}

interface DecodedBytesProps {
  bytes: Uint8Array
  from: string
  // what a data url says it holds
  url: DataUrl | null
  note?: string
  // set when the encoding was worked out and could be wrong
  onEncode: (() => void) | null
  onAgain: (text: string) => void
}

function DecodedBytes({ bytes, from, url, note, onEncode, onAgain }: DecodedBytesProps) {
  const mime = url?.mime ?? null
  const charset = url?.charset ?? null
  const kind = useMemo(() => sniff(bytes), [bytes])
  const read = useMemo(() => {
    if (kind || !isReadable(bytes, charset)) return null
    const found = readText(bytes, charset)
    return found.ok ? found : null
  }, [bytes, kind, charset])
  const again = useMemo(() => {
    if (!read || read.text.length > 1_000_000) return null
    const found = detect(read.text)
    return found.as !== "text" && found.decoded.ok ? NAMES[found.as] : null
  }, [read])

  const others = useMemo(
    () => encodings(bytes, null).filter(({ label }) => label.toLowerCase() !== from.toLowerCase()),
    [bytes, from]
  )

  const [unpacked, setUnpacked] = useState<Unpacked | null>(null)
  useEffect(() => {
    let current = true
    setUnpacked(null)
    void unpack(bytes).then((next) => {
      if (current) setUnpacked(next)
    })
    return () => {
      current = false
    }
  }, [bytes])

  if (bytes.length === 0) return <Answer spoken="Nothing inside.">Nothing inside.</Answer>

  const size = sizeOf(bytes)
  const pictureType = mime?.startsWith("image/") ? mime : (kind?.mime ?? "")
  const picture = pictureType.startsWith("image/") && bytes.length <= MAX_PICTURE
  const what = kind
    ? kind.label
    : picture
      ? `Image (${mime})`
      : read
        ? read.charset === "UTF-16LE"
          ? "UTF-16 text, the kind PowerShell uses"
          : "text"
        : "binary data of an unknown kind"
  // random letters decode to something too, so without a known content it is only a reading
  const unsure = onEncode !== null && !kind && !picture && !read
  const sentence = `This ${unsure ? "can be read as" : "is"} ${from}. Inside: ${what}, ${size}.`
  const extension = kind?.extension ?? (mime?.includes("svg") ? "svg" : read ? "txt" : "bin")

  return (
    <div className="space-y-6">
      <Answer spoken={note ? `${sentence} ${note}` : sentence}>
        {sentence}
        {note && <span className="mt-1 block text-base">{note}</span>}
        {unsure && (
          <Suggestion
            text="If it was meant as plain text,"
            action="encode it instead"
            onClick={onEncode}
          />
        )}
        {kind?.extension === "der" && (
          <Elsewhere text="For the names and dates in it," href="/tools/certificate-decoder/">
            open the certificate decoder
          </Elsewhere>
        )}
        {again && read && (
          <Suggestion
            text={`The result is ${again} again.`}
            action="Decode again"
            onClick={() => onAgain(read.text)}
          />
        )}
      </Answer>
      <Section
        title="Decoded"
        aside={
          <span className="flex items-center gap-1">
            {read && <CopyButton value={read.text} label="decoded text" />}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                downloadBlob(
                  new Blob([Uint8Array.from(bytes)], {
                    type: kind?.mime ?? "application/octet-stream",
                  }),
                  `decoded.${extension}`
                )
              }
            >
              <Download aria-hidden="true" />
              Download .{extension}
            </Button>
          </span>
        }
      >
        {picture && (
          <Image
            src={`data:${pictureType};base64,${toBase64(bytes)}`}
            alt="The decoded picture"
            width={640}
            height={320}
            unoptimized
            className="bg-muted h-auto max-h-80 w-auto max-w-full rounded-md"
          />
        )}
        {read ? (
          <div className="scrollbar-slim max-h-96 overflow-y-auto">
            <Preview value={read.text} className="text-sm leading-6 break-words" />
          </div>
        ) : (
          <HexView bytes={bytes} />
        )}
      </Section>
      <Section title="The same bytes in other encodings">
        <OutputRows rows={others} />
      </Section>
      {unpacked && (
        <Section
          title="Unpacked"
          description={`The data is compressed with ${unpacked.label}. This is what is inside, ${sizeOf(unpacked.bytes)}.`}
          aside={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onAgain(textOrBase64(unpacked.bytes))}
            >
              <CornerLeftUp aria-hidden="true" />
              Use as input
            </Button>
          }
        >
          <Inside bytes={unpacked.bytes} />
        </Section>
      )}
    </div>
  )
}

const textOrBase64 = (bytes: Uint8Array) => {
  const read = readText(bytes)
  return read.ok ? read.text : toBase64(bytes)
}

function Inside({ bytes }: { bytes: Uint8Array }) {
  const read = readText(bytes)
  if (!read.ok) return <HexView bytes={bytes} />
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="scrollbar-slim max-h-96 min-w-0 overflow-y-auto">
        <Preview value={read.text} className="break-words" />
      </div>
      <CopyButton value={read.text} label="unpacked text" />
    </div>
  )
}

const SHOWN_BYTES = 256

function HexView({ bytes }: { bytes: Uint8Array }) {
  return (
    <div className="space-y-1">
      <pre
        tabIndex={0}
        aria-label="Bytes in hex"
        className="scrollbar-slim bg-muted focus-visible:ring-ring overflow-x-auto rounded-md p-3 font-mono text-xs leading-5 outline-none focus-visible:ring-2"
      >
        {hexDump(bytes, SHOWN_BYTES)}
      </pre>
      {bytes.length > SHOWN_BYTES && (
        <p className="text-muted-foreground text-xs">
          The first {SHOWN_BYTES} of {count(bytes.length)} bytes. The download has all of them.
        </p>
      )}
    </div>
  )
}
