import { ToolShell } from "@/components/tool-shell"
import { MyConnection } from "@/components/tools/my-connection"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("my-connection")

export default function Page() {
  return (
    <ToolShell slug="my-connection">
      <MyConnection />
    </ToolShell>
  )
}
