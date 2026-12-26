import { ToolShell } from "@/components/tool-shell"
import { VLSMPlanner } from "@/components/tools/vlsm-planner"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("vlsm-planner")

export default function Page() {
  return (
    <ToolShell slug="vlsm-planner">
      <VLSMPlanner />
    </ToolShell>
  )
}
