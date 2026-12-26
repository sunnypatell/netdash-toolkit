import { ToolShell } from "@/components/tool-shell"
import { Base64Encoder } from "@/components/tools/base64-encoder"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("base64-encoder")

export default function Page() {
  return (
    <ToolShell slug="base64-encoder">
      <Base64Encoder />
    </ToolShell>
  )
}
