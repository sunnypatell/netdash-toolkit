import { ToolShell } from "@/components/tool-shell"
import { VLANManager } from "@/components/tools/vlan-manager"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("vlan-manager")

export default function Page() {
  return (
    <ToolShell slug="vlan-manager">
      <VLANManager />
    </ToolShell>
  )
}
