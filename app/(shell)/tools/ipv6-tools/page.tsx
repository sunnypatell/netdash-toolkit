import { ToolShell } from "@/components/tool-shell"
import { IPv6Tools } from "@/components/tools/ipv6-tools"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("ipv6-tools")

export default function Page() {
  return (
    <ToolShell slug="ipv6-tools">
      <IPv6Tools />
    </ToolShell>
  )
}
