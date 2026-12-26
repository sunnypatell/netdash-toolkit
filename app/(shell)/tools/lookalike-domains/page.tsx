import { ToolShell } from "@/components/tool-shell"
import { LookalikeDomains } from "@/components/tools/lookalike-domains"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("lookalike-domains")

export default function Page() {
  return (
    <ToolShell slug="lookalike-domains">
      <LookalikeDomains />
    </ToolShell>
  )
}
