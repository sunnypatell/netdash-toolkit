"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Entity } from "@/components/net/entity"
import { Facts, Section } from "@/components/net/section"
import { plain } from "@/components/net/sentence"
import { SourceNote } from "@/components/net/source-note"
import { Button } from "@/components/ui/button"
import { csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Input } from "@/components/ui/input"
import { Pager } from "@/components/ui/pager"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { toCsv } from "@/lib/csv"
import { abuseContacts } from "@/lib/net/providers/abuse"
import {
  NEIGHBOUR_LIMIT,
  asFacts,
  neighbours,
  roasOf,
  type Neighbours,
  type OriginRoas,
} from "@/lib/net/providers/bgpkit"
import { countryName } from "@/lib/net/providers/geo"
import { exchangePorts, peeringNetwork, type ExchangePort } from "@/lib/net/providers/peeringdb"
import { announcedPrefixes, asNames, type AnnouncedPrefixes } from "@/lib/net/providers/ripestat"
import {
  distinctSize,
  signedPrefixes,
  sortPrefixes,
  validateRoute,
  type RouteValidity,
} from "@/lib/net/providers/rpki"
import { limiter } from "@/lib/net/providers/shared"
import { parseHost, targetText } from "@/lib/net/target"
import { asnOwner, networkRecord, type AsnOwner } from "./network-record"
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
import { RpkiState, withoutRaw } from "./routing"
import { asnVerdict, plural } from "./verdict"

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })
const whole = (value: number) => value.toLocaleString("en")

const isV6 = (prefix: string) => prefix.includes(":")

export default function AsnReport({ asn }: { asn: number }) {
  const key = String(asn)
  const overview = useSource(key, (signal) => asnOwner(asn, signal))
  const facts = useSource(key, (signal) => asFacts(asn, signal))
  const announced = useSource(key, (signal) => announcedPrefixes(asn, signal))
  const roas = useSource(key, (signal) => roasOf(asn, signal))
  const providers = useSource(key, (signal) => neighbours(asn, "providers", signal))
  const customers = useSource(key, (signal) => neighbours(asn, "customers", signal))
  const peers = useSource(key, (signal) => neighbours(asn, "peers", signal))
  const peering = useSource(key, (signal) => peeringNetwork(asn, signal))
  const abuse = useSource(key, (signal) => abuseContacts(`AS${asn}`, signal))
  const registration = useSource(key, (signal) => networkRecord({ kind: "asn", asn }, signal))

  const seen = dataOf(announced)
  const prefixes = useMemo(() => seen && sortPrefixes(seen.current), [seen])
  const space = useMemo(
    () => prefixes && { v4: distinctSize(prefixes, 4), v6: distinctSize(prefixes, 6) >> 80n },
    [prefixes]
  )
  const v6 = prefixes?.filter(isV6).length ?? 0
  const countryCode = dataOf(facts)?.countryCode ?? dataOf(registration)?.country
  const pieces = asnVerdict({
    asn,
    overview: knownOf(overview),
    unregistered: registration.status === "done" && registration.data === null,
    country: countryCode ? countryName(countryCode) : null,
    prefixes: prefixes && { v4: prefixes.length - v6, v6 },
    providers: dataOf(providers),
    customers: dataOf(customers),
  })
  const contacts = abuseOf(abuse, registration)
  const held = dataOf(roas)
  const signed = useMemo(
    () => prefixes && held && signedPrefixes(prefixes, held.roas),
    [prefixes, held]
  )
  const users = dataOf(facts)?.users
  const site = parseHost(dataOf(peering)?.website ?? "")

  return (
    <div className="space-y-8">
      <Verdict pieces={pieces}>
        <ReportActions
          name={`lookup-as${asn}`}
          subject={`AS${asn}`}
          pieces={pieces}
          waiting={isWaiting([
            overview,
            facts,
            announced,
            providers,
            customers,
            peering,
            abuse,
            registration,
          ])}
          summary={[
            ["AS number", `AS${asn}`],
            ["Holder", said(overview, (owner) => owner.holder?.name ?? nameless(owner))],
            ["Country", countryCode ? countryName(countryCode) : null],
            ["IPv4 prefixes", said(announced, ({ current }) => whole(current.length - v6))],
            ["IPv6 prefixes", said(announced, () => whole(v6))],
            ["Transit providers (inferred)", said(providers, ({ total }) => whole(total))],
            ["Customers (inferred)", said(customers, ({ total }) => whole(total))],
            ["AS set", said(peering, (network) => network?.asSet)],
            ["Abuse contact", abuseLine(contacts)],
          ]}
          formats={[
            csvFormat(() =>
              toCsv(
                ["Prefix", "Family", "Signed by its own ROA"],
                (prefixes ?? []).map((prefix) => [
                  prefix,
                  isV6(prefix) ? "IPv6" : "IPv4",
                  signedText(signed, dataOf(roas), prefix),
                ])
              )
            ),
            jsonFormat(() => ({
              asn,
              verdict: plain(pieces),
              overview: knownOf(overview),
              facts: knownOf(facts),
              announced: knownOf(announced),
              providers: knownOf(providers),
              customers: knownOf(customers),
              peers: knownOf(peers),
              roas: knownOf(roas),
              peeringdb: knownOf(peering),
              registration: withoutRaw(dataOf(registration)),
              abuseContacts: contacts.emails,
            })),
          ]}
        />
      </Verdict>

      <Section title="Network">
        <Facts
          className="grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))]"
          items={[
            {
              label: "Name",
              value: (
                <Value source={overview}>{(data) => data.holder?.handle ?? nameless(data)}</Value>
              ),
              mono: true,
            },
            {
              label: "IPv4 space",
              value: (
                <Value source={announced}>
                  {() => (space?.v4 ? `${compact.format(space.v4)} addresses` : "None announced")}
                </Value>
              ),
            },
            {
              label: "IPv6 space",
              value: (
                <Value source={announced}>
                  {() => (space?.v6 ? `${compact.format(space.v6)} /48 sites` : "None announced")}
                </Value>
              ),
            },
            {
              label: "Signed with RPKI",
              value: <Coverage announced={announced} roas={roas} signed={signed} />,
            },
            ...(users && users.count >= 10_000
              ? [
                  {
                    label: "People behind it (APNIC estimate)",
                    value: `${compact.format(users.count)}, ${users.percentOfCountry}% of its country's users`,
                  },
                ]
              : []),
            {
              label: "Abuse contact",
              value: <AbuseContact {...contacts} />,
            },
          ]}
        />
        <SourceNote source="RIPEstat" href={`https://stat.ripe.net/AS${asn}`}>
          ROAs and user estimates by BGPKIT.
        </SourceNote>
      </Section>

      <Section
        title="Relationships"
        description="Worked out from the paths BGP shows, so private links stay hidden and a few will be wrong."
      >
        <div className="grid gap-8 lg:grid-cols-3">
          <NeighbourList
            title="Transit providers"
            empty="None visible. Networks at the top of the internet have none."
            source={providers}
          />
          <NeighbourList
            title="Customers"
            empty="None visible: it sells transit to nobody that BGP shows."
            source={customers}
          />
          <NeighbourList title="Peers and other neighbours" empty="None visible." source={peers} />
        </div>
        <SourceNote source="BGPKIT" href="https://bgpkit.com">
          {dataOf(providers)?.date && <>Snapshot of {dataOf(providers)!.date}, busiest first.</>}
        </SourceNote>
      </Section>

      <Section title="Announced prefixes">
        <Gate source={announced} name="RIPEstat" rows={6}>
          {({ withdrawn }) => (
            <PrefixTable
              asn={asn}
              current={prefixes ?? []}
              withdrawn={withdrawn.length}
              signed={signed}
              roas={held}
              settled={roas.status !== "loading"}
            />
          )}
        </Gate>
      </Section>

      <Section title="Peering">
        <Gate source={peering} name="PeeringDB" rows={3}>
          {(network) =>
            network ? (
              <div className="space-y-5">
                <Facts
                  items={[
                    ...fact("Type", network.type),
                    ...fact("Peering policy", network.policy),
                    ...fact("Scope", network.scope),
                    ...fact("Traffic", network.traffic),
                    { label: "Data centres", value: whole(network.facilities) },
                    ...(network.asSet
                      ? [{ label: "AS set", value: network.asSet, mono: true }]
                      : []),
                    ...(site
                      ? [{ label: "Website", value: <Entity value={targetText(site)} /> }]
                      : []),
                  ]}
                />
                {network.exchanges > 0 && <Exchanges asn={asn} count={network.exchanges} />}
              </div>
            ) : (
              <p className="max-w-prose text-sm text-pretty">
                It keeps no PeeringDB entry. Networks add their own, so that says nothing about
                whether it peers.
              </p>
            )
          }
        </Gate>
        <SourceNote source="PeeringDB" href={`https://www.peeringdb.com/asn/${asn}`}>
          Written by the network itself.
        </SourceNote>
      </Section>

      <RegistrationSection source={registration} />

      <OutLinks
        links={[
          ["bgp.tools", `https://bgp.tools/as/${asn}`],
          ["CAIDA AS Rank", `https://asrank.caida.org/asns/${asn}`],
          ["Hurricane Electric", `https://bgp.he.net/AS${asn}`],
          ["Cloudflare Radar", `https://radar.cloudflare.com/as${asn}`],
        ]}
      />
    </div>
  )
}

const nameless = ({ assigned }: AsnOwner) => (assigned ? "Not named by any source" : "Not assigned")

const fact = (label: string, value: string | null) => (value ? [{ label, value }] : [])

function signedText(signed: Set<string> | null, roas: OriginRoas | null, prefix: string) {
  if (!signed || !roas) return "unknown"
  if (signed.has(prefix)) return "yes"
  return roas.complete ? "no" : "unknown"
}

function Coverage({
  announced,
  roas,
  signed,
}: {
  announced: Source<AnnouncedPrefixes>
  roas: Source<OriginRoas>
  signed: Set<string> | null
}) {
  if (announced.status === "failed") return "Needs the prefixes first"
  return (
    <Value source={roas}>
      {({ complete }) => {
        const total = dataOf(announced)?.current.length
        if (total === undefined || !signed) return "Counting"
        if (total === 0) return "Nothing to sign"
        const share = `${whole(signed.size)} of ${plural(total, "prefix", "prefixes")}`
        return complete
          ? `${share} (${Math.floor((signed.size / total) * 100)}%)`
          : `At least ${share}`
      }}
    </Value>
  )
}

function NeighbourList({
  title,
  empty,
  source,
}: {
  title: string
  empty: string
  source: Source<Neighbours>
}) {
  const list = dataOf(source)?.list ?? []
  const names = useSource(
    list.length > 0 ? list.map((entry) => entry.asn).join() : null,
    (signal) =>
      asNames(
        list.map((entry) => entry.asn),
        signal
      )
  )
  const { shown, button } = useMore(list, 8)
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="text-sm font-semibold">
        {title}
        {source.status === "done" && (
          <span className="text-muted-foreground tabular ml-2 font-normal">
            {whole(source.data.total)}
          </span>
        )}
      </h3>
      <Gate source={source} name="BGPKIT" rows={5}>
        {({ total }) =>
          total === 0 ? (
            <p className="text-muted-foreground text-sm text-pretty">{empty}</p>
          ) : (
            <div className="space-y-3">
              <ul className="divide-y text-sm">
                {shown.map((entry) => (
                  <li key={entry.asn} className="flex items-baseline gap-3 py-1.5">
                    <Entity value={`AS${entry.asn}`} className="w-24 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                      {dataOf(names)?.get(entry.asn)?.name}
                    </span>
                    {entry.v4 !== entry.v6 && (
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {entry.v4 ? "IPv4 only" : "IPv6 only"}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {button}
              {total > NEIGHBOUR_LIMIT && (
                <p className="text-muted-foreground text-xs">
                  The busiest {NEIGHBOUR_LIMIT} of {whole(total)}.
                </p>
              )}
            </div>
          )
        }
      </Gate>
    </div>
  )
}

const PAGE = 20

// asks the validator about one page of prefixes at a time, only when told to
function useValidation(asn: number) {
  const [checked, setChecked] = useState<ReadonlyMap<string, RouteValidity | "failed">>(new Map())
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const check = async (prefixes: readonly string[]) => {
    const { signal } = (controller.current = new AbortController())
    const slot = limiter(4)
    setBusy(true)
    await Promise.all(
      prefixes.map(async (prefix) => {
        const answer = await slot(() => validateRoute(asn, prefix, signal), signal).catch(
          () => "failed" as const
        )
        if (!signal.aborted) setChecked((all) => new Map(all).set(prefix, answer))
      })
    )
    if (!signal.aborted) setBusy(false)
  }
  return { checked, busy, check }
}

function PrefixTable({
  asn,
  current,
  withdrawn,
  signed,
  roas,
  settled,
}: {
  asn: number
  current: readonly string[]
  withdrawn: number
  signed: Set<string> | null
  roas: OriginRoas | null
  // the list of roas has arrived or failed, so what is left has to be asked one by one
  settled: boolean
}) {
  const [filter, setFilter] = useState("")
  const [page, setPage] = useState(0)
  const { checked, busy, check } = useValidation(asn)
  const wanted = filter.trim().toLowerCase()
  const rows = wanted ? current.filter((prefix) => prefix.includes(wanted)) : current
  const last = Math.max(0, Math.ceil(rows.length / PAGE) - 1)
  const at = Math.min(page, last)
  const shown = rows.slice(at * PAGE, (at + 1) * PAGE)
  const open = shown.filter(
    (prefix) => !signed?.has(prefix) && (checked.get(prefix) ?? "failed") === "failed"
  )

  if (current.length === 0) {
    return (
      <p className="text-sm">
        It announces nothing right now.
        {withdrawn > 0 &&
          ` ${whole(withdrawn)} ${withdrawn === 1 ? "prefix was" : "prefixes were"} seen in the last two weeks and ${withdrawn === 1 ? "is" : "are"} gone.`}
      </p>
    )
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          type="search"
          aria-label="Filter prefixes"
          placeholder="Filter, such as 104.16"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value)
            setPage(0)
          }}
          className="w-full font-mono sm:w-64 md:text-sm"
        />
        <p className="text-muted-foreground tabular text-sm" role="status">
          {rows.length === 0
            ? "No prefix matches"
            : `${whole(at * PAGE + 1)} to ${whole(at * PAGE + shown.length)} of ${whole(rows.length)}`}
        </p>
      </div>
      {rows.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Prefix</TableHead>
              <TableHead>RPKI</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((prefix) => {
              const answer = checked.get(prefix)
              return (
                <TableRow key={prefix}>
                  <TableCell>
                    <Entity value={prefix} />
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {signed?.has(prefix) ? (
                      <State tone="good">Valid</State>
                    ) : answer === "failed" ? (
                      "Could not check"
                    ) : answer ? (
                      <RpkiState validity={answer} brief={answer.state !== "invalid"} />
                    ) : roas?.complete ? (
                      <State tone="neutral">No ROA of its own</State>
                    ) : (
                      <span className="text-muted-foreground">Not checked</span>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Pager
          label="Prefix"
          page={BigInt(at)}
          pages={BigInt(last + 1)}
          onChange={(next) => setPage(Number(next))}
        />
        {open.length > 0 && settled && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void check(open)}
          >
            {busy
              ? "Checking"
              : open.length === 1
                ? "Check RPKI for this one"
                : `Check RPKI for these ${open.length}`}
          </Button>
        )}
      </div>
      {withdrawn > 0 && (
        <p className="text-muted-foreground text-xs">
          {whole(withdrawn)} more {withdrawn === 1 ? "was" : "were"} announced in the last two weeks
          and withdrawn since.
        </p>
      )}
    </div>
  )
}

const speed = (mbps: number) =>
  mbps >= 1_000_000
    ? `${mbps / 1_000_000} Tbps`
    : mbps >= 1000
      ? `${mbps / 1000} Gbps`
      : `${mbps} Mbps`

function Exchanges({ asn, count }: { asn: number; count: number }) {
  const ports = useSource(String(asn), (signal) => exchangePorts(asn, signal))
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">
        Internet exchanges
        <span className="text-muted-foreground tabular ml-2 font-normal">{whole(count)}</span>
      </h3>
      <Gate source={ports} name="PeeringDB" rows={4}>
        {(rows) => <ExchangeTable rows={rows} />}
      </Gate>
    </div>
  )
}

function ExchangeTable({ rows }: { rows: readonly ExchangePort[] }) {
  const { shown, button } = useMore(rows, 8)
  return (
    <div className="space-y-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Exchange</TableHead>
            <TableHead className="text-right">Capacity</TableHead>
            <TableHead>Route server</TableHead>
            <TableHead>Addresses there</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((row) => (
            <TableRow key={row.exchange}>
              <TableCell className="min-w-44 font-medium whitespace-normal">
                {row.exchange}
              </TableCell>
              <TableCell className="tabular text-right font-mono">{speed(row.mbps)}</TableCell>
              <TableCell>{row.routeServer ? "Yes" : "No"}</TableCell>
              <TableCell className="text-muted-foreground font-mono text-xs">
                {row.addresses.slice(0, 2).join(", ")}
                {row.addresses.length > 2 && ` and ${row.addresses.length - 2} more`}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {button}
    </div>
  )
}
