import { ToolShell } from "@/components/tool-shell"
import { CableCalculator } from "@/components/tools/cable-calculator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("cable-calculator")

export default function Page() {
  return (
    <ToolShell slug="cable-calculator">
      <CableCalculator />
    </ToolShell>
  )
}
