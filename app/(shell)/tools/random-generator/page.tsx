import { ToolShell } from "@/components/tool-shell"
import { RandomGenerator } from "@/components/tools/random-generator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("random-generator")

export default function Page() {
  return (
    <ToolShell slug="random-generator">
      <RandomGenerator />
    </ToolShell>
  )
}
