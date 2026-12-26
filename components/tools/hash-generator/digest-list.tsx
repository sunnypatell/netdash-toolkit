import { Check } from "lucide-react"
import { CopyButton } from "@/components/ui/copy-button"
import { formatDigest, type DigestFormat, type HashName } from "@/lib/hash"
import { cn } from "@/lib/utils"

export interface DigestRow {
  name: HashName
  // null while it is being worked out
  hex: string | null
  // what stands in for a digest that is not there
  waiting?: string
  note?: string
}

interface DigestListProps {
  rows: readonly DigestRow[]
  format: DigestFormat
  hmac: boolean
  // the algorithms whose digest is an expected one
  matches: readonly HashName[]
  // told apart when a page lists several files
  owner?: string
}

export function DigestList({ rows, format, hmac, matches, owner }: DigestListProps) {
  return (
    <dl className="divide-border divide-y">
      {rows.map((row) => {
        const label = hmac ? `HMAC ${row.name}` : row.name
        const value = row.hex && formatDigest(row.hex, format)
        return (
          <div
            key={row.name}
            className={cn(
              "grid grid-cols-1 gap-x-4 py-1 sm:grid-cols-[9rem_1fr] sm:items-center",
              matches.includes(row.name) && "border-l-success -ml-3 border-l-2 pl-2.5"
            )}
          >
            <dt className="text-sm font-medium">
              {label}
              {matches.includes(row.name) && (
                <span className="text-success ml-2 inline-flex items-center gap-1 text-xs sm:ml-0 sm:flex">
                  <Check className="size-3.5" aria-hidden="true" />
                  Matches
                </span>
              )}
            </dt>
            <dd className="flex min-h-9 min-w-0 items-center justify-between gap-3">
              <span className="min-w-0">
                {value ? (
                  <span className="block font-mono text-[0.8125rem] leading-5 break-all">
                    {value}
                  </span>
                ) : (
                  <span className="text-muted-foreground text-sm">{row.waiting}</span>
                )}
                {row.note && (
                  <span className="text-muted-foreground block text-xs">{row.note}</span>
                )}
              </span>
              {value && <CopyButton value={value} label={owner ? `${label} of ${owner}` : label} />}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
