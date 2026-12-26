import { ToolShell } from "@/components/tool-shell"
import { LoremGenerator } from "@/components/tools/lorem-generator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("lorem-generator")

export default function Page() {
  return (
    <ToolShell slug="lorem-generator">
      <LoremGenerator />
    </ToolShell>
  )
}
