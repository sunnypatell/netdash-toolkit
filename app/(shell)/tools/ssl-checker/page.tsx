import { ToolShell } from "@/components/tool-shell"
import { SSLChecker } from "@/components/tools/ssl-checker"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("ssl-checker")

export default function Page() {
  return (
    <ToolShell slug="ssl-checker">
      <SSLChecker />
    </ToolShell>
  )
}
