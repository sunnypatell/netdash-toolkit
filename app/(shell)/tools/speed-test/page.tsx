import { ToolShell } from "@/components/tool-shell"
import { SpeedTest } from "@/components/tools/speed-test"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("speed-test")

export default function Page() {
  return (
    <ToolShell slug="speed-test">
      <SpeedTest />
    </ToolShell>
  )
}
