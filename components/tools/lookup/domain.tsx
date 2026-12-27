"use client"

import { Entity } from "@/components/net/entity"
import { Facts, Section, type Fact } from "@/components/net/section"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SaveReport } from "@/components/ui/save-report"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { issuedCertificates } from "@/lib/cert-transparency"
import {
  describeDmarc,
  describeSpf,
  findAddresses,
  findMail,
  findNameservers,
  firstCapture,
  popularity,
  reportVerdict,
  type Addresses,
  type Dnssec,
  type MailFacts,
  type NameserverFacts,
} from "@/lib/net/domain-report"
import { countSubdomains } from "@/lib/net/providers/subdomains"
import {
  EXPIRY_WARNING_DAYS,
  daysLeft,
  describeAge,
  describeDaysLeft,
  describeRegistration,
  formatDay,
  missingHolder,
} from "@/lib/net/rdap/describe"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import { isUnread, lookupRegistration, type Registration } from "@/lib/net/rdap/registration"
import type { UnreadField } from "@/lib/net/rdap/whois-text"
import { factText } from "@/lib/projects/saved-report"
import { contactName, explainStatus } from "@/lib/rdap"
import type { IssuedCertificate } from "@/lib/x509/live"
import { coversHost } from "@/lib/x509/names"
import { Block, Links, Part, ToolLink } from "./domain/block"
import { dataOf, useSource, type Source } from "./domain/use-source"

const either = new Intl.ListFormat("en", { type: "disjunction" })

interface Certificates {
  valid: number
  newest?: IssuedCertificate
  complete: boolean
}

async function findCertificates(host: string, signal: AbortSignal): Promise<Certificates> {
  const { certificates, complete } = await issuedCertificates(host, signal)
  const covering = certificates.filter(({ names }) => coversHost(names, host))
  return { valid: covering.length, newest: covering.at(0), complete }
}

export default function DomainReport({ domain }: { domain: string }) {
  return <Report key={domain} host={domain} />
}

function Report({ host }: { host: string }) {
  const domain = registrableDomain(host)
  const addresses = useSource((signal) => findAddresses(host, signal))
  const registration = useSource((signal) => lookupRegistration(domain, signal))
  const nameservers = useSource((signal) => findNameservers(domain, signal))
  const mail = useSource((signal) => findMail(host, domain, signal))
  const certificates = useSource((signal) => findCertificates(host, signal))
  const subdomains = useSource((signal) => countSubdomains(domain, signal))
  const archive = useSource((signal) => firstCapture(host, signal))
  const rank = useSource((signal) => popularity(domain, signal))

  const sources: [string, Source<unknown>][] = [
    ["DNS addresses", addresses],
    ["registration", registration],
    ["name servers", nameservers],
    ["mail records", mail],
    ["Cert Spotter", certificates],
    ["ip.thc.org", subdomains],
    ["Internet Archive", archive],
    ["Tranco", rank],
  ]
  const waiting = sources.filter(([, source]) => source.status === "loading")
  const registered = dataOf(registration)
  const failed = sources.filter(
    ([, source]) =>
      source.status === "failed" ||
      (source === registration && registered !== undefined && isUnread(registered))
  )

  const verdict = reportVerdict({
    host,
    domain,
    registration: registered,
    addresses: dataOf(addresses),
    mail: dataOf(mail),
  })
  const flag = registered && describeRegistration(registered).flag
  // the sentence settles before it is read out, so it does not repeat with every part that lands
  const settled = [addresses, registration, mail].every((source) => source.status !== "loading")

  const answer = settled ? verdict || "could not be read from any source." : "is being looked up."

  const savedText = () => {
    const points = dataOf(addresses)?.addresses ?? []
    const mailing = dataOf(mail)
    const newest = dataOf(certificates)?.newest
    const known = dataOf(subdomains)
    return factText([
      ["Domain", domain],
      [
        "Addresses",
        points
          .map(({ ip, asn, holder }) => (asn ? `${ip} (AS${asn} ${holder ?? ""})` : ip))
          .join(", "),
      ],
      ["Registrar", registered?.registrar?.name],
      ["Registered", registered?.created && formatDay(registered.created)],
      ["Expires", registered?.expires && formatDay(registered.expires)],
      ["Name servers", dataOf(nameservers)?.nameservers.join(", ")],
      ["Mail servers", mailing?.exchanges.join(", ")],
      ["SPF", mailing && describeSpf(mailing.spf)],
      ["DMARC", mailing && describeDmarc(mailing)],
      ["Newest certificate", newest && `${newest.issuer}, until ${formatDay(newest.validTo)}`],
      ["Subdomains on file", known === undefined ? null : known.toLocaleString("en")],
      ["No answer from", failed.map(([name]) => name).join(", ")],
    ])
  }

  const q = encodeURIComponent(domain)
  const url = encodeURIComponent(`https://${host}`)

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <p aria-live="polite" aria-busy={!settled} className="text-lg text-pretty">
          <strong className="break-all">{host}</strong> {answer}{" "}
          {settled && flag && (
            <Badge
              variant={flag.tone === "bad" ? "destructive" : "warning"}
              className="align-middle"
            >
              {flag.label}
            </Badge>
          )}
        </p>
        <p className="text-muted-foreground text-sm">
          {waiting.length > 0
            ? `${sources.length - waiting.length} of ${sources.length} sources have answered.`
            : failed.length === sources.length
              ? "No source answered. The connection may be down, or something may be blocking it."
              : failed.length > 0
                ? `No answer for ${either.format(failed.map(([name]) => name))}. The rest is complete.`
                : "Every source answered."}
        </p>
        <div className="pt-2">
          <SaveReport
            name={host}
            summary={`${host} ${answer}`}
            text={savedText}
            disabled={waiting.length > 0}
          />
        </div>
      </div>

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
        <Block
          title="Where it points"
          from="public DNS"
          source={addresses}
          links={
            <ToolLink href={`/tools/dns-tools/?name=${encodeURIComponent(host)}`}>
              All DNS records
            </ToolLink>
          }
        >
          {(data) => <Pointing data={data} />}
        </Block>

        <Block
          title="Registration"
          from="the registry"
          source={registration}
          links={<ToolLink href={`/tools/whois-lookup/?q=${q}`}>Full record</ToolLink>}
        >
          {(data) => <RegistrationFacts record={data} onRetry={registration.retry} />}
        </Block>

        <Block
          title="Name servers"
          from="public DNS"
          source={nameservers}
          links={<ToolLink href={`/tools/dns-propagation/?name=${q}`}>Check propagation</ToolLink>}
        >
          {(data) => <Nameservers data={data} />}
        </Block>

        <Block
          title="Mail"
          from="public DNS"
          source={mail}
          links={<ToolLink href={`/tools/email-diagnostics/?q=${q}`}>Full mail check</ToolLink>}
        >
          {(data) => <Mail data={data} host={host} />}
        </Block>

        <Block
          title="Certificates"
          from="Cert Spotter"
          source={certificates}
          links={
            <ToolLink href={`/tools/ssl-checker/?host=${encodeURIComponent(host)}`}>
              Live certificate
            </ToolLink>
          }
        >
          {(data) => <CertificateFacts data={data} host={host} />}
        </Block>

        <Section
          title="Website"
          aside={
            <Links>
              <ToolLink href={`/tools/security-headers/?url=${url}`}>Grade headers</ToolLink>
              <ToolLink href={`/tools/http-headers/?url=${url}`}>All headers</ToolLink>
              <ToolLink href={`/tools/redirect-checker/?url=${url}`}>Follow redirects</ToolLink>
            </Links>
          }
        >
          <Part from="Tranco" source={rank} rows={1}>
            {(entry) => (
              <p>
                {entry ? (
                  <>
                    Number <strong className="tabular">{entry.rank.toLocaleString("en")}</strong> in
                    the Tranco list of the million most popular sites, {formatDay(entry.date)}.
                  </>
                ) : (
                  "Not in the Tranco list of the million most popular sites, like most domains."
                )}
              </p>
            )}
          </Part>
          <Part from="the Internet Archive" source={archive} rows={1}>
            {(capture) =>
              capture ? (
                <p>
                  First archived on{" "}
                  <a
                    href={capture.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-link focus-visible:ring-ring rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                  >
                    {formatDay(capture.at)}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                  , going by the Internet Archive.
                </p>
              ) : (
                <p>The Internet Archive offered no copy of it.</p>
              )
            }
          </Part>
        </Section>

        <Block
          title="Subdomains"
          from="ip.thc.org"
          source={subdomains}
          rows={1}
          links={<ToolLink href={`/tools/subdomain-finder/?domain=${q}`}>All names</ToolLink>}
        >
          {(count) => (
            <p>
              {count === 0 ? (
                "None on file at ip.thc.org. Other sources may know some."
              ) : (
                <>
                  <strong className="tabular">{count.toLocaleString("en")}</strong>{" "}
                  {count === 1 ? "name" : "names"} on file for {domain}, old ones included.
                </>
              )}
            </p>
          )}
        </Block>
      </div>

      <p className="text-muted-foreground text-xs text-pretty">
        Sources: Cloudflare and Google public DNS, Team Cymru for networks, the domain&apos;s own
        registry, Cert Spotter, ip.thc.org, the Internet Archive and Tranco. The site itself is not
        contacted.
      </p>
    </div>
  )
}

function Pointing({ data }: { data: Addresses }) {
  if (data.addresses.length === 0) {
    return (
      <p>
        {data.cname ? (
          <>
            Alias of <Entity value={data.cname} />, which has no A or AAAA record.
          </>
        ) : data.exists ? (
          "The name exists, but it has no A or AAAA record."
        ) : (
          "The name does not exist in DNS."
        )}
      </p>
    )
  }
  return (
    <>
      {data.cname && (
        <p>
          Alias of <Entity value={data.cname} />
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Address</TableHead>
            <TableHead>Network</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.addresses.map(({ ip, asn, holder, special, failed }) => (
            <TableRow key={ip}>
              <TableCell className="align-top whitespace-normal">
                <Entity value={ip} />
              </TableCell>
              <TableCell className="align-top whitespace-normal">
                {asn ? (
                  <>
                    <Entity value={`AS${asn}`} />{" "}
                    <span className="text-muted-foreground">{holder}</span>
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    {special
                      ? `Not on the internet (${special})`
                      : failed
                        ? "Could not check"
                        : "Not announced by any network"}
                  </span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  )
}

function RegistrationFacts({ record, onRetry }: { record: Registration; onRetry: () => void }) {
  if (record.state !== "registered") {
    return (
      <>
        <p>
          <strong>{record.domain}</strong> {describeRegistration(record).text}
        </p>
        {isUnread(record) && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onRetry}
            aria-label="Try the registration sources again"
          >
            Try again
          </Button>
        )}
      </>
    )
  }
  const days = record.expires ? daysLeft(record.expires) : null
  const trouble = record.status
    .map(explainStatus)
    .filter(({ tone }) => tone === "problem" || tone === "watch")
  const otherwise = (field: UnreadField, text: string) =>
    record.unread?.includes(field) ? "See the full record" : text
  const items: Fact[] = [
    {
      label: "Registrar",
      value: record.registrar?.name ?? otherwise("registrar", "Not stated"),
    },
    {
      label: "Holder",
      value: contactName(record.holder) ?? otherwise("holder", missingHolder(record)),
    },
    {
      label: "Expires",
      value:
        record.expires && days !== null ? (
          <>
            {formatDay(record.expires)},{" "}
            {days <= EXPIRY_WARNING_DAYS ? (
              <Badge variant={days < 0 ? "destructive" : "warning"}>{describeDaysLeft(days)}</Badge>
            ) : (
              <span className="text-muted-foreground font-normal">{describeDaysLeft(days)}</span>
            )}
          </>
        ) : (
          otherwise("expires", "No date given")
        ),
    },
    ...(record.created
      ? [
          {
            label: "First registered",
            value: (
              <>
                {formatDay(record.created)}
                <span className="text-muted-foreground font-normal">
                  , {describeAge(record.created)}
                </span>
              </>
            ),
          },
        ]
      : []),
  ]
  return (
    <>
      <Facts items={items} />
      {trouble.map(({ code, tone, meaning }) => (
        <p key={code}>
          <Badge variant={tone === "problem" ? "destructive" : "warning"}>{code}</Badge> {meaning}
        </p>
      ))}
      {record.via === "relay" && (
        <p className="text-muted-foreground text-xs">Read through {record.source?.host}.</p>
      )}
    </>
  )
}

const DNSSEC: Record<Dnssec, string> = {
  signed: "Signed, and the signatures check out",
  unsigned: "Not signed",
  broken: "Broken: validating resolvers refuse this domain",
  unvalidated: "Signed, but the resolver did not confirm it",
}

function Nameservers({ data }: { data: NameserverFacts }) {
  if (data.nameservers.length === 0) return <p>No name servers are set for this domain.</p>
  return (
    <>
      <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {data.nameservers.map((nameserver) => (
          <li key={nameserver}>
            <Entity value={nameserver} />
          </li>
        ))}
      </ul>
      <Facts
        items={[
          ...(data.hosts.length > 0 ? [{ label: "Run by", value: data.hosts.join(", ") }] : []),
          {
            label: "DNSSEC",
            value:
              data.dnssec === "broken" ? (
                <span className="text-destructive">
                  {DNSSEC.broken}
                  {data.reason && ` (${data.reason})`}
                </span>
              ) : (
                DNSSEC[data.dnssec]
              ),
          },
        ]}
      />
    </>
  )
}

function Mail({ data, host }: { data: MailFacts; host: string }) {
  const { exchanges, providers, receivers } = data
  return (
    <>
      {exchanges.length > 0 ? (
        <div>
          <p>
            <strong>{providers.length > 0 ? receivers : "Mail servers"}</strong>
            {data.domain !== host && ` for ${data.domain}`}
          </p>
          <ul>
            {exchanges.slice(0, 3).map((exchange) => (
              <li key={exchange}>
                <Entity value={exchange} />
              </li>
            ))}
            {exchanges.length > 3 && (
              <li className="text-muted-foreground">and {exchanges.length - 3} more</li>
            )}
          </ul>
        </div>
      ) : (
        <p>
          {data.refusesMail
            ? `${data.domain} states that it takes no mail (null MX).`
            : `${data.domain} has no MX record.`}
        </p>
      )}
      <Facts
        className="grid-cols-1 sm:grid-cols-2"
        items={[
          { label: "Who may send", value: describeSpf(data.spf) },
          { label: "What happens to forgeries", value: describeDmarc(data) },
        ]}
      />
      {data.services.length > 0 && (
        <p>
          <span className="text-muted-foreground">Has proved ownership to: </span>
          {data.services.join(", ")}.
        </p>
      )}
    </>
  )
}

function CertificateFacts({ data, host }: { data: Certificates; host: string }) {
  const { newest, valid, complete } = data
  if (!newest) {
    return (
      <p>
        No unexpired certificate for {host} is in the public logs
        {complete ? "." : " that were read."}
      </p>
    )
  }
  return (
    <>
      <Facts
        items={[
          {
            label: complete ? "Newest, issued by" : "Newest found, issued by",
            value: newest.issuer,
          },
          { label: "Issued", value: formatDay(newest.validFrom) },
          {
            label: "Expires",
            value: `${formatDay(newest.validTo)}, ${describeDaysLeft(daysLeft(newest.validTo))}`,
          },
          {
            label: "Unexpired in the logs",
            value: `${complete ? "" : "More than "}${valid.toLocaleString("en")}`,
          },
        ]}
      />
      <p className="text-muted-foreground text-xs">
        Logged when issued. The server may be using another one.
      </p>
    </>
  )
}
