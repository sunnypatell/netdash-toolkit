import { ToolShell } from "@/components/tool-shell"
import { ColorConverter } from "@/components/tools/color-converter"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("color-converter")

export default function Page() {
  return (
    <ToolShell slug="color-converter">
      <ColorConverter />
    </ToolShell>
  )
}
