import type { ReactNode } from "react"
import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { downloadTextFile } from "@/lib/download"
import { cn } from "@/lib/utils"

// more than this on the page helps nobody and slows it down
export const PREVIEW = 4_000

export interface LongText {
  // enough of the start to show
  head: string
  length: number
  all: () => string
}

export interface OutputRow {
  label: string
  value: string | LongText
  note?: ReactNode
  // offers the whole value as a file of this name once it is too long to show
  file?: string
}

const sizeOf = (value: string | LongText) => value.length

const Cut = ({ length }: { length: number }) => (
  <span className="text-muted-foreground mt-1 block text-xs">
    The first {PREVIEW.toLocaleString("en-US")} of {length.toLocaleString("en-US")} characters. Copy
    takes all of them.
  </span>
)

// long text is cut on the page; copying always takes all of it
export function Preview({ value, className }: { value: string | LongText; className?: string }) {
  const head = typeof value === "string" ? value : value.head
  return (
    <>
      <span
        className={cn(
          "block font-mono text-[0.8125rem] leading-5 break-all whitespace-pre-wrap",
          className
        )}
      >
        {head.slice(0, PREVIEW)}
      </span>
      {sizeOf(value) > PREVIEW && <Cut length={sizeOf(value)} />}
    </>
  )
}

export function OutputRows({ rows }: { rows: readonly OutputRow[] }) {
  return (
    <dl className="divide-y">
      {rows.map(({ label, value, note, file }) => {
        const all = typeof value === "string" ? value : value.all
        return (
          <div
            key={label}
            className="grid grid-cols-1 gap-x-4 py-1.5 sm:grid-cols-[9rem_1fr] sm:items-start"
          >
            <dt className="text-sm font-medium sm:py-2">{label}</dt>
            <dd className="flex min-w-0 items-start justify-between gap-3">
              <div className="scrollbar-slim max-h-48 min-w-0 overflow-y-auto py-2">
                <Preview value={value} />
                {note && <span className="text-muted-foreground block text-xs">{note}</span>}
              </div>
              <span className="flex shrink-0 items-center">
                {file && sizeOf(value) > PREVIEW && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Download ${label}`}
                    onClick={() => downloadTextFile(typeof all === "string" ? all : all(), file)}
                  >
                    <Download aria-hidden="true" />
                  </Button>
                )}
                <CopyButton value={all} label={label} />
              </span>
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
