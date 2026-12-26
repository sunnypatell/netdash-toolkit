import type { ReactNode } from "react"
import { AlertCircle, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { describeNetError } from "@/lib/net/request"
import { cn } from "@/lib/utils"

export function RunError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { title, detail } = describeNetError(error)
  return (
    <div
      role="alert"
      className="border-destructive bg-destructive-surface flex flex-wrap items-start gap-3 rounded-lg border px-4 py-3 text-sm"
    >
      <AlertCircle className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground mt-0.5 text-pretty">{detail}</p>
      </div>
      {onRetry && (
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          <RotateCcw aria-hidden="true" />
          Try again
        </Button>
      )}
    </div>
  )
}

// what will appear here, before anything has run
export function EmptyResult({ children }: { children: ReactNode }) {
  return (
    <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm text-pretty">
      {children}
    </p>
  )
}

// reserves the space the answer will take, so nothing jumps when it lands
export function LoadingRows({ rows = 4, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" className="space-y-2">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, row) => (
        <div
          key={row}
          aria-hidden="true"
          className={cn("bg-muted h-7 animate-pulse rounded", row % 3 === 2 && "w-4/5")}
        />
      ))}
    </div>
  )
}
