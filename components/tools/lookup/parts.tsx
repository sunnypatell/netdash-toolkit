"use client"

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { CircleHelp, ExternalLink } from "lucide-react"
import { Entity } from "@/components/net/entity"
import { LoadingRows } from "@/components/net/run-status"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, type ExportFormat } from "@/components/ui/export-menu"
import { describeNetError } from "@/lib/net/request"
import { cn } from "@/lib/utils"
import { plain, type Known, type Piece } from "./verdict"

type Outcome<T> = { status: "done"; data: T } | { status: "failed"; error: unknown }

export type Source<T> = (Outcome<T> | { status: "loading" }) & { retry: () => void }

// one question to one source, asked as soon as `key` is known and answered on its own time
export function useSource<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>
): Source<T> {
  const [settled, setSettled] = useState<{ id: string; outcome: Outcome<T> } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(load)
  const id = key === null ? null : `${key}#${attempt}`

  useLayoutEffect(() => {
    latest.current = load
  })

  useEffect(() => {
    if (id === null) return
    const { signal, abort } = control()
    latest.current(signal).then(
      (data) => {
        if (!signal.aborted) setSettled({ id, outcome: { status: "done", data } })
      },
      (error: unknown) => {
        if (!signal.aborted) setSettled({ id, outcome: { status: "failed", error } })
      }
    )
    return abort
  }, [id])

  const retry = () => setAttempt((count) => count + 1)
  return settled?.id === id && settled !== null
    ? { ...settled.outcome, retry }
    : { status: "loading", retry }
}

function control() {
  const controller = new AbortController()
  return { signal: controller.signal, abort: () => controller.abort() }
}

export const dataOf = <T,>(source: Source<T>): T | null =>
  source.status === "done" ? source.data : null

export const knownOf = <T,>(source: Source<T>): Known<T> =>
  source.status === "done" ? source.data : source.status === "failed" ? "failed" : null

export function SourceFailure({ name, source }: { name: string; source: Source<unknown> }) {
  if (source.status !== "failed") return null
  const { title, detail } = describeNetError(source.error)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <CircleHelp className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 basis-60 text-pretty">
        Could not check {name}.{" "}
        <span className="text-muted-foreground">
          {title}. {detail}
        </span>
      </p>
      <Button type="button" variant="outline" size="sm" onClick={source.retry}>
        Try again
        <span className="sr-only"> with {name}</span>
      </Button>
    </div>
  )
}

// a section's body: the space it needs while loading, the reason when it fails, then the answer
export function Gate<T>({
  source,
  name,
  rows = 2,
  children,
}: {
  source: Source<T>
  name: string
  rows?: number
  children: (data: T) => ReactNode
}) {
  if (source.status === "loading") return <LoadingRows rows={rows} label={`Asking ${name}`} />
  if (source.status === "failed") return <SourceFailure name={name} source={source} />
  return children(source.data)
}

// the same three states, inside one value of a fact list
export function Value<T>({
  source,
  children,
}: {
  source: Source<T>
  children: (data: T) => ReactNode
}) {
  if (source.status === "loading") {
    return (
      <span className="bg-muted inline-block h-4 w-28 max-w-full animate-pulse rounded align-middle">
        <span className="sr-only">Loading</span>
      </span>
    )
  }
  if (source.status === "failed") {
    return (
      <span className="text-muted-foreground font-sans font-normal">
        Could not check.{" "}
        <button
          type="button"
          onClick={source.retry}
          className="text-link focus-visible:ring-ring min-h-6 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
        >
          Try again
        </button>
      </span>
    )
  }
  return children(source.data)
}

export function Verdict({ pieces, children }: { pieces: readonly Piece[]; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-8">
      <Answer spoken={plain(pieces)} className="max-w-4xl">
        <p>
          {pieces.map((piece, index) =>
            typeof piece === "string" ? (
              piece
            ) : "strong" in piece ? (
              <strong key={index} className="font-semibold">
                {piece.strong}
              </strong>
            ) : (
              <Entity
                key={index}
                value={piece.entity}
                // a short prefix split over two lines reads as two addresses
                className={cn("text-base", piece.entity.length <= 24 && "whitespace-nowrap")}
              />
            )
          )}
        </p>
      </Answer>
      {children && <div className="flex shrink-0 flex-wrap gap-2">{children}</div>}
    </div>
  )
}

// label and value lines, the way a report gets pasted into a ticket
export type SummaryLine = [label: string, value: string | null | undefined]

// a ticket has to show a source that failed, not leave its line out
export const said = <T,>(source: Source<T>, read: (data: T) => string | null | undefined) =>
  source.status === "failed"
    ? "could not check"
    : source.status === "done"
      ? read(source.data)
      : null

export const summaryText = (lines: readonly SummaryLine[]) =>
  lines.flatMap(([label, value]) => (value ? [`${label}: ${value}`] : [])).join("\n")

export function ReportActions({
  name,
  summary,
  formats,
}: {
  name: string
  summary: readonly SummaryLine[]
  formats: readonly ExportFormat[]
}) {
  return (
    <>
      <CopyButton value={summaryText(summary)} label="summary" variant="outline">
        Copy summary
      </CopyButton>
      <ExportMenu name={name.replace(/[^\w.-]+/g, "-").toLowerCase()} formats={formats} />
    </>
  )
}

export function OutLinks({ links }: { links: readonly [label: string, href: string][] }) {
  return (
    <p className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      Open in
      {links.map(([label, href]) => (
        <a
          key={label}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-link inline-flex min-h-6 items-center gap-1 underline-offset-4 hover:underline"
        >
          {label}
          <ExternalLink className="size-3" aria-hidden="true" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      ))}
    </p>
  )
}

// a colour never stands alone: the dot repeats what the words beside it say
export function State({
  tone,
  children,
}: {
  tone: "good" | "bad" | "neutral"
  children: ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        aria-hidden="true"
        className={cn(
          "size-2 shrink-0 rounded-full",
          tone === "good" && "bg-success",
          tone === "bad" && "bg-destructive",
          tone === "neutral" && "bg-muted-foreground"
        )}
      />
      {children}
    </span>
  )
}

// the first few rows, and a button for the rest
export function useMore<T>(items: readonly T[], first: number) {
  const [all, setAll] = useState(false)
  const button =
    items.length > first ? (
      <Button type="button" variant="outline" size="sm" onClick={() => setAll((value) => !value)}>
        {all ? `Show the first ${first}` : `Show all ${items.length.toLocaleString("en")}`}
      </Button>
    ) : null
  return { shown: all ? items : items.slice(0, first), button }
}
