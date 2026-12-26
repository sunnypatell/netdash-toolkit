import { ToolShell } from "@/components/tool-shell"
import { DNSPropagation } from "@/components/tools/dns-propagation"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("dns-propagation")

export default function Page() {
  return (
    <ToolShell slug="dns-propagation">
      <DNSPropagation />
    </ToolShell>
  )
}
