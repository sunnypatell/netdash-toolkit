import { ToolShell } from "@/components/tool-shell"
import { ProtocolReference } from "@/components/tools/protocol-reference"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("protocol-reference")

export default function Page() {
  return (
    <ToolShell slug="protocol-reference">
      <ProtocolReference />
    </ToolShell>
  )
}
