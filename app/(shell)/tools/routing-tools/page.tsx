import { ToolShell } from "@/components/tool-shell"
import { RoutingTools } from "@/components/tools/routing-tools"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("routing-tools")

export default function Page() {
  return (
    <ToolShell slug="routing-tools">
      <RoutingTools />
    </ToolShell>
  )
}
