"use client"

import { useEffect, useId, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

interface PagerProps {
  // what is being paged through, for example "Addresses"
  label: string
  // counted from zero; bigint, because an ipv6 /64 has more pages than a number can hold
  page: bigint
  pages: bigint
  onChange: (page: bigint) => void
}

export function Pager({ label, page, pages, onChange }: PagerProps) {
  const id = useId()
  const [draft, setDraft] = useState(String(page + 1n))
  useEffect(() => setDraft(String(page + 1n)), [page])

  if (pages <= 1n) return null

  const jump = () => {
    const digits = draft.replace(/\D/g, "")
    if (!digits) return setDraft(String(page + 1n))
    const wanted = BigInt(digits)
    const next = wanted < 1n ? 1n : wanted > pages ? pages : wanted
    setDraft(String(next))
    onChange(next - 1n)
  }

  return (
    <nav aria-label={`${label} pages`} className="flex flex-wrap items-center gap-2 text-sm">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label="Previous page"
        disabled={page === 0n}
        onClick={() => onChange(page - 1n)}
      >
        <ChevronLeft aria-hidden="true" />
      </Button>
      <label htmlFor={id}>Page</label>
      <Input
        id={id}
        inputMode="numeric"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={jump}
        onKeyDown={(event) => {
          if (event.key === "Enter") jump()
        }}
        // wide enough for the number it holds, up to a point
        style={{ width: `${Math.min(Math.max(draft.length, 3), 20) + 4}ch` }}
        className="max-w-48 text-center font-mono"
      />
      <span className="text-muted-foreground tabular break-all">
        of {pages.toLocaleString("en-US")}
      </span>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label="Next page"
        disabled={page >= pages - 1n}
        onClick={() => onChange(page + 1n)}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
    </nav>
  )
}
