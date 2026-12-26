import { ToolShell } from "@/components/tool-shell"
import { BandwidthCalculator } from "@/components/tools/bandwidth-calculator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("bandwidth-calculator")

export default function Page() {
  return (
    <ToolShell slug="bandwidth-calculator">
      <BandwidthCalculator />
    </ToolShell>
  )
}
