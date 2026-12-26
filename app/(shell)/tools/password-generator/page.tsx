import { ToolShell } from "@/components/tool-shell"
import { PasswordGenerator } from "@/components/tools/password-generator"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("password-generator")

export default function Page() {
  return (
    <ToolShell slug="password-generator">
      <PasswordGenerator />
    </ToolShell>
  )
}
