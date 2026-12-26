import { ToolShell } from "@/components/tool-shell"
import { DNSRecordBuilder } from "@/components/tools/dns-record-builder"
import { toolMetadata } from "@/lib/tool-metadata"

export const metadata = toolMetadata("dns-record-builder")

export default function Page() {
  return (
    <ToolShell slug="dns-record-builder">
      <DNSRecordBuilder />
    </ToolShell>
  )
}
