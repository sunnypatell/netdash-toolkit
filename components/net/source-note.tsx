import type { ReactNode } from "react"
import { ExternalLink } from "lucide-react"
import { cn } from "@/lib/utils"

interface SourceNoteProps {
  // who answered: "RIPEstat", "Certspotter"
  source: string
  href?: string
  // epoch ms of the answer, so nobody mistakes a cached fact for a live one
  at?: number
  children?: ReactNode
  className?: string
}

const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" })

export function SourceNote({ source, href, at, children, className }: SourceNoteProps) {
  return (
    <p className={cn("text-muted-foreground text-xs text-pretty", className)}>
      Source:{" "}
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-link inline-flex min-h-6 items-center gap-1 underline-offset-4 hover:underline"
        >
          {source}
          <ExternalLink className="size-3" aria-hidden="true" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      ) : (
        source
      )}
      {at !== undefined && <>, {time.format(at)}</>}.{children && <> {children}</>}
    </p>
  )
}
