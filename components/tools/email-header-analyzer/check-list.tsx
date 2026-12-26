import { AppLink } from "@/components/app-link"
import { Entity } from "@/components/net/entity"
import { Badge } from "@/components/ui/badge"
import type { Authentication } from "@/lib/email-headers"

interface CheckRow {
  method: string
  result: string | null
  domain: string | null
  aligned: boolean | null
  detail: string
}

function tone(row: CheckRow): "success" | "destructive" | "warning" | "outline" {
  if (row.result === "pass" || row.result === "bestguesspass") {
    return row.aligned === false ? "outline" : "success"
  }
  if (row.result === "fail" || row.result === "hardfail") return "destructive"
  return row.result === "softfail" ? "warning" : "outline"
}

function arcRow(arc: NonNullable<Authentication["arc"]>): CheckRow {
  return {
    method: "ARC",
    result: arc.result,
    domain: null,
    aligned: null,
    detail: `${arc.sealers.join(", then ")} sealed the results it saw before passing the message on.`,
  }
}

export function CheckList({ auth }: { auth: Authentication }) {
  const rows: CheckRow[] = [
    auth.dmarc,
    auth.spf,
    ...auth.dkim,
    ...(auth.arc ? [arcRow(auth.arc)] : []),
  ]
  const servers = [
    ...new Set(auth.reports.flatMap((item) => (item.trusted && item.server ? [item.server] : []))),
  ]
  return (
    <div className="space-y-3">
      <ul className="divide-y">
        {rows.map((row, index) => (
          <li
            key={index}
            className="grid gap-x-6 gap-y-1 py-2.5 text-sm first:pt-0 md:grid-cols-[11rem_minmax(0,18rem)_minmax(0,1fr)] md:items-baseline"
          >
            <span className="flex items-baseline gap-2">
              <span className="w-16 font-medium">{row.method}</span>
              <Badge variant={tone(row)}>{row.result ?? "not recorded"}</Badge>
            </span>
            <span className="min-w-0 empty:hidden md:empty:block">
              {row.domain && (
                <>
                  <Entity value={row.domain} />
                  {row.aligned !== null && (
                    <span className="text-muted-foreground block text-xs">
                      {row.aligned ? "same organisation as From" : "not the domain in From"}
                    </span>
                  )}
                </>
              )}
            </span>
            <span className="text-pretty">{row.detail}</span>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-sm text-pretty">
        {servers.length > 0 ? `As recorded by ${servers.join(", ")}. ` : ""}
        {auth.policy ? `The domain asks receivers to ${POLICY[auth.policy] ?? auth.policy}. ` : ""}
        These are the results at delivery.{" "}
        {auth.dmarc.domain && (
          <AppLink
            href={`/tools/email-diagnostics/?q=${encodeURIComponent(auth.dmarc.domain)}`}
            className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
          >
            Check what {auth.dmarc.domain} publishes now
          </AppLink>
        )}
      </p>
    </div>
  )
}

const POLICY: Record<string, string> = {
  reject: "reject mail that fails DMARC",
  quarantine: "treat mail that fails DMARC as suspicious",
  none: "take no action on mail that fails DMARC",
}
