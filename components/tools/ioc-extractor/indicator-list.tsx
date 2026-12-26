"use client"

import { memo, useMemo, useState, type ReactNode } from "react"
import { AppLink } from "@/components/app-link"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { defangValue, type Indicator } from "@/lib/ioc"
import { cn } from "@/lib/utils"
import { pageOf, pivotsOf } from "./pivots"

const LINK =
  "text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"

function Go({
  href,
  label,
  className,
  children,
}: {
  href: string
  label: string
  className?: string
  children: ReactNode
}) {
  if (href.startsWith("/")) {
    return (
      <AppLink href={href} aria-label={label} className={cn(LINK, className)}>
        {children}
      </AppLink>
    )
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={`${label} (opens in a new tab)`}
      className={cn(LINK, className)}
    >
      {children}
    </a>
  )
}

function details(item: Indicator): string {
  return [
    item.noise,
    item.scope,
    item.ports.length > 0 && `port ${item.ports.join(", ")}`,
    ...item.notes,
  ]
    .filter(Boolean)
    .join(" · ")
}

const Row = memo(function Row({ item, defang }: { item: Indicator; defang: boolean }) {
  const shown = defang ? defangValue(item.type, item.value) : item.value
  // a private address or a file name has no page anywhere
  const open = !item.scope && !item.noise
  const page = open || item.type === "attack" ? pageOf(item) : null
  const about = details(item)
  return (
    <li className="flex items-start gap-x-3 py-1">
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-4 gap-y-0.5 py-1">
        <div className="max-w-full min-w-0 flex-1 basis-64">
          {page ? (
            <Go href={page} label={shown} className="font-mono text-sm break-all">
              {shown}
            </Go>
          ) : (
            <span className="font-mono text-sm break-all">{shown}</span>
          )}
          {about && <span className="text-muted-foreground block text-xs">{about}</span>}
        </div>
        {open && (
          <span className="flex flex-wrap gap-x-3 text-xs">
            {pivotsOf(item).map((pivot) => (
              <Go
                key={pivot.label}
                href={pivot.href}
                label={`${pivot.label}: ${shown}`}
                className="inline-flex min-h-6 items-center"
              >
                {pivot.label}
              </Go>
            ))}
          </span>
        )}
      </div>
      <span className="text-muted-foreground tabular w-14 shrink-0 pt-2 text-right font-mono text-xs">
        {item.count.toLocaleString("en-US")}
        <span aria-hidden="true">×</span>
        <span className="sr-only"> {item.count === 1 ? "time" : "times"}</span>
      </span>
      <CopyButton value={shown} label={shown} className="shrink-0" />
    </li>
  )
})

const FIRST = 50
const MORE = 500

export const IndicatorList = memo(function IndicatorList({
  id,
  title,
  description,
  items,
  defang,
}: {
  id: string
  title: string
  description?: string
  items: readonly Indicator[]
  defang: boolean
}) {
  const [limit, setLimit] = useState(FIRST)
  const all = useMemo(
    () =>
      items.map((item) => (defang ? defangValue(item.type, item.value) : item.value)).join("\n"),
    [items, defang]
  )
  const left = items.length - limit
  return (
    <section
      id={id}
      aria-label={title}
      className="grid scroll-mt-20 gap-x-8 border-t pt-2 lg:grid-cols-[14rem_minmax(0,1fr)]"
    >
      <div className="lg:sticky lg:top-2 lg:self-start">
        <div className="flex min-h-9 items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            {title}{" "}
            <span className="text-muted-foreground tabular font-normal">
              {items.length.toLocaleString("en-US")}
            </span>
          </h2>
          {items.length > 1 && <CopyButton value={all} label={`all ${title}`} />}
        </div>
        {description && (
          <p className="text-muted-foreground pb-2 text-xs text-pretty">{description}</p>
        )}
      </div>
      <div className="min-w-0 space-y-3">
        <ul className="divide-y">
          {items.slice(0, limit).map((item) => (
            <Row key={`${item.type} ${item.value}`} item={item} defang={defang} />
          ))}
        </ul>
        {left > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mb-3"
            onClick={() => setLimit((current) => current + MORE)}
          >
            Show {Math.min(left, MORE).toLocaleString("en-US")} more of{" "}
            {left.toLocaleString("en-US")}
          </Button>
        )}
      </div>
    </section>
  )
})
