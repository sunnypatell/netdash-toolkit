import { ToolShell } from "@/components/tool-shell"
import { CIDRWorkbench } from "@/components/tools/cidr-workbench"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("cidr-workbench")

export default function Page() {
  return (
    <ToolShell slug="cidr-workbench">
      <CIDRWorkbench />
    </ToolShell>
  )
}
