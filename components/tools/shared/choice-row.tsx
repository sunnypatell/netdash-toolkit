"use client"

import { useEffect, useRef } from "react"
import { cn } from "@/lib/utils"

interface ChoiceRowProps<T extends string> {
  label: string
  options: readonly { value: T; label: string; count?: number }[]
  value: T
  onChange: (value: T) => void
}

// one choice of many: wraps on a wide screen, scrolls sideways on a phone
export function ChoiceRow<T extends string>({
  label,
  options,
  value,
  onChange,
}: ChoiceRowProps<T>) {
  const row = useRef<HTMLDivElement>(null)

  // scrollLeft, not scrollIntoView, which would move the page as well
  useEffect(() => {
    const picked = row.current?.querySelector<HTMLElement>("[aria-pressed=true]")
    if (!row.current || !picked) return
    row.current.scrollLeft = picked.offsetLeft - (row.current.clientWidth - picked.offsetWidth) / 2
  }, [value])

  return (
    <div
      ref={row}
      role="group"
      aria-label={label}
      className="scrollbar-slim relative -mx-1 flex gap-1.5 overflow-x-auto px-1 py-1 md:flex-wrap"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            "border-input focus-visible:ring-ring inline-flex h-11 shrink-0 items-center gap-1.5 rounded-md border px-3 text-sm whitespace-nowrap outline-none focus-visible:ring-2 md:h-8",
            option.value === value
              ? "bg-primary text-primary-foreground border-primary"
              : "hover:bg-muted"
          )}
        >
          {option.label}
          {option.count !== undefined && (
            <span className="tabular text-xs opacity-80">{option.count}</span>
          )}
        </button>
      ))}
    </div>
  )
}
