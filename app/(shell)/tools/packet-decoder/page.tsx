import { ToolShell } from "@/components/tool-shell"
import { PacketDecoder } from "@/components/tools/packet-decoder"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("packet-decoder")

export default function Page() {
  return (
    <ToolShell slug="packet-decoder">
      <PacketDecoder />
    </ToolShell>
  )
}
