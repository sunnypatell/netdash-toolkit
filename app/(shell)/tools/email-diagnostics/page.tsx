import { ToolShell } from "@/components/tool-shell"
import { EmailDiagnostics } from "@/components/tools/email-diagnostics"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("email-diagnostics")

export default function Page() {
  return (
    <ToolShell slug="email-diagnostics">
      <EmailDiagnostics />
    </ToolShell>
  )
}
