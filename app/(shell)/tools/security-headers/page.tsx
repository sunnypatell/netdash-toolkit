import { ToolShell } from "@/components/tool-shell"
import { SecurityHeaders } from "@/components/tools/security-headers"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("security-headers")

export default function Page() {
  return (
    <ToolShell slug="security-headers">
      <SecurityHeaders />
    </ToolShell>
  )
}
