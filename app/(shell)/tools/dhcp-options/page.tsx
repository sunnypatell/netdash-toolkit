import { ToolShell } from "@/components/tool-shell"
import { DHCPOptions } from "@/components/tools/dhcp-options"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("dhcp-options")

export default function Page() {
  return (
    <ToolShell slug="dhcp-options">
      <DHCPOptions />
    </ToolShell>
  )
}
