import { ToolShell } from "@/components/tool-shell"
import { MACFormatter } from "@/components/tools/mac-formatter"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("mac-formatter")

export default function Page() {
  return (
    <ToolShell slug="mac-formatter">
      <MACFormatter />
    </ToolShell>
  )
}
