import { ToolShell } from "@/components/tool-shell"
import { DataUnitConverter } from "@/components/tools/data-unit-converter"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("data-unit-converter")

export default function Page() {
  return (
    <ToolShell slug="data-unit-converter">
      <DataUnitConverter />
    </ToolShell>
  )
}
