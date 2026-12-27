import type { ReactNode } from "react"
import { AppLink } from "@/components/app-link"
import { Section } from "@/components/net/section"
import type { DshieldReport, SpamReport } from "@/lib/net/providers/abuse"
import { hasStopped, type TorStatus } from "@/lib/net/providers/tor"
import { Gate, State, type Source } from "./parts"
import { plural } from "./verdict"

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-1 py-2.5 sm:grid-cols-[12rem_1fr]">
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  )
}

const Detail = ({ children }: { children: ReactNode }) => (
  <span className="text-muted-foreground block max-w-prose text-pretty">{children}</span>
)

const TOR_WORDS: Record<TorStatus["role"], string> = {
  none: "Not a relay",
  "not-exit": "Not an exit relay",
  exit: "Exit relay",
  relay: "Relay, but not an exit",
}

export const torText = (status: TorStatus) =>
  `${TOR_WORDS[status.role]}${hasStopped(status) ? ", not running now" : ""}`

export function ReputationSection({
  ip,
  version,
  tor,
  dshield,
  spam,
}: {
  ip: string
  version: 4 | 6
  tor: Source<TorStatus>
  dshield: Source<DshieldReport>
  spam: Source<SpamReport>
}) {
  return (
    <Section title="Reputation">
      <dl className="divide-y">
        <Row label="Tor network">
          <Gate source={tor} name="the Tor Project" rows={1}>
            {(status) => <TorRow status={status} />}
          </Gate>
        </Row>
        <Row label="DShield sensors">
          {version === 6 ? (
            <span className="text-muted-foreground">Not checked: DShield covers IPv4 only.</span>
          ) : (
            <Gate source={dshield} name="DShield" rows={1}>
              {(report) => <DshieldRow report={report} />}
            </Gate>
          )}
        </Row>
        <Row label="StopForumSpam">
          <Gate source={spam} name="StopForumSpam" rows={1}>
            {(report) =>
              report.listed ? (
                <>
                  <State tone="bad">{plural(report.times, "report")}</State>
                  <Detail>
                    {report.lastSeen && <>Last on {report.lastSeen}. </>}
                    {report.confidence !== null && (
                      <>They are {Math.round(report.confidence)}% sure it sends spam.</>
                    )}
                  </Detail>
                </>
              ) : (
                <State tone="good">No reports</State>
              )
            }
          </Gate>
        </Row>
        <Row label="Mail and abuse blocklists">
          <AppLink
            href={`/tools/blocklist-check/?q=${encodeURIComponent(ip)}`}
            className="text-link inline-flex min-h-6 items-center underline-offset-4 hover:underline"
          >
            Check it against the DNS blocklists
          </AppLink>
        </Row>
      </dl>
      <p className="text-muted-foreground text-xs text-pretty">
        Sources: Tor Project, SANS ISC DShield (CC BY-NC-SA) and StopForumSpam. No report is not
        proof of good behaviour, and addresses change hands.
      </p>
    </Section>
  )
}

function TorRow({ status }: { status: TorStatus }) {
  const { role, relays } = status
  if (role === "none") return <State tone="neutral">{TOR_WORDS[role]}</State>
  if (role === "not-exit") {
    return (
      <>
        <State tone="neutral">{TOR_WORDS[role]}</State>
        <Detail>Only the exit list answered, so it could still be another kind of relay.</Detail>
      </>
    )
  }
  const stopped = hasStopped(status)
  const first = relays.flatMap((relay) => relay.firstSeen ?? []).sort()[0]
  const last = relays
    .flatMap((relay) => relay.lastSeen ?? [])
    .sort()
    .at(-1)
  return (
    <>
      <State tone={role === "exit" && !stopped ? "bad" : "neutral"}>{torText(status)}</State>
      {relays.length > 0 && (
        <Detail>
          {plural(relays.length, "relay")}:{" "}
          {relays
            .slice(0, 5)
            .map((entry) => entry.nickname)
            .join(", ")}
          {relays.length > 5 && ` and ${relays.length - 5} more`}.{" "}
          {first && `First seen on ${first}. `}
          {stopped && last && `Last seen on ${last}.`}
        </Detail>
      )}
    </>
  )
}

function DshieldRow({ report }: { report: DshieldReport }) {
  const { reports, targets, firstSeen, lastSeen, feeds } = report
  return (
    <>
      {reports > 0 ? (
        <>
          <State tone="bad">{plural(reports, "report")}</State>
          <Detail>
            {plural(targets, "target")} between {firstSeen} and {lastSeen}.
          </Detail>
        </>
      ) : (
        <State tone="good">No reports</State>
      )}
      {feeds.length > 0 && (
        <Detail>
          On {plural(feeds.length, "list")} it follows:{" "}
          {feeds
            .slice(0, 6)
            .map((feed) => `${feed.name} (${feed.lastSeen})`)
            .join(", ")}
          {feeds.length > 6 && ` and ${feeds.length - 6} more`}. Some of them list harmless things,
          such as open resolvers.
        </Detail>
      )}
    </>
  )
}
