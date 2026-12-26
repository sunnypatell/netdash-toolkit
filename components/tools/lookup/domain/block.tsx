import type { ReactNode } from "react"
import { AppLink } from "@/components/app-link"
import { Section } from "@/components/net/section"
import { Button } from "@/components/ui/button"
import { describeNetError } from "@/lib/net/request"
import type { Source } from "./use-source"

export function ToolLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <AppLink
      href={href}
      className="text-link focus-visible:ring-ring inline-flex min-h-6 items-center rounded-sm text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
    >
      {children}
    </AppLink>
  )
}

export function Links({ children }: { children: ReactNode }) {
  return children && <span className="flex flex-wrap gap-x-4">{children}</span>
}

function Waiting({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="space-y-2">
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="bg-muted h-6 animate-pulse rounded last:w-3/4" />
      ))}
    </div>
  )
}

function Failure({ from, error, onRetry }: { from: string; error: unknown; onRetry: () => void }) {
  const { title, detail } = describeNetError(error)
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 text-sm">
      <p className="min-w-0 flex-1 basis-60 text-pretty">
        <span className="font-medium">Could not check with {from}.</span>{" "}
        <span className="text-muted-foreground">
          {title}. {detail}
        </span>
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={onRetry}
        aria-label={`Try again with ${from}`}
      >
        Try again
      </Button>
    </div>
  )
}

// waits for one source and says so when that source fails
export function Part<T>({
  from,
  source,
  rows,
  children,
}: {
  // the service, as it should be named when it fails
  from: string
  source: Source<T>
  rows?: number
  children: (data: T) => ReactNode
}) {
  return (
    <div aria-busy={source.status === "loading"} className="space-y-3 text-sm">
      {source.status === "loading" ? (
        <Waiting rows={rows} />
      ) : source.status === "failed" ? (
        <Failure from={from} error={source.error} onRetry={source.retry} />
      ) : (
        children(source.data)
      )}
    </div>
  )
}

// a section with a single source
export function Block<T>({
  title,
  links,
  ...part
}: Parameters<typeof Part<T>>[0] & {
  title: string
  links?: ReactNode
}) {
  return (
    <Section title={title} aside={<Links>{links}</Links>}>
      <Part {...part} />
    </Section>
  )
}
