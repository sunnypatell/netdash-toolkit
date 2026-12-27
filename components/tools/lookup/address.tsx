"use client"

import { AppLink } from "@/components/app-link"
import { Entity } from "@/components/net/entity"
import { FindingList } from "@/components/net/findings"
import { Facts, Section, type Fact } from "@/components/net/section"
import { plain } from "@/components/net/sentence"
import { SourceNote } from "@/components/net/source-note"
import { WorldMap } from "@/components/net/world-map"
import { jsonFormat } from "@/components/ui/export-menu"
import { SEVERITY_LABEL } from "@/lib/findings"
import { abuseContacts, dshieldReport, stopForumSpam } from "@/lib/net/providers/abuse"
import { locate, type GeoPlace } from "@/lib/net/providers/geo"
import { shodanExposure } from "@/lib/net/providers/internetdb"
import { routeOf } from "@/lib/net/providers/ripestat"
import { torStatus } from "@/lib/net/providers/tor"
import { organizationOf } from "@/lib/net/rdap/network"
import type { Target } from "@/lib/net/target"
import { reverseNames } from "@/lib/reverse-dns"
import { ExposureSection, useVulns } from "./exposure"
import { networkRecord } from "./network-record"
import {
  Gate,
  OutLinks,
  ReportActions,
  Value,
  Verdict,
  dataOf,
  isWaiting,
  knownOf,
  said,
  useSource,
  type Source,
  type SummaryLine,
} from "./parts"
import { AbuseContact, RegistrationSection, abuseLine, abuseOf } from "./registration"
import { ReputationSection, torText } from "./reputation"
import { RpkiState, originText, originsOf, rpkiSummary, useValidity, withoutRaw } from "./routing"
import { addressFindings, addressVerdict, placeText, plural } from "./verdict"

type AddressTarget = Extract<Target, { kind: "ip" }>

export default function AddressReport({ target }: { target: AddressTarget }) {
  const { ip, version } = target
  const route = useSource(ip, (signal) => routeOf(ip, signal))
  const registration = useSource(ip, (signal) => networkRecord(target, signal))
  const place = useSource(ip, (signal) => locate(ip, signal))
  const names = useSource(ip, (signal) => reverseNames(ip, signal))
  const abuse = useSource(ip, (signal) => abuseContacts(ip, signal))
  const exposure = useSource(ip, (signal) => shodanExposure(ip, signal))
  const tor = useSource(ip, (signal) => torStatus(ip, signal))
  // dshield reads an ipv6 address as nothing and answers with somebody else's totals
  const dshield = useSource(version === 4 ? ip : null, (signal) => dshieldReport(ip, signal))
  const spam = useSource(ip, (signal) => stopForumSpam(ip, signal))

  const carried = dataOf(route)
  const validity = useValidity(carried)
  const vulns = useVulns(dataOf(exposure)?.vulns ?? [])

  const organization = organizationOf(dataOf(registration))
  const pieces = addressVerdict({
    ip,
    route: knownOf(route),
    organization,
    place: knownOf(place),
  })
  const findings = addressFindings({
    route: carried,
    validity: dataOf(validity) ?? [],
    exposure: dataOf(exposure),
    vulns: dataOf(vulns) ?? [],
    tor: dataOf(tor),
    dshield: dataOf(dshield),
    spam: dataOf(spam),
  })
  const contacts = abuseOf(abuse, registration)

  const summary: SummaryLine[] = [
    ["Address", ip],
    ["Announced prefix", said(route, ({ prefix }) => prefix ?? "not announced")],
    ["Origin", said(route, ({ origins }) => originText(origins))],
    ["RPKI", said(validity, rpkiSummary)],
    ["Registered to", said(registration, organizationOf)],
    [
      "Location (GeoLite estimate)",
      said(place, (found) => (found.precision === "none" ? "not known" : placeText(found))),
    ],
    ["PTR", said(names, (found) => found.map(({ name }) => name).join(", ") || "none")],
    ["Abuse contact", abuseLine(contacts)],
    [
      "Ports seen by Shodan",
      said(exposure, (found) => (found ? found.ports.join(", ") || "none" : "no data")),
    ],
    ["Tor", said(tor, (found) => torText(found).toLowerCase())],
    ["DShield", said(dshield, ({ reports }) => plural(reports, "report"))],
    ["StopForumSpam", said(spam, ({ listed, times }) => plural(listed ? times : 0, "report"))],
    ...findings.map((finding): SummaryLine => [SEVERITY_LABEL[finding.severity], finding.title]),
  ]

  const facts: Fact[] = [
    {
      label: "Announced prefix",
      value: (
        <Value source={route}>
          {({ prefix }) => (prefix ? <Entity value={prefix} /> : "Not announced")}
        </Value>
      ),
    },
    {
      label: "Origin network",
      value: (
        <Value source={route}>
          {({ origins }) =>
            origins.length === 0 ? (
              "None"
            ) : (
              <span className="flex flex-col">
                {origins.map((entry) => (
                  <span key={entry.asn}>
                    <Entity value={`AS${entry.asn}`} /> {entry.holder?.name}
                  </span>
                ))}
              </span>
            )
          }
        </Value>
      ),
    },
    {
      label: "RPKI",
      value:
        route.status === "done" && originsOf(route.data).length === 0 ? (
          "No route to check"
        ) : route.status === "failed" ? (
          "Needs the route first"
        ) : (
          <Value source={validity}>
            {(states) => states.map((state) => <RpkiState key={state.asn} validity={state} />)}
          </Value>
        ),
    },
    {
      label: "Abuse contact",
      value: <AbuseContact {...contacts} />,
    },
  ]

  return (
    <div className="space-y-8">
      <Verdict pieces={pieces} pending={isWaiting([route, registration, place])}>
        <ReportActions
          name={`lookup-${ip}`}
          subject={ip}
          pieces={pieces}
          waiting={isWaiting([
            route,
            registration,
            place,
            names,
            abuse,
            exposure,
            tor,
            spam,
            // these three are only asked when there is something to ask
            ...(version === 4 ? [dshield] : []),
            ...(originsOf(carried).length > 0 ? [validity] : []),
            ...(dataOf(exposure)?.vulns.length ? [vulns] : []),
          ])}
          summary={summary}
          formats={[
            jsonFormat(() => ({
              address: ip,
              verdict: plain(pieces),
              route: knownOf(route),
              rpki: knownOf(validity),
              registration: withoutRaw(dataOf(registration)),
              location: knownOf(place),
              names: knownOf(names),
              abuseContacts: contacts.emails,
              shodan: knownOf(exposure),
              vulnerabilities: knownOf(vulns),
              tor: knownOf(tor),
              dshield: version === 4 ? knownOf(dshield) : "ipv4 only",
              stopForumSpam: knownOf(spam),
              findings,
            })),
          ]}
        />
      </Verdict>

      {findings.length > 0 && (
        <Section title="Worth knowing">
          <FindingList findings={findings} />
        </Section>
      )}

      <Section title="Network">
        <Facts
          items={facts}
          className="grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))]"
        />
        <SourceNote source={carried?.source ?? "RIPEstat"} href={`https://stat.ripe.net/${ip}`}>
          Origin validation by RIPE NCC Routinator, or RIPEstat when that is down.
        </SourceNote>
      </Section>

      <div className="grid gap-8 xl:grid-cols-2">
        <LocationSection ip={ip} source={place} />
        <div className="min-w-0 space-y-8">
          <Section title="Names">
            <div className="space-y-4">
              <Gate source={names} name="reverse DNS" rows={1}>
                {(ptr) =>
                  ptr.length === 0 ? (
                    <p className="text-sm">No PTR record, so the address has no name of its own.</p>
                  ) : (
                    <ul className="scrollbar-slim max-h-72 space-y-1.5 overflow-y-auto text-sm">
                      {ptr.map(({ name, confirmed }) => (
                        <li key={name} className="flex flex-wrap items-baseline gap-x-3">
                          <Entity value={name} />
                          <span className="text-muted-foreground text-xs">
                            {confirmed === null
                              ? "PTR, not checked that it points back"
                              : confirmed
                                ? "PTR, and it points back here"
                                : "PTR, but the name does not point back here"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )
                }
              </Gate>
              {(dataOf(exposure)?.hostnames.length ?? 0) > 0 && (
                <HostNames
                  names={dataOf(exposure)!.hostnames}
                  known={dataOf(names)?.map((entry) => entry.name) ?? []}
                />
              )}
            </div>
          </Section>
          <ReputationSection ip={ip} version={version} tor={tor} dshield={dshield} spam={spam} />
        </div>
      </div>

      <ExposureSection ip={ip} source={exposure} vulns={vulns} />
      <RegistrationSection source={registration} />

      <div className="space-y-2">
        <p className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          Go on to
          <NextLink href={`/tools/ping-traceroute/?host=${encodeURIComponent(ip)}`}>
            Ping and traceroute
          </NextLink>
          <NextLink href={`/tools/port-scanner/?host=${encodeURIComponent(ip)}`}>
            Port scanner
          </NextLink>
          <NextLink href={`/tools/blocklist-check/?q=${encodeURIComponent(ip)}`}>
            Blocklist check
          </NextLink>
        </p>
        <OutLinks
          links={[
            ["Shodan", `https://www.shodan.io/host/${ip}`],
            ["Censys", `https://search.censys.io/hosts/${ip}`],
            ["GreyNoise", `https://viz.greynoise.io/ip/${ip}`],
            ["AbuseIPDB", `https://www.abuseipdb.com/check/${ip}`],
            ["VirusTotal", `https://www.virustotal.com/gui/ip-address/${ip}`],
            ["Spamhaus", `https://check.spamhaus.org/results/?query=${encodeURIComponent(ip)}`],
          ]}
        />
      </div>
    </div>
  )
}

function NextLink({ href, children }: { href: string; children: string }) {
  return (
    <AppLink
      href={href}
      className="text-link inline-flex min-h-6 items-center underline-offset-4 hover:underline"
    >
      {children}
    </AppLink>
  )
}

const GEO_SITES = { GeoJS: "https://www.geojs.io", "country.is": "https://country.is" }

function HostNames({ names, known }: { names: readonly string[]; known: readonly string[] }) {
  const more = names.filter((name) => !known.includes(name))
  if (more.length === 0) return null
  return (
    <div className="space-y-1.5 text-sm">
      <p className="text-muted-foreground">Other names Shodan has seen here</p>
      <ul className="scrollbar-slim max-h-48 space-y-1.5 overflow-y-auto">
        {more.map((name) => (
          <li key={name}>
            <Entity value={name} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function LocationSection({ ip, source }: { ip: string; source: Source<GeoPlace> }) {
  return (
    <Section title="Location">
      <Gate source={source} name="GeoLite" rows={3}>
        {(place) => (
          <div className="space-y-4">
            {place.precision !== "none" && (
              <Facts
                items={[
                  { label: "Country", value: place.country },
                  ...(place.region ? [{ label: "Region", value: place.region }] : []),
                  ...(place.city ? [{ label: "City", value: place.city }] : []),
                  ...(place.timezone && place.precision === "city"
                    ? [{ label: "Time zone", value: place.timezone }]
                    : []),
                  ...(place.accuracyKm !== null
                    ? [{ label: "Accurate to", value: `${place.accuracyKm} km` }]
                    : []),
                ]}
              />
            )}
            {place.precision !== "city" && (
              <p className="max-w-prose text-sm text-pretty">
                {place.precision === "none"
                  ? "GeoLite has no place for this address."
                  : "GeoLite knows no more than the country, so there is no point to put on a map."}{" "}
                That is usual for anycast, where one address answers from many cities.{" "}
                <NextLink href={`/tools/ping-traceroute/?host=${encodeURIComponent(ip)}`}>
                  Ping it from around the world
                </NextLink>{" "}
                to see where it answers.
              </p>
            )}
            {place.latitude !== null && place.longitude !== null && (
              <WorldMap
                className="max-w-xl"
                label={`World map with a point near ${placeText(place)}`}
                points={[
                  {
                    id: ip,
                    label: place.city ?? place.country ?? ip,
                    latitude: place.latitude,
                    longitude: place.longitude,
                    detail:
                      place.accuracyKm === null ? "estimate" : `within ${place.accuracyKm} km`,
                  },
                ]}
              />
            )}
            <SourceNote source={place.source} href={GEO_SITES[place.source]}>
              An estimate from GeoLite data created by MaxMind. It says where the address is
              registered or used, not where a person is.
            </SourceNote>
          </div>
        )}
      </Gate>
    </Section>
  )
}
