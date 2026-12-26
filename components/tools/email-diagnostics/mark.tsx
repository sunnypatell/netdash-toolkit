import {
  CheckCircle2,
  CircleHelp,
  Info,
  Lightbulb,
  OctagonAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react"
import { SEVERITY_LABEL, type Severity } from "@/lib/findings"
import { cn } from "@/lib/utils"

const MARKS: Record<Severity, { icon: LucideIcon; tone: string }> = {
  broken: { icon: OctagonAlert, tone: "text-destructive" },
  risk: { icon: TriangleAlert, tone: "text-warning" },
  improve: { icon: Lightbulb, tone: "text-info" },
  unknown: { icon: CircleHelp, tone: "text-muted-foreground" },
  info: { icon: Info, tone: "text-muted-foreground" },
  ok: { icon: CheckCircle2, tone: "text-success" },
}

interface MarkProps {
  severity: Severity
  icon?: LucideIcon
  className?: string
}

export function Mark({ severity, icon, className }: MarkProps) {
  const { tone } = MARKS[severity]
  const Icon = icon ?? MARKS[severity].icon
  return (
    <>
      <Icon className={cn("size-4 shrink-0", tone, className)} aria-hidden="true" />
      <span className="sr-only">{SEVERITY_LABEL[severity]}: </span>
    </>
  )
}
