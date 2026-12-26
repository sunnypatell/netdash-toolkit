import { ToolShell } from "@/components/tool-shell"
import { ACLGenerator } from "@/components/tools/acl-generator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("acl-generator")

export default function Page() {
  return (
    <ToolShell slug="acl-generator">
      <ACLGenerator />
    </ToolShell>
  )
}
