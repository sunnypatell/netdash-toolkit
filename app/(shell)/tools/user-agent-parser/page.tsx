import { ToolShell } from "@/components/tool-shell"
import { UserAgentParser } from "@/components/tools/user-agent-parser"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("user-agent-parser")

export default function Page() {
  return (
    <ToolShell slug="user-agent-parser">
      <UserAgentParser />
    </ToolShell>
  )
}
