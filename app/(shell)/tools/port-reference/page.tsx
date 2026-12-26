import { ToolShell } from "@/components/tool-shell"
import { PortReference } from "@/components/tools/port-reference"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("port-reference")

export default function Page() {
  return (
    <ToolShell slug="port-reference">
      <PortReference />
    </ToolShell>
  )
}
