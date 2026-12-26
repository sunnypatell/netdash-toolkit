import { ToolShell } from "@/components/tool-shell"
import { UptimeCalculator } from "@/components/tools/uptime-calculator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("uptime-calculator")

export default function Page() {
  return (
    <ToolShell slug="uptime-calculator">
      <UptimeCalculator />
    </ToolShell>
  )
}
