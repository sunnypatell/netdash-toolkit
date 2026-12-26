import { ToolShell } from "@/components/tool-shell"
import { Lookup } from "@/components/tools/lookup"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("lookup")

export default function Page() {
  return (
    <ToolShell slug="lookup">
      <Lookup />
    </ToolShell>
  )
}
