import { SPF_LOOKUP_LIMIT } from "@/lib/email/spf"
import { cn } from "@/lib/utils"

// ten slots, one per lookup a receiver is willing to make
export function LookupBudget({ used, atLeast = false }: { used: number; atLeast?: boolean }) {
  const over = used > SPF_LOOKUP_LIMIT
  const text = `${atLeast ? "At least " : ""}${used} of ${SPF_LOOKUP_LIMIT} DNS lookups`
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div className="flex gap-1" aria-hidden="true">
        {Array.from({ length: Math.max(SPF_LOOKUP_LIMIT, Math.min(used, 24)) }, (_, slot) => (
          <span
            key={slot}
            className={cn(
              "h-4 w-2 rounded-[2px] border",
              slot < used &&
                (slot >= SPF_LOOKUP_LIMIT ? "border-destructive bg-destructive" : "bg-foreground"),
              slot < used && slot < SPF_LOOKUP_LIMIT && "border-foreground"
            )}
          />
        ))}
      </div>
      <span className="tabular text-sm font-medium">
        {text}
        {over && ", over the limit"}
      </span>
    </div>
  )
}
