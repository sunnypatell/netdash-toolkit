import { AppLink } from "@/components/app-link"
import { FindingList } from "@/components/net/findings"
import { CopyButton } from "@/components/ui/copy-button"
import type { EmailFinding, RecordFix } from "@/lib/email/findings"

const LINK =
  "text-link focus-visible:ring-ring inline-flex min-h-6 items-center rounded-sm text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"

function builderHref({ kind, domain, value }: RecordFix): string {
  const query = new URLSearchParams({ type: kind, domain: domain ?? "", value })
  return `/tools/dns-record-builder/?${query}`
}

// name and value apart, because that is how every dns panel asks for them
function RecordToPublish({ record }: { record: RecordFix }) {
  const rows = [
    { label: "Name", value: record.name },
    { label: "Value", value: record.value },
  ]
  return (
    <div className="mt-2 ml-7 space-y-1">
      <dl className="bg-muted rounded-md px-3 py-1">
        {rows.map(({ label, value }) => (
          <div key={label} className="flex items-start gap-3">
            <dt className="text-muted-foreground w-12 shrink-0 py-2.5 text-xs">{label}</dt>
            <dd className="flex min-w-0 flex-1 items-start gap-1">
              <code className="min-w-0 flex-1 py-2.5 font-mono text-xs wrap-anywhere">{value}</code>
              <CopyButton value={value} label={`${label.toLowerCase()} ${record.name}`} />
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground text-sm">
        Publish as {record.type}. {record.note}{" "}
        {record.domain && (
          <AppLink href={builderHref(record)} className={LINK}>
            Adjust it in the record builder
          </AppLink>
        )}
      </p>
    </div>
  )
}

export function Fixes({ findings }: { findings: readonly EmailFinding[] }) {
  return (
    <ul className="divide-y">
      {findings.map((finding) => (
        <li key={finding.id} className="py-3 first:pt-0 last:pb-0">
          <FindingList findings={[finding]} />
          {finding.record && <RecordToPublish record={finding.record} />}
          {finding.href?.startsWith("/") && (
            <p className="ml-7">
              <AppLink href={finding.href} className={LINK}>
                Open the record builder
              </AppLink>
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}
