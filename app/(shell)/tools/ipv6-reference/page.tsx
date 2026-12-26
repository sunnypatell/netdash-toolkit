import { ToolShell } from "@/components/tool-shell"
import { IPv6Reference } from "@/components/tools/ipv6-reference"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("ipv6-reference")

export default function Page() {
  return (
    <ToolShell slug="ipv6-reference">
      <IPv6Reference />
    </ToolShell>
  )
}
