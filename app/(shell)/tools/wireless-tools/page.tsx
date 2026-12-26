import { ToolShell } from "@/components/tool-shell"
import { WirelessTools } from "@/components/tools/wireless-tools"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("wireless-tools")

export default function Page() {
  return (
    <ToolShell slug="wireless-tools">
      <WirelessTools />
    </ToolShell>
  )
}
