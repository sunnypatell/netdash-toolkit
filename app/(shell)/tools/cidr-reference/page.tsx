import { ToolShell } from "@/components/tool-shell"
import { CIDRReference } from "@/components/tools/cidr-reference"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("cidr-reference")

export default function Page() {
  return (
    <ToolShell slug="cidr-reference">
      <CIDRReference />
    </ToolShell>
  )
}
