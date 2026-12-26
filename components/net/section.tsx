import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

interface SectionProps {
  title: string
  // one line on the right of the heading: a link, a count, a copy button
  aside?: ReactNode
  description?: ReactNode
  children: ReactNode
  className?: string
  id?: string
}

// a heading and a rule, not a box: results sit on the page, and only one surface is ever nested
export function Section({ title, aside, description, children, className, id }: SectionProps) {
  return (
    <section className={cn("min-w-0 space-y-3", className)} id={id} aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b pb-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {aside && <div className="text-muted-foreground text-sm">{aside}</div>}
      </div>
      {description && (
        <p className="text-muted-foreground max-w-3xl text-sm text-pretty">{description}</p>
      )}
      {children}
    </section>
  )
}

export interface Fact {
  label: string
  value: ReactNode
  // machine values keep fixed-width figures
  mono?: boolean
}

// label over value, in as many columns as fit
export function Facts({ items, className }: { items: readonly Fact[]; className?: string }) {
  if (items.length === 0) return null
  return (
    <dl
      className={cn(
        "grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-x-6 gap-y-3",
        className
      )}
    >
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-muted-foreground text-xs">{item.label}</dt>
          <dd
            className={cn(
              "mt-0.5 text-sm font-medium break-words",
              item.mono && "tabular font-mono"
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
