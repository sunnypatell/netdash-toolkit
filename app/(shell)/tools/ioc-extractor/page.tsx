import { ToolShell } from "@/components/tool-shell"
import { IOCExtractor } from "@/components/tools/ioc-extractor"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("ioc-extractor")

export default function Page() {
  return (
    <ToolShell slug="ioc-extractor">
      <IOCExtractor />
    </ToolShell>
  )
}
