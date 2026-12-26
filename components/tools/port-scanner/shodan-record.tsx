"use client"

import { AppLink } from "@/components/app-link"
import { Entity } from "@/components/net/entity"
import { LoadingRows, RunError } from "@/components/net/run-status"
import { Facts, Section } from "@/components/net/section"
import { SourceNote } from "@/components/net/source-note"
import { Button } from "@/components/ui/button"
import { parseCpe } from "@/lib/net/providers/cve"
import { softwareName, type Exposure as ShodanExposure } from "@/lib/net/providers/internetdb"
import { OUTSIDE_PORT_LIMIT, seenSentence, type Exposure } from "@/lib/port-probe"
import { portEntry } from "@/lib/reference/service-ports"
import { PortName, usePortNames } from "./port-name"

const CVES_SHOWN = 12

interface ShodanSectionProps {
  exposure: Exposure
  onTest: (ports: number[]) => void
  busy: boolean
}

export function ShodanSection({ exposure, onTest, busy }: ShodanSectionProps) {
  const { seen, host } = exposure
  return (
    <Section title="Last seen by Shodan">
      {seen.state === "pending" ? (
        busy ? (
          <LoadingRows rows={3} label="Asking Shodan" />
        ) : (
          <p className="text-muted-foreground text-sm">Stopped before Shodan answered.</p>
        )
      ) : seen.state === "failed" ? (
        <RunError error={seen.error} />
      ) : (
        <Record
          host={host}
          ip={seen.ip}
          record={seen.record}
          tested={exposure.checks.map((check) => check.port)}
          onTest={onTest}
          busy={busy}
        />
      )}
    </Section>
  )
}

function Record({
  host,
  ip,
  record,
  tested,
  onTest,
  busy,
}: {
  host: string
  ip: string
  record: ShodanExposure | null
  tested: readonly number[]
  onTest: (ports: number[]) => void
  busy: boolean
}) {
  const names = usePortNames(record?.ports ?? [])
  const { lead, rest } = seenSentence(host, ip, record)
  // a tcp test learns nothing from a service that only speaks udp
  const next = (record?.ports ?? []).filter(
    (port) => !tested.includes(port) && portEntry(port)?.protocol !== "UDP"
  )
  const batch = next.slice(0, OUTSIDE_PORT_LIMIT)

  return (
    <div className="space-y-5">
      {tested.length > 0 && (
        <p className="max-w-prose text-pretty">
          <strong>{lead}</strong>
          {rest}
        </p>
      )}
      {record && record.ports.length > 0 && (
        <>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-x-6 gap-y-1.5">
            {record.ports.map((port) => (
              <li key={port} className="min-w-0 truncate">
                <PortName port={port} names={names} />
              </li>
            ))}
          </ul>
          {batch.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onTest(batch)}
            >
              Test {batch.join(", ")} now
            </Button>
          )}
          {record.tags.includes("cdn") && (
            <p className="max-w-prose text-sm text-pretty">
              This address belongs to a CDN, so these are the CDN&apos;s ports. The server behind it
              has its own address.
            </p>
          )}
          <Facts
            items={[
              ...(record.hostnames.length > 0
                ? [
                    {
                      label: "Host names",
                      value: (
                        <span className="flex flex-col">
                          {record.hostnames.slice(0, 5).map((name) => (
                            <Entity key={name} value={name} />
                          ))}
                          {record.hostnames.length > 5 && `and ${record.hostnames.length - 5} more`}
                        </span>
                      ),
                    },
                  ]
                : []),
              ...(record.software.length > 0
                ? [
                    {
                      label: "Software it named",
                      value: (
                        <span className="flex flex-col">
                          {record.software.slice(0, 8).map((cpe) => (
                            <Software key={cpe} cpe={cpe} />
                          ))}
                        </span>
                      ),
                    },
                  ]
                : []),
              ...(record.tags.length > 0 ? [{ label: "Tags", value: record.tags.join(", ") }] : []),
            ]}
          />
          {record.vulns.length > 0 && <Vulnerabilities ids={record.vulns} />}
        </>
      )}
      <SourceNote source="Shodan InternetDB" href={`https://www.shodan.io/host/${ip}`}>
        A weekly snapshot, not a live scan. Free for non-commercial use.
      </SourceNote>
    </div>
  )
}

function Software({ cpe }: { cpe: string }) {
  const name = softwareName(cpe)
  if (!parseCpe(cpe)) return <span>{name}</span>
  return (
    <AppLink
      href={`/tools/cve-lookup/?q=${encodeURIComponent(cpe)}`}
      className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
    >
      {name}
    </AppLink>
  )
}

function Vulnerabilities({ ids }: { ids: readonly string[] }) {
  // newest first: shodan's order means nothing
  const sorted = [...ids].sort((a, b) =>
    b.slice(4).localeCompare(a.slice(4), "en", { numeric: true })
  )
  const href = (values: readonly string[]) =>
    `/tools/cve-lookup/?q=${encodeURIComponent(values.join(" "))}`
  return (
    <div className="space-y-2 text-sm">
      <p className="max-w-prose text-pretty">
        <strong className="font-medium">
          {ids.length} possible {ids.length === 1 ? "vulnerability" : "vulnerabilities"}
        </strong>
        , guessed from the version numbers services announce. Distributions often fix a bug without
        changing the version, so check before acting.
      </p>
      <p className="flex flex-wrap gap-x-4 gap-y-1">
        {sorted.slice(0, CVES_SHOWN).map((id) => (
          <AppLink
            key={id}
            href={href([id])}
            className="text-link focus-visible:ring-ring min-h-6 rounded-sm font-mono underline-offset-4 outline-none hover:underline focus-visible:ring-2"
          >
            {id}
          </AppLink>
        ))}
      </p>
      {ids.length > 1 && (
        <Button asChild variant="outline" size="sm">
          <AppLink href={href(sorted)}>Rank all {ids.length} by exploitation</AppLink>
        </Button>
      )}
    </div>
  )
}
