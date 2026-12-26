import { ToolShell } from "@/components/tool-shell"
import { URLEncoder } from "@/components/tools/url-encoder"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("url-encoder")

export default function Page() {
  return (
    <ToolShell slug="url-encoder">
      <URLEncoder />
    </ToolShell>
  )
}
