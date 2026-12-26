"use client"

import { useDeferredValue, useEffect, useMemo, useRef, useState, type ClipboardEvent } from "react"
import { ChevronRight, FileKey2, FolderOpen, X } from "lucide-react"
import { FindingList } from "@/components/net/findings"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { LARGE_TEXT } from "@/components/tools/shared/text-source"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SaveReport } from "@/components/ui/save-report"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import { findingsToText } from "@/lib/findings"
import { formatBytes } from "@/lib/format"
import { factText, paragraphs } from "@/lib/projects/saved-report"
import { validityText } from "@/lib/x509/dates"
import { certificatePem, decodeText, fileToText } from "@/lib/x509/decode"
import { cn } from "@/lib/utils"
import { CSV_HEADERS, analyse, csvRows, toJson, type Analysis, type Entry } from "./analysis"
import { ChainView } from "./chain-view"
import { CertificateDetails, KeyDetails, RequestDetails } from "./details"
import { SAMPLES } from "./samples"
import { ValidityBar } from "./validity-bar"

const MAX_FILE = 1024 * 1024

export function CertificateDecoder() {
  // never in the url or in storage: this box can hold a private key
  const [text, setText] = useState("")
  const [over, setOver] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const [result, setResult] = useState<Analysis | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  const settled = useDeferredValue(text)
  const items = useMemo(() => decodeText(settled), [settled])

  useEffect(() => {
    let current = true
    void analyse(items, Date.now()).then((next) => {
      if (current) setResult(next)
    })
    return () => {
      current = false
    }
  }, [items])

  const change = (value: string) => {
    setText(value)
    setFileError(null)
  }

  // a textarea lays out megabytes for many seconds, so a paste that large never enters one
  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData("text/plain")
    if (text.length + pasted.length <= LARGE_TEXT) return
    event.preventDefault()
    const { selectionStart, selectionEnd } = event.currentTarget
    change(text.slice(0, selectionStart) + pasted + text.slice(selectionEnd))
  }

  const addFiles = async (files: Iterable<File>) => {
    const parts: string[] = []
    for (const file of files) {
      if (file.size > MAX_FILE) {
        setFileError(`${file.name} is larger than 1 MB, so it is not a certificate.`)
        return
      }
      try {
        parts.push(fileToText(new Uint8Array(await file.arrayBuffer())).trimEnd())
      } catch {
        // a folder dropped on the box arrives as a file that cannot be read
        setFileError(
          `${file.name} could not be read. Drop the files themselves, or paste the text.`
        )
        return
      }
    }
    setText((previous) => [previous.trimEnd(), ...parts].filter(Boolean).join("\n"))
    setFileError(null)
  }

  const shown = text.trim() && result && result.entries.length > 0 ? result : null

  return (
    <div className="tool-container">
      <ToolHeader
        icon={FileKey2}
        title="Certificate and CSR Decoder"
        description="Read certificates, signing requests and keys, check the chain, and see whether they belong together"
        actions={
          <>
            <ExportMenu
              name="certificates"
              disabled={!shown}
              formats={[
                csvFormat(() => toCsv(CSV_HEADERS, csvRows(shown!))),
                jsonFormat(() => toJson(shown!)),
              ]}
            />
            {shown && (
              <SaveReport
                name={nameOf(shown)}
                summary={shown.sentence}
                text={() =>
                  paragraphs(
                    findingsToText(shown.findings),
                    factText(
                      shown.entries.flatMap(({ item, role, title }) =>
                        item.kind === "certificate" ? [] : [[role, title] as const]
                      )
                    )
                  )
                }
                table={() => toCsv(CSV_HEADERS, csvRows(shown))}
              />
            )}
          </>
        }
      />

      <div
        className="space-y-2"
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return
          event.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          setOver(false)
          if (event.dataTransfer.files.length === 0) return
          event.preventDefault()
          void addFiles(event.dataTransfer.files)
        }}
      >
        <Field
          label="Certificate, signing request or key"
          error={fileError ?? (text.trim() ? (result?.error ?? null) : null)}
          hint="PEM, DER, PKCS#7 or base64, one or several. Everything is read in this page: private keys are never sent or saved."
        >
          {(control) =>
            text.length > LARGE_TEXT ? (
              <Input
                {...control}
                readOnly
                value={`${formatBytes(text.length)} of text`}
                className={cn("h-10 font-mono md:text-sm", over && "border-ring ring-ring ring-2")}
              />
            ) : (
              <Textarea
                {...control}
                value={text}
                onChange={(event) => change(event.target.value)}
                onPaste={paste}
                placeholder="-----BEGIN CERTIFICATE-----"
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className={cn(
                  "max-h-64 min-h-32 overflow-y-auto font-mono text-base md:text-xs",
                  over && "border-ring ring-ring ring-2"
                )}
              />
            )
          }
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            aria-label="Certificate files"
            accept=".pem,.crt,.cer,.der,.csr,.req,.key,.p7b,.p7c,.pub,.txt"
            onChange={(event) => {
              void addFiles([...(event.target.files ?? [])])
              event.target.value = ""
            }}
          />
          <Button type="button" variant="outline" onClick={() => picker.current?.click()}>
            <FolderOpen aria-hidden="true" />
            Open files
          </Button>
          {text && (
            <Button type="button" variant="ghost" onClick={() => change("")}>
              <X aria-hidden="true" />
              Clear
            </Button>
          )}
          {!text && (
            <Examples values={Object.keys(SAMPLES)} onPick={(name) => change(SAMPLES[name])} />
          )}
        </div>
      </div>

      {!text.trim() && (
        <EmptyResult>
          Who a certificate is for, who issued it and when it ends, whether the chain is complete,
          and whether a key belongs to it. You can also drop files on the box.
        </EmptyResult>
      )}

      {shown && (
        <div className="space-y-8">
          <div className="space-y-4">
            <Answer spoken={shown.sentence}>{shown.sentence}</Answer>
            {shown.lead && (
              <ValidityBar
                validFrom={shown.lead.validFrom}
                validTo={shown.lead.validTo}
                now={shown.at}
              />
            )}
          </div>
          <Section title="Checks">
            <FindingList findings={shown.findings} empty="No problems found." />
          </Section>
          {shown.chain && <ChainView chain={shown.chain} now={shown.at} />}
          {shown.entries.length === 1 ? (
            <Details entry={shown.entries[0]} />
          ) : (
            <Section title={`Contents (${shown.entries.length})`}>
              <div className="divide-y border-b">
                {shown.entries.map((entry, index) => (
                  <Item
                    key={`${index}-${entry.prints?.sha256}`}
                    entry={entry}
                    now={shown.at}
                    initiallyOpen={index === 0 && shown.lead !== null}
                  />
                ))}
              </div>
            </Section>
          )}
        </div>
      )}
    </div>
  )
}

const nameOf = ({ entries, lead }: Analysis) =>
  (entries.find(({ item }) => item === lead) ?? (entries.length === 1 ? entries[0] : null))
    ?.title ?? `${entries.length} certificates and keys`

// a trust store holds over a hundred, so the fields are built only once somebody looks
function Item({
  entry,
  now,
  initiallyOpen,
}: {
  entry: Entry
  now: number
  initiallyOpen: boolean
}) {
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group/item"
    >
      <summary className="focus-visible:ring-ring flex min-h-11 cursor-pointer items-center gap-x-3 py-2 text-sm outline-none focus-visible:ring-2">
        <ChevronRight
          className="text-muted-foreground size-4 shrink-0 transition-transform group-open/item:rotate-90"
          aria-hidden="true"
        />
        <span className="flex min-w-0 flex-wrap gap-x-3">
          <span className="min-w-0 font-medium break-words">{entry.title}</span>
          <span className="text-muted-foreground">
            {entry.role}
            {entry.item.kind === "certificate" && `. ${validityText(entry.item, now)}`}
          </span>
        </span>
      </summary>
      {open && (
        <div className="pt-4 pb-8 sm:pl-7">
          <Details entry={entry} />
        </div>
      )}
    </details>
  )
}

function Details({ entry: { item, prints } }: { entry: Entry }) {
  if (item.kind === "request") return <RequestDetails request={item} />
  if (item.kind !== "certificate") return <KeyDetails item={item} />
  return (
    <div className="space-y-4">
      <CertificateDetails certificate={item} prints={prints} />
      <p className="text-muted-foreground flex items-center gap-1 text-sm">
        Copy as PEM
        <CopyButton value={certificatePem(item)} label="certificate as PEM" />
      </p>
    </div>
  )
}
