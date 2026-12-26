import { useEffect, useState } from "react"
import { ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import type { TreePage, TreeRow } from "@/lib/json-document"
import { cn } from "@/lib/utils"
import type { ReadRows } from "./use-json"

const PAGE = 100

interface TreeProps {
  rows: ReadRows
  // where this level hangs; empty for the top
  at?: number[]
  label: string
}

const EMPTY: number[] = []

// one level at a time: a million values cost nothing until somebody opens them
export function JsonTree({ rows, at = EMPTY, label }: TreeProps) {
  const [page, setPage] = useState<TreePage | null>(null)

  useEffect(() => {
    let current = true
    void rows(at, 0, PAGE).then((first) => {
      if (current) setPage(first)
    })
    return () => {
      current = false
    }
  }, [rows, at])

  if (!page) return null
  const more = async () => {
    const next = await rows(at, page.rows.length, PAGE)
    setPage({ rows: [...page.rows, ...next.rows], total: next.total })
  }
  const left = page.total - page.rows.length

  return (
    <ul aria-label={label} className={cn(at.length > 0 && "border-l pl-3 sm:pl-4")}>
      {page.rows.map((row) => (
        <Branch key={row.at.join(".")} row={row} rows={rows} />
      ))}
      {left > 0 && (
        <li>
          <Button type="button" variant="ghost" size="sm" onClick={() => void more()}>
            Show {Math.min(left, PAGE)} more of {left.toLocaleString("en-US")}
          </Button>
        </li>
      )}
      {page.total === 0 && <li className="text-muted-foreground py-1 text-sm">Empty</li>}
    </ul>
  )
}

function Branch({ row, rows }: { row: TreeRow; rows: ReadRows }) {
  const [open, setOpen] = useState(false)
  const holds = row.kind === "object" || row.kind === "array"
  const name = <span className="font-medium">{row.key}</span>
  return (
    <li>
      <div className="flex min-h-9 items-center gap-1 font-mono text-[0.8125rem] sm:min-h-8">
        {holds ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="focus-visible:ring-ring flex min-h-9 min-w-0 flex-1 items-center gap-1 rounded-sm text-left outline-none focus-visible:ring-2 sm:min-h-8"
          >
            <ChevronRight
              className={cn(
                "text-muted-foreground size-4 shrink-0 transition-transform",
                open && "rotate-90"
              )}
              aria-hidden="true"
            />
            <span className="min-w-0 break-all">
              {row.key !== null && <>{name} </>}
              <span className="text-muted-foreground">
                {row.kind === "object" ? "object, " : "list, "}
                {row.size.toLocaleString("en-US")}
              </span>
            </span>
          </button>
        ) : (
          <span className="min-w-0 flex-1 pl-5 break-all">
            {row.key !== null && <>{name}: </>}
            {row.text}
          </span>
        )}
        <CopyButton value={row.path} label={`path ${row.path}`} />
      </div>
      {holds && open && (
        <div className="pl-2">
          <JsonTree rows={rows} at={row.at} label={row.path} />
        </div>
      )}
    </li>
  )
}
