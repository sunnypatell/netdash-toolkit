import { ToolShell } from "@/components/tool-shell"
import { TimestampConverter } from "@/components/tools/timestamp-converter"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("timestamp-converter")

export default function Page() {
  return (
    <ToolShell slug="timestamp-converter">
      <TimestampConverter />
    </ToolShell>
  )
}
