"use client"

import { AppLink } from "@/components/app-link"
import { Entity } from "@/components/net/entity"
import { FindingList } from "@/components/net/findings"
import { Facts, Section } from "@/components/net/section"
import { plain } from "@/components/net/sentence"
import { SourceNote } from "@/components/net/source-note"
import { csvFormat, jsonFormat } from "@/components/ui/export-menu"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { toCsv } from "@/lib/csv"
import { blockSize } from "@/lib/net/cidr"
import { abuseContacts } from "@/lib/net/providers/abuse"
import { lengthOf } from "@/lib/net/providers/cymru"
import {
  irrRoutes,
  routeOf,
  routingStatus,
  type IrrRoute,
  type RoutingStatus,
} from "@/lib/net/providers/ripestat"
import { toBlock } from "@/lib/net/providers/rpki"
import { organizationOf } from "@/lib/net/rdap/network"
import type { Target } from "@/lib/net/target"
import { networkRecord } from "./network-record"
import {
  Gate,
  OutLinks,
  ReportActions,
  State,
  Value,
  Verdict,
  dataOf,
  isWaiting,
  knownOf,
  said,
  useMore,
  useSource,
  type Source,
} from "./parts"
import { AbuseContact, RegistrationSection, abuseLine, abuseOf } from "./registration"
import {
  MAX_ORIGINS,
  RpkiState,
  originText,
  originsOf,
  rpkiSummary,
  useValidity,
  withoutRaw,
} from "./routing"
import { moasFinding, prefixVerdict, validityFinding } from "./verdict"

type PrefixTarget = Extract<Target, { kind: "prefix" }>

export default function PrefixReport({ target }: { target: PrefixTarget }) {
  const { prefix } = target
  const route = useSource(prefix, (signal) => routeOf(prefix, signal))
  const status = useSource(prefix, (signal) => routingStatus(prefix, signal))
  const irr = useSource(prefix, (signal) => irrRoutes(prefix, signal))
  const abuse = useSource(prefix, (signal) => abuseContacts(prefix, signal))
  const registration = useSource(prefix, (signal) => networkRecord(target, signal))

  const carried = dataOf(route)
  const origins = originsOf(carried)
  const validity = useValidity(carried)
  const states = dataOf(validity) ?? []

  const pieces = prefixVerdict({
    prefix,
    route: knownOf(route),
    status: knownOf(status),
    validity: dataOf(validity),
  })
  const findings = [...states.map(validityFinding), moasFinding(origins)].filter(
    (finding) => finding !== null
  )
  const contacts = abuseOf(abuse, registration)
  const block = toBlock(prefix)

  return (
    <div className="space-y-8">
      <Verdict pieces={pieces}>
        <ReportActions
          name={`lookup-${prefix}`}
          subject={prefix}
          pieces={pieces}
          waiting={isWaiting([
            route,
            status,
            abuse,
            registration,
            ...(origins.length > 0 ? [validity] : []),
          ])}
          summary={[
            ["Prefix", prefix],
            ["Announced as", said(route, (found) => found.prefix ?? "not announced")],
            ["Origin", said(route, (found) => originText(found.origins))],
            ["RPKI", said(validity, rpkiSummary)],
            [
              "Seen by",
              said(
                status,
                ({ seenBy, peers }) => `${seenBy} of ${peers} RIPE route collector peers`
              ),
            ],
            ["Registered to", said(registration, organizationOf)],
            ["Network name", said(registration, (record) => record?.name)],
            ["Abuse contact", abuseLine(contacts)],
          ]}
          formats={[
            jsonFormat(() => ({
              prefix,
              verdict: plain(pieces),
              route: knownOf(route),
              rpki: knownOf(validity),
              routing: knownOf(status),
              routeObjects: knownOf(irr),
              registration: withoutRaw(dataOf(registration)),
              abuseContacts: contacts.emails,
              findings,
            })),
            csvFormat(() =>
              toCsv(
                ["Prefix", "Origin", "Relation"],
                [
                  ...origins.map((o) => [carried?.prefix, `AS${o.asn}`, "announced"]),
                  ...(dataOf(status)?.lessSpecific ?? []).map((row) => [
                    row.prefix,
                    `AS${row.origin}`,
                    "less specific",
                  ]),
                  ...(dataOf(status)?.moreSpecific ?? []).map((row) => [
                    row.prefix,
                    `AS${row.origin}`,
                    "more specific",
                  ]),
                ]
              )
            ),
          ]}
        />
      </Verdict>

      {findings.length > 0 && (
        <Section title="Worth knowing">
          <FindingList findings={findings} />
        </Section>
      )}

      <Section title="Origin">
        <Gate source={route} name="RIPEstat and Team Cymru" rows={2}>
          {() =>
            origins.length === 0 ? (
              <p className="text-sm">
                No route covers it as a whole, so there is no origin to check.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Network</TableHead>
                    <TableHead>RPKI</TableHead>
                    {/* phones read this in the routing registry section */}
                    <TableHead className="hidden sm:table-cell">Route objects in</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {origins.map((origin, index) => (
                    <TableRow key={origin.asn}>
                      <TableCell className="align-top whitespace-normal sm:min-w-40">
                        <Entity value={`AS${origin.asn}`} />
                        <span className="block">{origin.holder?.name}</span>
                      </TableCell>
                      <TableCell className="align-top whitespace-normal sm:min-w-56">
                        {index >= MAX_ORIGINS ? (
                          <span className="text-muted-foreground">Not checked</span>
                        ) : (
                          <Value source={validity}>
                            {(all) => <RpkiState validity={all[index]} />}
                          </Value>
                        )}
                      </TableCell>
                      <TableCell className="hidden min-w-32 align-top whitespace-normal sm:table-cell">
                        <Value source={status}>
                          {(data) => {
                            // ripestat only answers for the exact block, not for the wider route
                            const entry = data.origins.find(({ asn }) => asn === origin.asn)
                            return entry ? entry.irrSources.join(", ") || "None" : "Not checked"
                          }}
                        </Value>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
          }
        </Gate>
        <SourceNote
          source={carried?.source ?? "RIPEstat"}
          href={`https://stat.ripe.net/${encodeURIComponent(prefix)}`}
        >
          Origin validation by RIPE NCC Routinator, or RIPEstat when that is down.
        </SourceNote>
      </Section>

      <Section title="Network">
        <Facts
          className="grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))]"
          items={[
            {
              label: "Seen by RIPE's route collectors",
              value: (
                <Value source={status}>
                  {({ seenBy, peers }) =>
                    peers > 0 ? `${seenBy} of ${peers} peers` : "No full-table peers to ask"
                  }
                </Value>
              ),
            },
            { label: "First seen", value: <Sighting source={status} which="firstSeen" /> },
            { label: "Last seen", value: <Sighting source={status} which="lastSeen" /> },
            {
              label: "Abuse contact",
              value: <AbuseContact {...contacts} />,
            },
            {
              label: "Addresses",
              value: block ? sizeText(blockSize(block)) : null,
            },
          ]}
        />
      </Section>

      <div className="grid gap-8 xl:grid-cols-2">
        <Section title="Announced around it">
          <Gate source={status} name="RIPEstat" rows={3}>
            {(data) => <Around status={data} />}
          </Gate>
        </Section>
        <Section title="Routing registry">
          <Gate source={irr} name="RIPEstat" rows={3}>
            {(routes) => (
              <IrrTable prefix={prefix} routes={routes} origins={origins.map((o) => o.asn)} />
            )}
          </Gate>
        </Section>
      </div>

      <RegistrationSection source={registration} />

      <div className="space-y-2">
        <p className="text-sm">
          <AppLink
            href={`/tools/subnet-calculator/?q=${encodeURIComponent(prefix)}`}
            className="text-link inline-flex min-h-6 items-center underline-offset-4 hover:underline"
          >
            Open it in the subnet calculator
          </AppLink>
        </p>
        <OutLinks
          links={[
            ["bgp.tools", `https://bgp.tools/prefix/${prefix}`],
            ["RIPEstat", `https://stat.ripe.net/${encodeURIComponent(prefix)}`],
            ["Hurricane Electric", `https://bgp.he.net/net/${prefix}`],
            ["IRR Explorer", `https://irrexplorer.nlnog.net/prefix/${prefix}`],
          ]}
        />
      </div>
    </div>
  )
}

const sizeText = (size: bigint) =>
  size < 1n << 40n ? size.toLocaleString("en") : `2^${size.toString(2).length - 1}`

function Sighting({
  source,
  which,
}: {
  source: Source<RoutingStatus>
  which: "firstSeen" | "lastSeen"
}) {
  return (
    <Value source={source}>
      {(data) => {
        const seen = data[which]
        if (!seen) return "Never"
        return (
          <>
            <span className="tabular font-mono">{seen.time.slice(0, 10)}</span>
            {seen.origin && (
              <>
                {" "}
                from <Entity value={`AS${seen.origin}`} />
              </>
            )}
          </>
        )
      }}
    </Value>
  )
}

function Around({ status }: { status: RoutingStatus }) {
  const rows = [
    ...status.lessSpecific.map((row) => ({ ...row, relation: "Contains it" })),
    ...status.moreSpecific.map((row) => ({ ...row, relation: "Inside it" })),
  ]
  const { shown, button } = useMore(rows, 10)
  if (rows.length === 0) {
    return <p className="text-sm">No wider or narrower block is announced.</p>
  }
  return (
    <div className="space-y-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Prefix</TableHead>
            <TableHead>Origin</TableHead>
            <TableHead>Relation</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((row) => (
            <TableRow key={`${row.prefix} ${row.origin}`}>
              <TableCell>
                <Entity value={row.prefix} />
              </TableCell>
              <TableCell>
                <Entity value={`AS${row.origin}`} />
              </TableCell>
              <TableCell className="text-muted-foreground">{row.relation}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {button}
      {status.moreSpecific.length >= 50 && (
        <p className="text-muted-foreground text-xs">
          RIPEstat lists the first 50 blocks inside a prefix. There may be more.
        </p>
      )}
    </div>
  )
}

function IrrTable({
  prefix,
  routes,
  origins,
}: {
  prefix: string
  routes: readonly IrrRoute[]
  origins: readonly number[]
}) {
  // a wide block brings thousands of objects for smaller ones, which have origins of their own
  const covering = routes.filter((route) => lengthOf(route.prefix) <= lengthOf(prefix))
  const inside = routes.length - covering.length
  const { shown, button } = useMore(covering, 10)
  const smaller = inside > 0 && (
    <p className="text-muted-foreground text-xs">
      {inside === 1
        ? "One route object is for a smaller block inside it."
        : `${inside.toLocaleString("en")} route objects are for smaller blocks inside it.`}
    </p>
  )
  if (covering.length === 0) {
    return (
      <div className="space-y-3">
        <p className="max-w-prose text-sm text-pretty">
          No route object covers it. Networks that build filters from the routing registries may
          drop it.
        </p>
        {smaller}
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Route object</TableHead>
            <TableHead>Origin</TableHead>
            <TableHead>Registry</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((row, index) => (
            <TableRow key={index}>
              <TableCell className="whitespace-normal">
                <Entity value={row.prefix} />
                {row.description && (
                  <span className="text-muted-foreground block text-xs">{row.description}</span>
                )}
              </TableCell>
              <TableCell>
                <Entity value={`AS${row.origin}`} />
                {origins.length > 0 && !origins.includes(row.origin) && (
                  <span className="block text-xs">
                    <State tone="neutral">Not announcing it</State>
                  </span>
                )}
              </TableCell>
              <TableCell>{row.source}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {button}
      {smaller}
    </div>
  )
}
