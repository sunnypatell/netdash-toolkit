import { ToolShell } from "@/components/tool-shell"
import { RegexTester } from "@/components/tools/regex-tester"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("regex-tester")

export default function Page() {
  return (
    <ToolShell slug="regex-tester">
      <RegexTester />
    </ToolShell>
  )
}
