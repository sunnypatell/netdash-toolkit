import { ToolShell } from "@/components/tool-shell"
import { JWTDecoder } from "@/components/tools/jwt-decoder"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("jwt-decoder")

export default function Page() {
  return (
    <ToolShell slug="jwt-decoder">
      <JWTDecoder />
    </ToolShell>
  )
}
