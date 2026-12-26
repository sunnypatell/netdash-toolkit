import { ToolShell } from "@/components/tool-shell"
import { PingTraceroute } from "@/components/tools/ping-traceroute"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("ping-traceroute")

export default function Page() {
  return (
    <ToolShell slug="ping-traceroute">
      <PingTraceroute />
    </ToolShell>
  )
}
