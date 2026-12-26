import { ToolShell } from "@/components/tool-shell"
import { OUILookup } from "@/components/tools/oui-lookup"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("oui-lookup")

export default function Page() {
  return (
    <ToolShell slug="oui-lookup">
      <OUILookup />
    </ToolShell>
  )
}
