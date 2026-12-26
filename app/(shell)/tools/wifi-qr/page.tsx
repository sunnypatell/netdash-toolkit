import { ToolShell } from "@/components/tool-shell"
import { WifiQRGenerator } from "@/components/tools/wifi-qr"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("wifi-qr")

export default function Page() {
  return (
    <ToolShell slug="wifi-qr">
      <WifiQRGenerator />
    </ToolShell>
  )
}
