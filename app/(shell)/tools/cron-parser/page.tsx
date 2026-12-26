import { ToolShell } from "@/components/tool-shell"
import { CronParser } from "@/components/tools/cron-parser"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("cron-parser")

export default function Page() {
  return (
    <ToolShell slug="cron-parser">
      <CronParser />
    </ToolShell>
  )
}
