import { ToolShell } from "@/components/tool-shell"
import { ReferenceHub } from "@/components/tools/reference-hub"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("reference-hub")

export default function Page() {
  return (
    <ToolShell slug="reference-hub">
      <ReferenceHub />
    </ToolShell>
  )
}
