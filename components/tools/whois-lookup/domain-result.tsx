import { AppLink } from "@/components/app-link"
import { Entity } from "@/components/net/entity"
import { RawOutput } from "@/components/net/raw-output"
import { Facts, Section, type Fact } from "@/components/net/section"
import { SourceNote } from "@/components/net/source-note"
import { Badge } from "@/components/ui/badge"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { SaveReport } from "@/components/ui/save-report"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  EXPIRY_WARNING_DAYS,
  daysLeft,
  describeAge,
  describeDaysLeft,
  describeRegistration,
  missingHolder,
  formatDay,
} from "@/lib/net/rdap/describe"
import type { Registration } from "@/lib/net/rdap/registration"
import type { UnreadField } from "@/lib/net/rdap/whois-text"
import { lookupHref } from "@/lib/net/target"
import { factText } from "@/lib/projects/saved-report"
import { contactName, explainStatus, type StatusTone } from "@/lib/rdap"
import { AbuseLine, Contacts, WebLink } from "./contacts"

const TONE: Record<StatusTone, "success" | "secondary" | "warning" | "destructive" | "outline"> = {
  ok: "success",
  lock: "secondary",
  watch: "warning",
  problem: "destructive",
  neutral: "outline",
}

function ExpiryDate({ iso }: { iso: string }) {
  const days = daysLeft(iso)
  return (
    <>
      {formatDay(iso)},{" "}
      {days <= EXPIRY_WARNING_DAYS ? (
        <Badge variant={days < 0 ? "destructive" : "warning"}>{describeDaysLeft(days)}</Badge>
      ) : (
        <span className="text-muted-foreground font-normal">{describeDaysLeft(days)}</span>
      )}
    </>
  )
}

function dateFact(label: string, iso: string | undefined, extra: string | null): Fact[] {
  return iso
    ? [
        {
          label,
          value: (
            <>
              {formatDay(iso)}
              {extra && <span className="text-muted-foreground font-normal">, {extra}</span>}
            </>
          ),
        },
      ]
    : []
}

function factsOf(record: Registration): Fact[] {
  const { registrar, holder } = record
  const holderText = contactName(holder)
  const isUnread = (field: UnreadField) => record.unread?.includes(field)
  const otherwise = (field: UnreadField, text: string) =>
    isUnread(field) ? "See the raw answer below" : text
  return [
    ...(registrar?.name || registrar?.url
      ? [
          {
            label: "Registrar",
            value: registrar.url ? (
              <WebLink href={registrar.url}>{registrar.name ?? registrar.url}</WebLink>
            ) : (
              registrar.name
            ),
          },
        ]
      : isUnread("registrar")
        ? [{ label: "Registrar", value: otherwise("registrar", "") }]
        : []),
    {
      label: "Holder",
      value: holderText ?? otherwise("holder", missingHolder(record)),
    },
    {
      label: "Expires",
      value: record.expires ? (
        <ExpiryDate iso={record.expires} />
      ) : (
        otherwise("expires", "No date given")
      ),
    },
    ...dateFact(
      "First registered",
      record.created,
      record.created ? describeAge(record.created) : null
    ),
    ...dateFact("Last changed", record.updated, null),
    {
      label: "DNSSEC",
      value:
        record.signed === null
          ? otherwise("signed", "Not stated")
          : record.signed
            ? "Signed"
            : "Not signed",
    },
    ...(isUnread("nameservers")
      ? [{ label: "Name servers", value: otherwise("nameservers", "") }]
      : []),
    ...(registrar?.ianaId
      ? [{ label: "Registrar IANA number", value: registrar.ianaId, mono: true }]
      : []),
  ]
}

const savedText = (record: Registration) =>
  factText([
    ["Domain", record.domain],
    ["Registrar", record.registrar?.name ?? record.registrar?.url],
    ["Registrar IANA number", record.registrar?.ianaId],
    ["Holder", contactName(record.holder)],
    ["Expires", record.expires && formatDay(record.expires)],
    ["First registered", record.created && formatDay(record.created)],
    ["Last changed", record.updated && formatDay(record.updated)],
    ["DNSSEC", record.signed === null ? null : record.signed ? "Signed" : "Not signed"],
    ["Status codes", record.status.join(", ")],
    ["Name servers", record.nameservers.join(", ")],
    ["Report abuse to", record.abuse.join(", ")],
    ["Held back", record.withheld.join(", ")],
    ["Read from", record.source?.host],
  ])

export function DomainResult({
  host,
  answer,
  record,
  pending,
  at,
}: {
  host: string
  answer: string
  record: Registration
  // the registrar's own record is still on its way
  pending: boolean
  at?: number
}) {
  const { text, flag } = describeRegistration(record)
  const registered = record.state === "registered"

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="min-w-0 flex-1 basis-80 text-lg text-pretty">
            <strong className="break-all">{record.unicode ?? record.domain}</strong> {text}{" "}
            {flag && (
              <Badge
                variant={flag.tone === "bad" ? "destructive" : "warning"}
                className="align-middle"
              >
                {flag.label}
              </Badge>
            )}
          </p>
          {record.state !== "unknown" && (
            <div className="flex flex-wrap gap-2">
              <ExportMenu name={`whois-${record.domain}`} formats={[jsonFormat(() => record)]} />
              <SaveReport
                name={record.domain}
                summary={answer}
                text={() => savedText(record)}
                query={{ q: host }}
                disabled={pending}
              />
            </div>
          )}
        </div>
        {host !== record.domain && (
          <p className="text-muted-foreground text-sm">
            {host} is a name under {record.domain}, which is the part that gets registered.
          </p>
        )}
      </div>

      {registered && (
        <Section title="Registration">
          <Facts items={factsOf(record)} />
          <AbuseLine emails={record.abuse} />
        </Section>
      )}

      {record.status.length > 0 && (
        <Section title="Status codes">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>What it means</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {record.status.map(explainStatus).map(({ code, tone, meaning }) => (
                <TableRow key={code}>
                  <TableCell className="align-top">
                    <Badge variant={TONE[tone]}>{code}</Badge>
                  </TableCell>
                  <TableCell className="whitespace-normal">{meaning}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}

      {record.nameservers.length > 0 && (
        <Section
          title="Name servers"
          aside={<CopyButton value={record.nameservers.join("\n")} label="name servers" />}
        >
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-x-6 gap-y-1 text-sm">
            {record.nameservers.map((nameserver) => (
              <li key={nameserver}>
                <Entity value={nameserver} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {registered && (
        <Section
          title="Contacts"
          aside={pending ? "Asking the registrar for its own record" : undefined}
        >
          <Contacts
            contacts={record.contacts}
            withheld={record.withheld}
            unread={record.unread?.includes("contacts")}
            relay={record.partial ? record.source?.host : undefined}
          />
        </Section>
      )}

      <div className="space-y-3">
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {[
            [lookupHref(record.domain), `Full report on ${record.domain}`],
            [`/tools/dns-tools/?name=${encodeURIComponent(record.domain)}`, "DNS records"],
            [
              `/tools/lookalike-domains/?q=${encodeURIComponent(record.domain)}`,
              "Lookalike domains",
            ],
          ].map(([href, label]) => (
            <AppLink
              key={href}
              href={href}
              className="text-link focus-visible:ring-ring min-h-6 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
            >
              {label}
            </AppLink>
          ))}
        </p>
        {record.raw.map(({ host: from, text: raw }, index) => (
          <RawOutput key={index} label={`Raw answer from ${from}`} text={raw} />
        ))}
        {record.attempts.length > 0 && (
          <ul className="text-muted-foreground text-xs">
            {record.attempts.map((failed, index) => (
              <li key={index}>
                {failed.host}: {failed.reason}.
              </li>
            ))}
          </ul>
        )}
        {record.source ? (
          <SourceNote source={record.source.host} href={record.source.url} at={at}>
            {record.via === "relay" &&
              "A public WHOIS relay, because no registry server could be read from this page."}
          </SourceNote>
        ) : (
          record.via === "dns" &&
          record.state !== "unknown" && <SourceNote source="public DNS resolvers" at={at} />
        )}
      </div>
    </div>
  )
}
