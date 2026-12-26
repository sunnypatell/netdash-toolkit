import type { HttpExchange } from "@/lib/redirect-chain"
import { cn } from "@/lib/utils"

// one button per answer on the way, so the headers of a redirect stay within reach
export function AnswerPicker({
  hops,
  value,
  onChange,
}: {
  hops: readonly HttpExchange[]
  value: number
  onChange: (index: number) => void
}) {
  if (hops.length < 2) return null
  return (
    <div role="group" aria-label="Answers on the way" className="flex flex-col gap-1">
      {hops.map((hop, index) => (
        <button
          key={index}
          type="button"
          aria-pressed={index === value}
          onClick={() => onChange(index)}
          className={cn(
            "focus-visible:ring-ring flex min-h-10 min-w-0 items-baseline gap-3 rounded-md border px-3 py-2 text-left text-sm outline-none focus-visible:ring-2",
            index === value ? "border-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          <span className="tabular shrink-0 font-mono font-medium">
            {hop.block.status || "no status"}
          </span>
          <span className="min-w-0 font-mono text-xs break-all">
            {hop.url ?? `Answer ${index + 1}`}
          </span>
        </button>
      ))}
    </div>
  )
}
