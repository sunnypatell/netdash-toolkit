import { ToolShell } from "@/components/tool-shell"
import { IPEnumerator } from "@/components/tools/ip-enumerator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("ip-enumerator")

export default function Page() {
  return (
    <ToolShell slug="ip-enumerator">
      <IPEnumerator />
    </ToolShell>
  )
}
