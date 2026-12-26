import { ToolShell } from "@/components/tool-shell"
import { EmailHeaderAnalyzer } from "@/components/tools/email-header-analyzer"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("email-header-analyzer")

export default function Page() {
  return (
    <ToolShell slug="email-header-analyzer">
      <EmailHeaderAnalyzer />
    </ToolShell>
  )
}
