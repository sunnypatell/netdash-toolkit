import { ToolShell } from "@/components/tool-shell"
import { HashGenerator } from "@/components/tools/hash-generator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("hash-generator")

export default function Page() {
  return (
    <ToolShell slug="hash-generator">
      <HashGenerator />
    </ToolShell>
  )
}
