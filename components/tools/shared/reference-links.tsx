import { ExternalLink } from "lucide-react"
import { AppLink } from "@/components/app-link"
import type { ReferenceLink } from "@/lib/reference/entry"
import { cn } from "@/lib/utils"

const style =
  "text-link focus-visible:ring-ring inline-flex min-h-6 items-center gap-1 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"

export function ToolLink({ link, className }: { link: ReferenceLink; className?: string }) {
  return (
    <AppLink href={link.href} className={cn(style, className)}>
      {link.label}
    </AppLink>
  )
}

export function SourceLink({ link, className }: { link: ReferenceLink; className?: string }) {
  return (
    <a href={link.href} target="_blank" rel="noopener noreferrer" className={cn(style, className)}>
      {link.label}
      <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  )
}
