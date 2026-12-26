import { ToolShell } from "@/components/tool-shell"
import { BlocklistCheck } from "@/components/tools/blocklist-check"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("blocklist-check")

export default function Page() {
  return (
    <ToolShell slug="blocklist-check">
      <BlocklistCheck />
    </ToolShell>
  )
}
