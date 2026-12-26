import { ToolShell } from "@/components/tool-shell"
import { SubdomainFinder } from "@/components/tools/subdomain-finder"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("subdomain-finder")

export default function Page() {
  return (
    <ToolShell slug="subdomain-finder">
      <SubdomainFinder />
    </ToolShell>
  )
}
