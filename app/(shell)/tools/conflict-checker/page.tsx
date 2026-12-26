import { ToolShell } from "@/components/tool-shell"
import { ConflictChecker } from "@/components/tools/conflict-checker"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("conflict-checker")

export default function Page() {
  return (
    <ToolShell slug="conflict-checker">
      <ConflictChecker />
    </ToolShell>
  )
}
