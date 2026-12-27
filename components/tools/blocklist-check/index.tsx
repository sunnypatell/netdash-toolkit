"use client"

import { useState } from "react"
import { parseAsString, useQueryState } from "nuqs"
import { ShieldAlert } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { Entity } from "@/components/net/entity"
import { EmptyResult, RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Sentence, plain, type Piece } from "@/components/net/sentence"
import { TargetForm } from "@/components/net/target-form"
import { useRun } from "@/components/net/use-run"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { SaveReport } from "@/components/ui/save-report"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import { heaviest, mergeVerdicts, spamhausLink, tally, type Weight } from "@/lib/net/dnsbl"
import { ownAddress } from "@/lib/net/providers/connection"
import { NetError } from "@/lib/net/request"
import { parseTarget } from "@/lib/net/target"
import { readInput, type Asked } from "./input"
import { OutLink, ListingItem, SubjectDetails, ZoneTable, listingsOf } from "./parts"
import { reportJson, reportRows, reportText, spamhausAsked } from "./report-text"
import { runBlocklistCheck, type Report, type Role, type Subject } from "./run"

const EXAMPLES = ["8.8.8.8", "wikipedia.org", "171.25.193.25"]

const CONSEQUENCE: Record<Subject["kind"], Record<"high" | "medium", string>> = {
  ip: {
    high: "Many mail servers are likely to refuse mail from it until that is fixed.",
    medium: "Some mail servers, sites or firewalls will turn it away until that is fixed.",
  },
  domain: {
    high: "Many mail servers are likely to refuse messages that mention it until that is fixed.",
    medium: "Some mail filters will count it against a message that mentions it.",
  },
}

const GROUPS: { role: Role; title: string; description: string }[] = [
  {
    role: "web",
    title: "Website addresses",
    description:
      "From the A and AAAA records. A shared address can be listed for what a neighbour on it did.",
  },
  {
    role: "mail",
    title: "Mail server addresses",
    description:
      "From the MX records. These receive mail, and mail may leave from other addresses.",
  },
]

export function BlocklistCheck() {
  const [query, setQuery] = useQueryState(
    "q",
    parseAsString.withDefault("").withOptions({ history: "replace" })
  )
  const [invalid, setInvalid] = useState<string | null>(null)
  const asIs = readInput(query)
  const check = useRun<[Asked], Report>(runBlocklistCheck, {
    name: "blocklist-check/check",
    input: asIs.ok ? [asIs.asked] : null,
    worth: ({ subjects }) =>
      subjects.some(({ checks }) =>
        checks.some(({ verdict }) => verdict && verdict.state !== "unchecked")
      ),
  })

  const start = (value: string) => {
    const reading = readInput(value)
    if (!reading.ok) return setInvalid(reading.error)
    // the address found in a pasted line replaces it, so the link never carries the rest
    if (!parseTarget(value)) void setQuery(reading.asked.value)
    setInvalid(null)
    check.run(reading.asked)
  }

  const own = useRun<[], string>(async ({ signal }) => {
    const ip = await ownAddress(signal)
    void setQuery(ip)
    start(ip)
    return ip
  })
  // what somebody types wins over an address that is still being asked for
  const dropOwn = () => {
    if (own.busy || own.error !== null) own.reset()
  }

  const data = check.error === null ? check.data : null
  const listings = data ? data.subjects.flatMap(listingsOf) : []
  const single = data?.kind === "ip" ? data.subjects[0] : undefined
  const names = data?.subjects.filter((subject) => subject.role === "name") ?? []
  const done = data !== null && (data.settled || !check.busy)
  // on the desktop it has its own row, and only a failure there needs the link
  const spamhausMissing = data?.subjects.some(
    (subject) =>
      !spamhausAsked(subject) ||
      subject.checks.some(({ zone, verdict }) => zone.ownResolver && verdict?.state === "unchecked")
  )

  return (
    <div className="tool-container">
      <ToolHeader
        icon={ShieldAlert}
        title="IP and Domain Blocklist Check"
        description="See whether an IP address or domain is on the mail and abuse blocklists"
        actions={
          <>
            <ExportMenu
              name="blocklist-check"
              disabled={!data || check.busy}
              formats={[csvFormat(() => tableOf(data!)), jsonFormat(() => reportJson(data!))]}
            />
            {data && !check.busy && (
              <SaveReport
                name={data.input}
                summary={plain(verdictOf(data))}
                text={() => reportText(data)}
                table={() => tableOf(data)}
                query={{ q: data.input }}
              />
            )}
          </>
        }
      />

      <div className="space-y-3">
        <TargetForm
          label="IP address or domain"
          value={query}
          onChange={(value) => {
            dropOwn()
            void setQuery(value || null)
            setInvalid(null)
          }}
          onRun={(value) => {
            dropOwn()
            start(value)
          }}
          onStop={check.stop}
          busy={check.busy}
          runLabel="Check"
          placeholder="8.8.8.8 or example.com"
          error={invalid}
          examples={EXAMPLES}
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={own.busy || check.busy}
            onClick={own.run}
          >
            Check my own address
          </Button>
          <p role="status" className="text-muted-foreground min-w-0 text-sm break-words">
            {own.busy
              ? "Asking for your public address"
              : own.data
                ? ownNote(own.data)
                : "Asks ipify or icanhazip which address websites see."}
          </p>
        </div>
        {own.error !== null && <OwnAddressError error={own.error} />}
      </div>

      {check.error !== null && <RunError error={check.error} onRetry={() => start(query)} />}

      <div aria-live="polite">
        {data && (
          <p className="text-lg text-pretty">
            {done ? <Sentence pieces={verdictOf(data)} /> : `Checking ${data.input}`}
          </p>
        )}
      </div>

      {!data && !check.busy && check.error === null && (
        <EmptyResult>
          Which lists the address is on, what each one means, and how to get off it. A domain is
          checked together with its website and mail server addresses.
        </EmptyResult>
      )}

      {data && (
        <div className="space-y-8">
          <div className="max-w-prose space-y-2 text-sm text-pretty">
            {single && data.reverse !== undefined && (
              <p>
                {data.reverse ? (
                  <>
                    Its reverse name is <Entity value={data.reverse} />.
                  </>
                ) : (
                  "It has no reverse name. Many mail servers refuse mail from an address without one."
                )}
              </p>
            )}
            {spamhausMissing && (
              <p>
                Not included: Spamhaus, the list most mail servers rely on. It refuses questions
                from public DNS, so look there too:{" "}
                <OutLink
                  href={spamhausLink(data.input)}
                >{`check ${data.input} on spamhaus.org`}</OutLink>
                .
              </p>
            )}
            {single && done && (
              <p>
                <Entity value={single.value} className="font-sans break-words">
                  Everything about {single.value}
                </Entity>
              </p>
            )}
          </div>

          {listings.length > 0 && (
            <Section title="Listed on">
              <ul className="divide-y">
                {listings.map((listing) => (
                  <ListingItem
                    key={`${listing.subject.role} ${listing.subject.value} ${listing.zone.zone}`}
                    listing={listing}
                    showSubject={!single}
                  />
                ))}
              </ul>
            </Section>
          )}

          {single && (
            <Section
              title="Every list"
              aside={
                !check.busy && <CopyButton value={reportText(data)} label="blocklist results" />
              }
            >
              <ZoneTable subject={single} busy={check.busy} />
            </Section>
          )}

          {names.length > 0 && (
            <Section
              title="Domain name"
              description="These lists hold names that appear in spam, phishing and malware."
              aside={
                !check.busy && <CopyButton value={reportText(data)} label="blocklist results" />
              }
            >
              <div className="divide-y">
                {names.map((subject) => (
                  <SubjectDetails
                    key={subject.value}
                    subject={subject}
                    busy={check.busy}
                    open={names.length === 1}
                  />
                ))}
              </div>
            </Section>
          )}

          {GROUPS.map(({ role, title, description }) => {
            const subjects = data.subjects.filter((subject) => subject.role === role)
            if (subjects.length === 0) return null
            return (
              <Section key={role} title={title} description={description}>
                <div className="divide-y">
                  {subjects.map((subject) => (
                    <SubjectDetails key={subject.value} subject={subject} busy={check.busy} />
                  ))}
                </div>
              </Section>
            )
          })}

          {data.notes.length > 0 && (
            <ul className="text-muted-foreground space-y-1 text-sm">
              {data.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}

          {data.sightings.length > 0 && (
            <Section title="Reports from elsewhere">
              <dl className="space-y-3 text-sm">
                {data.sightings.map((sighting) => (
                  <div key={sighting.source}>
                    <dt>
                      <OutLink href={sighting.href}>{sighting.source}</OutLink>
                    </dt>
                    <dd className="text-pretty">
                      {sighting.state === "unchecked" && "Could not check. "}
                      {sighting.text}
                    </dd>
                  </div>
                ))}
              </dl>
            </Section>
          )}

          {done && <Advice report={data} />}
        </div>
      )}
    </div>
  )
}

const ownNote = (ip: string) =>
  ip.includes(":")
    ? `${ip} is your public IPv6 address. No IPv4 address came back.`
    : `${ip} is your public address.`

function OwnAddressError({ error }: { error: unknown }) {
  const offline = error instanceof NetError && error.kind === "offline"
  return (
    <p role="alert" className="max-w-prose text-sm text-pretty">
      <span className="text-destructive">
        {offline
          ? "You are offline, so your public address could not be read."
          : "Your public address could not be read, so nothing was checked."}
      </span>{" "}
      {!offline && (
        <>
          A content blocker or a firewall can cause this.{" "}
          <AppLink
            href="/tools/my-connection/"
            className="text-link underline-offset-4 hover:underline"
          >
            What Is My IP
          </AppLink>{" "}
          asks more services. You can also type the address above.
        </>
      )}
    </p>
  )
}

const tableOf = (report: Report) =>
  toCsv(
    ["Checked", "Where it is used", "List", "Zone", "Result", "Codes", "Detail"],
    reportRows(report)
  )

function verdictOf(report: Report): Piece[] {
  const addresses = report.subjects.filter((one) => one.role === "web" || one.role === "mail")
  const askedFor = report.subjects.filter((one) => !addresses.includes(one))
  const own = tally(
    (askedFor[0]?.checks ?? []).map((_, index) =>
      mergeVerdicts(askedFor.map((one) => one.checks[index].verdict))
    )
  )
  const onLists = askedFor.filter((one) => listingsOf(one).length > 0)
  const subject = (onLists.length > 0 ? onLists : askedFor).map((one) => one.value)
  const isAre = subject.length > 1 ? "are" : "is"
  const all = [...new Set(addresses.map((one) => one.value))]
  const total = all.length
  const reached = new Set(
    addresses
      .filter((one) => tally(one.checks.map(({ verdict }) => verdict)).checked > 0)
      .map((one) => one.value)
  )
  const silent = all.filter((value) => !reached.has(value))
  const listed = new Set(
    addresses.filter((one) => listingsOf(one).length > 0).map((one) => one.value)
  ).size
  const lists = report.kind === "ip" ? "lists" : "domain lists"

  if (!report.settled && own.checked + own.unchecked === 0 && listed === 0) {
    return [`Stopped before any list had answered for ${report.input}.`]
  }

  const sentences: Piece[][] = []
  if (!report.settled) sentences.push(["Stopped before every list had answered."])
  if (own.listed > 0 && !subject.includes(report.input)) {
    sentences.push([{ strong: report.input }, " sits inside a listed domain."])
  }
  // at most the name and the domain it sits in
  const who = subject.flatMap((value, index): Piece[] =>
    index > 0 ? [" and ", { strong: value }] : [{ strong: value }]
  )
  sentences.push(
    own.checked === 0
      ? [...who, ` could not be checked. None of the ${lists} gave an answer that can be trusted.`]
      : [
          ...who,
          ` ${isAre} on `,
          {
            strong:
              own.listed === 0 ? `none of the ${own.checked}` : `${own.listed} of ${own.checked}`,
          },
          ` ${lists} that could be checked.`,
        ]
  )
  if (own.checked > 0 && own.unchecked > 0) {
    sentences.push([`${own.unchecked === 1 ? "One" : own.unchecked} more could not be checked.`])
  }
  if (report.missing) {
    sentences.push([`${report.missing} does not exist in DNS, so check the spelling.`])
  }
  if (reached.size > 0 && listed === 0) {
    sentences.push([
      total === 1
        ? "No listing was found for its address."
        : `No listing was found for ${silent.length > 0 ? `${reached.size} of ` : ""}its ${total} addresses.`,
    ])
  }
  if (listed > 0) {
    sentences.push(
      total === 1
        ? ["Its address ", { strong: "is listed" }, "."]
        : [
            `Of its ${total} addresses, `,
            { strong: String(listed) },
            ` ${listed === 1 ? "is" : "are"} listed.`,
          ]
    )
  }
  if (report.settled && silent.length > 0) {
    sentences.push([
      silent.length > 2
        ? `${silent.length} of the addresses could not be checked on any list.`
        : `${silent.join(" and ")} could not be checked on any list.`,
    ])
  }
  const effect = consequence(askedFor, addresses)
  if (effect) sentences.push([effect])
  return sentences.flatMap((sentence, index) => (index > 0 ? [" ", ...sentence] : sentence))
}

const worstOf = (subjects: readonly Subject[]): Weight | null => {
  const listings = subjects.flatMap(listingsOf)
  return listings.length > 0 ? heaviest(listings.map((one) => one.verdict.weight)) : null
}

// what the worst listing means in practice, which depends on what is listed
function consequence(askedFor: readonly Subject[], addresses: readonly Subject[]): string {
  const own = worstOf(askedFor)
  const theirs = worstOf(addresses)
  if (own === "high" || own === "medium") return CONSEQUENCE[askedFor[0].kind][own]
  if (theirs === "high" || theirs === "medium") {
    return "That matters most if mail for the domain leaves from there."
  }
  if (own === null && theirs === null) return ""
  return own === "low" || theirs === "low"
    ? "That is minor. Few systems act on it alone."
    : `The listing only describes the ${own && askedFor[0].kind === "domain" ? "domain" : "address"}. It does not accuse it of anything.`
}

function Advice({ report }: { report: Report }) {
  return (
    <div className="text-muted-foreground max-w-prose space-y-2 text-sm text-pretty">
      {report.dynamic && (
        <p>
          The reverse name <Entity value={report.reverse!} className="text-xs" /> looks like a home
          or mobile line. Those are normally on policy lists such as the Spamhaus PBL. It means mail
          should go through the provider&apos;s mail server, not that the line did something wrong.
        </p>
      )}
      {report.kind === "ip" && !report.dynamic && (
        <p>
          Home, mobile and other dynamic ranges are normally on policy lists such as the Spamhaus
          PBL. That is expected, and only matters if the address sends mail directly.
        </p>
      )}
      {report.kind === "domain" && (
        <p>
          To find the address your mail really leaves from, paste the headers of a sent message into
          the{" "}
          <AppLink
            href="/tools/email-header-analyzer/"
            className="text-link underline-offset-4 hover:underline"
          >
            Email Header Analyzer
          </AppLink>
          , then check that address here.
        </p>
      )}
      <p>
        A list counts as checked only after it gives the right answer for its own test entries
        through the same DNS resolver.
      </p>
    </div>
  )
}
