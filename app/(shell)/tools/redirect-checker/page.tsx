import { ToolShell } from "@/components/tool-shell"
import { RedirectChecker } from "@/components/tools/redirect-checker"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("redirect-checker")

export default function Page() {
  return (
    <ToolShell slug="redirect-checker">
      <RedirectChecker />
    </ToolShell>
  )
}
