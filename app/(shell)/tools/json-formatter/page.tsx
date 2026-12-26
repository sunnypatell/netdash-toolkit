import { ToolShell } from "@/components/tool-shell"
import { JSONFormatter } from "@/components/tools/json-formatter"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("json-formatter")

export default function Page() {
  return (
    <ToolShell slug="json-formatter">
      <JSONFormatter />
    </ToolShell>
  )
}
