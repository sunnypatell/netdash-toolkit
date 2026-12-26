import { ToolShell } from "@/components/tool-shell"
import { SubnetMaskConverter } from "@/components/tools/subnet-mask-converter"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("subnet-mask-converter")

export default function Page() {
  return (
    <ToolShell slug="subnet-mask-converter">
      <SubnetMaskConverter />
    </ToolShell>
  )
}
