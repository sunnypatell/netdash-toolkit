import { Entity } from "@/components/net/entity"
import { Latency } from "@/components/net/latency"
import { ProbeNote } from "@/components/net/probe-note"
import { RunError } from "@/components/net/run-status"
import { Facts, Section } from "@/components/net/section"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { Evidence, LocalCheck, NetworkTiming, SiteCheck } from "@/lib/net/checkup"
import { formatMs } from "@/lib/net/globalping/results"

// the evidence behind the verdict, for whoever has to act on it
export function Details({ evidence }: { evidence: Evidence }) {
  return (
    <>
      {evidence.site && <SiteDetails site={evidence.site} />}
      {evidence.networks && <Timings networks={evidence.networks} />}
      {evidence.local && <LocalDetails local={evidence.local} />}
    </>
  )
}

const HERE = {
  answers: "Answers",
  timeout: "No answer in 7 seconds",
  failed: "The request failed",
  blocked: "Browsers block plain HTTP from this page",
} as const

function SiteDetails({ site }: { site: SiteCheck }) {
  const { here, places = [], dns } = site
  if (!here && places.length === 0 && site.placesError === undefined) return null
  return (
    <Section title={`${site.host}, from here and elsewhere`}>
      {(here || places.length > 0) && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>From</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="text-right">Time</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {here && (
              <TableRow>
                <TableCell className="font-medium">Your browser</TableCell>
                <TableCell className="whitespace-normal">{HERE[here.answer]}</TableCell>
                <TableCell className="tabular text-right font-mono">
                  {here.ms === undefined ? "" : formatMs(here.ms)}
                </TableCell>
              </TableRow>
            )}
            {places.map((place) => (
              <TableRow key={place.id}>
                <TableCell className="whitespace-normal">
                  <span className="font-medium">{place.from}</span>
                  <span className="text-muted-foreground block text-xs">{place.network}</span>
                </TableCell>
                <TableCell className="whitespace-normal">
                  {place.reachable ? `HTTP ${place.status}` : place.lost ? "Not tested" : "Failed"}
                  {place.note && (
                    <span className="text-muted-foreground block text-xs">{place.note}</span>
                  )}
                </TableCell>
                <TableCell className="tabular text-right font-mono">
                  {place.ms === undefined ? "" : formatMs(place.ms)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {site.placesError !== undefined && <RunError error={site.placesError} />}
      {dns && dns.addresses.length > 0 && (
        <p className="text-sm">
          DNS points it to{" "}
          {dns.addresses.slice(0, 4).map((address, index) => (
            <span key={address}>
              {index > 0 && ", "}
              <Entity value={address} />
            </span>
          ))}
          {dns.addresses.length > 4 && ` and ${dns.addresses.length - 4} more`}.
        </p>
      )}
      {places.length > 0 && (
        <>
          {places.some((place) => place.ms !== undefined) && (
            <p className="text-muted-foreground max-w-prose text-xs text-pretty">
              The times are not comparable: probes open a new connection, and your browser may reuse
              one.
            </p>
          )}
          <ProbeNote measurementId={site.measurementId} />
        </>
      )}
    </Section>
  )
}

function Timings({ networks }: { networks: readonly NetworkTiming[] }) {
  const slowest = Math.max(...networks.map((network) => network.median ?? 0))
  const exact = networks.filter((network) => network.exact).map((network) => network.name)
  return (
    <Section title="Response time by network">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Network</TableHead>
            <TableHead className="text-right">Answered</TableHead>
            <TableHead className="text-right">Varies by</TableHead>
            <TableHead className="text-right">Median</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {networks.map((network) => (
            <TableRow key={network.name}>
              <TableCell>
                <span className="font-medium">{network.name}</span>
                <span className="text-muted-foreground block text-xs">{network.host}</span>
              </TableCell>
              <TableCell className="tabular text-right font-mono">
                {network.samples.length} of {network.sent}
              </TableCell>
              <TableCell className="tabular text-right font-mono">
                {network.jitter === null ? "" : formatMs(network.jitter)}
              </TableCell>
              <TableCell className="text-right">
                <Latency ms={network.median} max={slowest} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-muted-foreground max-w-prose text-xs text-pretty">
        These are web requests on an open connection, not pings, so they include a few milliseconds
        of server work.
        {exact.length > 0 &&
          ` ${exact.join(" and ")} ${exact.length === 1 ? "reports its share, and that is" : "report their share, and that is"} taken off.`}{" "}
        Real ping is in Ping &amp; Traceroute.
      </p>
    </Section>
  )
}

function LocalDetails({ local }: { local: LocalCheck }) {
  return (
    <Section title="On your own network">
      <Facts
        items={[
          ...local.adapters.map(({ name, addresses }) => ({
            label: name,
            value: addresses.map((address) => (
              <span key={address} className="block break-all">
                {address}
              </span>
            )),
            mono: true,
          })),
          ...(local.gateway
            ? [
                {
                  label: "Router",
                  value: `${local.gateway.ip}, ${local.gateway.received} of ${local.gateway.sent} pings answered`,
                },
              ]
            : []),
          ...local.dnsServers.map(({ server, ok, ms }) => ({
            label: `DNS server ${server}`,
            value: ok ? `Answers in ${formatMs(ms)}` : "No usable answer",
          })),
        ]}
      />
    </Section>
  )
}
