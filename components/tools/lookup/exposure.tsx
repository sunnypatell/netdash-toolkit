"use client"

import { AppLink } from "@/components/app-link"
import { Section } from "@/components/net/section"
import { SourceNote } from "@/components/net/source-note"
import { Badge } from "@/components/ui/badge"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  rankVulns,
  softwareName,
  type Exposure,
  type RankedVuln,
} from "@/lib/net/providers/internetdb"
import { Gate, State, useMore, useSource, type Source } from "./parts"
import { serviceName } from "./verdict"

export const useVulns = (ids: readonly string[]) =>
  useSource<RankedVuln[]>(ids.length > 0 ? ids.join(",") : null, (signal) => rankVulns(ids, signal))

export function ExposureSection({
  ip,
  source,
  vulns,
}: {
  ip: string
  source: Source<Exposure | null>
  vulns: Source<RankedVuln[]>
}) {
  return (
    <Section title="Exposure">
      <Gate source={source} name="Shodan InternetDB" rows={3}>
        {(data) => (
          <div className="space-y-5">
            {data ? (
              <Found data={data} vulns={vulns} />
            ) : (
              <p className="max-w-prose text-sm text-pretty">
                Shodan holds nothing about this address. That means no data, not that every port is
                closed.
              </p>
            )}
            <SourceNote source="Shodan InternetDB" href={`https://internetdb.shodan.io/${ip}`}>
              A weekly crawl, so a port may have opened or closed since.
              {data && data.vulns.length > 0 && (
                <>
                  {" "}
                  Exploited comes from the CISA KEV list, and the chance of it in the next 30 days
                  from EPSS by FIRST.
                </>
              )}
            </SourceNote>
          </div>
        )}
      </Gate>
    </Section>
  )
}

function Found({ data, vulns }: { data: Exposure; vulns: Source<RankedVuln[]> }) {
  return (
    <>
      {data.ports.length === 0 ? (
        <p className="text-sm">Shodan knows the address but saw no open port in its last crawl.</p>
      ) : (
        <ul
          aria-label="Ports seen open"
          className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-6 gap-y-1.5 text-sm"
        >
          {data.ports.map((port) => (
            <li key={port} className="flex items-baseline gap-2">
              <span className="tabular min-w-12 font-mono font-medium">{port}</span>
              <span className="text-muted-foreground min-w-0 break-words">
                {serviceName(port) ?? "Unknown service"}
              </span>
            </li>
          ))}
        </ul>
      )}
      {data.software.length > 0 && (
        <p className="text-sm">
          <span className="text-muted-foreground">Software seen: </span>
          {[...new Set(data.software.map(softwareName))].join(", ")}
        </p>
      )}
      {data.tags.length > 0 && (
        <ul aria-label="Shodan tags" className="flex flex-wrap gap-1.5">
          {data.tags.map((tag) => (
            <li key={tag}>
              <Badge variant="outline">{tag}</Badge>
            </li>
          ))}
        </ul>
      )}
      {data.vulns.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">
            {data.vulns.length} possible{" "}
            {data.vulns.length === 1 ? "vulnerability" : "vulnerabilities"}
          </h3>
          <p className="text-muted-foreground max-w-prose text-sm text-pretty">
            Guessed from the version each service reports. Distributions often fix a bug without
            changing that version, so check the host before acting on one.
          </p>
          <Gate source={vulns} name="EPSS and CISA KEV" rows={5}>
            {(ranked) => <VulnTable ranked={ranked} />}
          </Gate>
        </div>
      )}
    </>
  )
}

// neither end is a certainty, so 0.99999 is not rounded up to one
const percent = (share: number) =>
  share < 0.001 ? "under 0.1%" : share > 0.999 ? "over 99.9%" : `${(share * 100).toFixed(1)}%`

function VulnTable({ ranked }: { ranked: readonly RankedVuln[] }) {
  const { shown, button } = useMore(ranked, 8)
  return (
    <div className="max-w-2xl space-y-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>CVE</TableHead>
            <TableHead>Exploited</TableHead>
            <TableHead className="text-right">Chance in 30 days</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((vuln) => (
            <TableRow key={vuln.id}>
              <TableCell>
                <AppLink
                  href={`/tools/cve-lookup/?q=${vuln.id}`}
                  className="text-link focus-visible:ring-ring rounded-sm font-mono underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                >
                  {vuln.id}
                </AppLink>
              </TableCell>
              <TableCell>
                {vuln.exploited === null ? (
                  <span className="text-muted-foreground">Could not check</span>
                ) : vuln.exploited ? (
                  <State tone="bad">Yes</State>
                ) : (
                  <span className="text-muted-foreground">Not listed</span>
                )}
              </TableCell>
              <TableCell className="tabular text-right font-mono">
                {typeof vuln.likelihood === "number" ? (
                  percent(vuln.likelihood)
                ) : (
                  <span className="text-muted-foreground font-sans">
                    {vuln.likelihood ? "No score" : "Could not check"}
                  </span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {button}
    </div>
  )
}
