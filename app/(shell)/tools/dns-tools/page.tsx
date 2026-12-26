import { ToolShell } from "@/components/tool-shell"
import { DNSTools } from "@/components/tools/dns-tools"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("dns-tools")

export default function Page() {
  return (
    <ToolShell slug="dns-tools">
      <DNSTools />
    </ToolShell>
  )
}
