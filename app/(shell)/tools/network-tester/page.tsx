import { ToolShell } from "@/components/tool-shell"
import { NetworkTester } from "@/components/tools/network-tester"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("network-tester")

export default function Page() {
  return (
    <ToolShell slug="network-tester">
      <NetworkTester />
    </ToolShell>
  )
}
