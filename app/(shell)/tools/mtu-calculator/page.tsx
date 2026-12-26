import { ToolShell } from "@/components/tool-shell"
import { MTUCalculator } from "@/components/tools/mtu-calculator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("mtu-calculator")

export default function Page() {
  return (
    <ToolShell slug="mtu-calculator">
      <MTUCalculator />
    </ToolShell>
  )
}
