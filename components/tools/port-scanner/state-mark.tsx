import { STATE_LABEL, type PortState } from "@/lib/port-probe"
import { cn } from "@/lib/utils"

const SHAPE: Record<PortState, string> = {
  open: "border-success bg-success",
  closed: "border-destructive",
  filtered: "border-warning border-dashed",
  unreachable: "border-warning border-dashed",
  unknown: "border-muted-foreground border-dotted",
}

// filled, ring, dashed ring: the state reads without its colour
export function StateMark({ state, label }: { state: PortState; label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span
        aria-hidden="true"
        className={cn("size-2.5 shrink-0 rounded-full border-2", SHAPE[state])}
      />
      {label ?? STATE_LABEL[state]}
    </span>
  )
}
