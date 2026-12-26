import { ToolShell } from "@/components/tool-shell"
import { IPConverter } from "@/components/tools/ip-converter"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("ip-converter")

export default function Page() {
  return (
    <ToolShell slug="ip-converter">
      <IPConverter />
    </ToolShell>
  )
}
