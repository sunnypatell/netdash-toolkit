import { ToolShell } from "@/components/tool-shell"
import { NetworkCalculator } from "@/components/tools/network-calculator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("network-calculator")

export default function Page() {
  return (
    <ToolShell slug="network-calculator">
      <NetworkCalculator />
    </ToolShell>
  )
}
