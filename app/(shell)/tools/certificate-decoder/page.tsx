import { ToolShell } from "@/components/tool-shell"
import { CertificateDecoder } from "@/components/tools/certificate-decoder"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("certificate-decoder")

export default function Page() {
  return (
    <ToolShell slug="certificate-decoder">
      <CertificateDecoder />
    </ToolShell>
  )
}
