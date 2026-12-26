"use client"

import { useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react"
import { FileUp, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { formatBytes } from "@/lib/format"
import { cn } from "@/lib/utils"

// past this a textarea makes every keystroke slow, so the text is held and only described
export const LARGE_TEXT = 200_000
const MAX_FILE = 60 * 1024 * 1024

export interface SourceText {
  text: string
  // the file it came from
  name?: string
}

interface TextSourceProps {
  label: string
  value: SourceText
  onChange: (value: SourceText) => void
  placeholder: string
  hint?: ReactNode
  error?: string | null
  accept?: string
  // what to do instead when the file is not text
  binaryHelp: string
  examples: ReadonlyArray<{ label: string; text: string }>
  // buttons that act on the text itself
  actions?: ReactNode
}

function decode(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes)
  if (bytes.subarray(0, 4096).includes(0)) return null
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder("windows-1252").decode(bytes)
  }
}

// one box for typing, pasting, dropping or opening a file; nothing is uploaded
export function TextSource({
  label,
  value,
  onChange,
  placeholder,
  hint,
  error,
  accept,
  binaryHelp,
  examples,
  actions,
}: TextSourceProps) {
  const picker = useRef<HTMLInputElement>(null)
  // reading a large file takes a moment, and only the last thing asked for counts
  const request = useRef(0)
  const [over, setOver] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const held = value.text.length > LARGE_TEXT

  const change = (next: SourceText) => {
    request.current++
    setFileError(null)
    onChange(next)
  }

  const open = async (file: File | undefined) => {
    if (!file) return
    const id = ++request.current
    if (file.size > MAX_FILE) {
      setFileError(
        `${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_FILE)}.`
      )
      return
    }
    try {
      const text = decode(new Uint8Array(await file.arrayBuffer()))
      if (id !== request.current) return
      if (text === null) setFileError(`${file.name} is not a text file. ${binaryHelp}`)
      else change({ text, name: file.name })
    } catch {
      if (id === request.current)
        setFileError(`${file.name} could not be read. Try again, or paste its text.`)
    }
  }

  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData("text/plain")
    if (pasted.length <= LARGE_TEXT) return
    event.preventDefault()
    const { selectionStart, selectionEnd } = event.currentTarget
    change({ text: value.text.slice(0, selectionStart) + pasted + value.text.slice(selectionEnd) })
  }

  const drop = (event: DragEvent) => {
    setOver(false)
    if (event.dataTransfer.files.length === 0) return
    event.preventDefault()
    void open(event.dataTransfer.files[0])
  }

  return (
    <div
      className="space-y-2"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      {held ? (
        <Field label={label} error={fileError ?? error}>
          {(control) => (
            <Input
              {...control}
              readOnly
              value={`${value.name ?? "Pasted text"}, ${formatBytes(new Blob([value.text]).size)}`}
              className={cn("h-10 font-mono md:text-sm", over && "border-ring")}
            />
          )}
        </Field>
      ) : (
        <Field label={label} hint={hint} error={fileError ?? error}>
          {(control) => (
            <Textarea
              {...control}
              value={value.text}
              onChange={(event) => change({ text: event.target.value })}
              onPaste={paste}
              placeholder={placeholder}
              rows={8}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className={cn(
                "scrollbar-slim field-sizing-fixed h-48 resize-y font-mono md:text-xs md:leading-relaxed",
                over && "border-ring"
              )}
            />
          )}
        </Field>
      )}

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <input
          ref={picker}
          type="file"
          hidden
          aria-label="Choose a file"
          accept={accept}
          onChange={(event) => {
            void open(event.target.files?.[0])
            event.target.value = ""
          }}
        />
        <Button type="button" variant="outline" size="sm" onClick={() => picker.current?.click()}>
          <FileUp aria-hidden="true" />
          Open or drop a file
        </Button>
        {value.text ? (
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => change({ text: "" })}>
              <X aria-hidden="true" />
              Clear
            </Button>
            {actions}
          </>
        ) : (
          <p className="text-muted-foreground -ml-1 flex flex-wrap items-center gap-x-1 text-sm">
            <span className="pl-1">Try</span>
            {examples.map((example) => (
              <button
                key={example.label}
                type="button"
                className="text-link focus-visible:ring-ring min-h-6 rounded-sm px-1 underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                onClick={() => change({ text: example.text })}
              >
                {example.label}
              </button>
            ))}
          </p>
        )}
      </div>
    </div>
  )
}
