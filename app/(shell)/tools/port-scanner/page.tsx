import { ToolShell } from "@/components/tool-shell"
import { PortScanner } from "@/components/tools/port-scanner"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("port-scanner")

export default function Page() {
  return (
    <ToolShell slug="port-scanner">
      <PortScanner />
    </ToolShell>
  )
}
