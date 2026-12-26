import { ToolShell } from "@/components/tool-shell"
import { HTTPHeaders } from "@/components/tools/http-headers"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("http-headers")

export default function Page() {
  return (
    <ToolShell slug="http-headers">
      <HTTPHeaders />
    </ToolShell>
  )
}
