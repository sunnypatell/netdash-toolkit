import { ToolShell } from "@/components/tool-shell"
import { WhoisLookup } from "@/components/tools/whois-lookup"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("whois-lookup")

export default function Page() {
  return (
    <ToolShell slug="whois-lookup">
      <WhoisLookup />
    </ToolShell>
  )
}
