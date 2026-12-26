import { ToolShell } from "@/components/tool-shell"
import { SubnetCalculator } from "@/components/tools/subnet-calculator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("subnet-calculator")

export default function Page() {
  return (
    <ToolShell slug="subnet-calculator">
      <SubnetCalculator />
    </ToolShell>
  )
}
