import type { ReactNode } from "react"
import { AppLink } from "@/components/app-link"
import { lookupHref } from "@/lib/net/target"
import { cn } from "@/lib/utils"

// any address, name, prefix or asn in a result opens its own lookup
export function Entity({
  value,
  children,
  className,
}: {
  value: string
  children?: ReactNode
  className?: string
}) {
  return (
    <AppLink
      href={lookupHref(value)}
      className={cn(
        "text-link focus-visible:ring-ring rounded-sm font-mono break-all underline-offset-4 outline-none hover:underline focus-visible:ring-2",
        className
      )}
    >
      {children ?? value}
    </AppLink>
  )
}
