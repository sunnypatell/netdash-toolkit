"use client"

import { Suspense, lazy, useEffect } from "react"
import { MapPin, RotateCw } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { Entity } from "@/components/net/entity"
import { FindingList } from "@/components/net/findings"
import { LoadingRows, RunError } from "@/components/net/run-status"
import { Facts, Section, type Fact } from "@/components/net/section"
import { useRun } from "@/components/net/use-run"
import { Answer } from "@/components/ui/answer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { SaveReport } from "@/components/ui/save-report"
import { ToolHeader } from "@/components/ui/tool-header"
import { useIsElectron } from "@/components/use-is-electron"
import { findingsToText } from "@/lib/findings"
import {
  connectionClues,
  edgePlaceText,
  familyOf,
  placeText,
  readConnection,
  seenAddresses,
  uncheckedClues,
  type AddressState,
  type ConnectionReport,
} from "@/lib/net/providers/connection"
import { lookupHref } from "@/lib/net/target"
import { factText, paragraphs } from "@/lib/projects/saved-report"
import { localTimeZone } from "@/lib/timezones"
import { cn } from "@/lib/utils"
import type { Family } from "@/types/desktop"
import { WebRtcTest } from "./webrtc-test"

const BrowserFacts = lazy(() => import("./browser-facts"))
const ThisDevice = lazy(() => import("./this-device"))

export function MyConnection() {
  const desktop = useIsElectron()
  const { run, busy, data, error } = useRun<[], ConnectionReport>(({ signal, update }) =>
    readConnection(signal, update)
  )

  useEffect(() => run(), [run])

  const report = data ?? {}
  const seen = seenAddresses(report)
  const summary = describe(report)
  const spoken = `Websites see ${seen.join(" and ")}. ${summary}`
  const failed = error !== null && seen.length === 0

  return (
    <div className="tool-container">
      <ToolHeader
        icon={MapPin}
        title="What Is My IP"
        description="Your public address, who provides it, and what a website learns when you visit"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" onClick={run} disabled={busy}>
              <RotateCw aria-hidden="true" />
              {busy ? "Checking" : "Check again"}
            </Button>
            <ExportMenu
              name="my-connection"
              disabled={seen.length === 0}
              formats={[jsonFormat(() => report)]}
            />
            {seen.length > 0 && (
              <SaveReport
                name={seen.join(" and ")}
                summary={spoken}
                text={() => savedText(report)}
                disabled={busy}
              />
            )}
          </>
        }
      />

      {failed ? (
        <RunError error={error} onRetry={run} />
      ) : (
        <div className="space-y-8" aria-busy={busy}>
          <div className="space-y-5">
            <dl className="space-y-4">
              <Address family={4} state={report.v4} preferred={prefers(report) === 4} />
              <Address family={6} state={report.v6} preferred={prefers(report) === 6} />
            </dl>
            <Answer spoken={busy ? "" : spoken} className="min-h-7">
              {summary}
            </Answer>
          </div>

          <Section title="Your connection">
            <ConnectionFacts report={report} busy={busy} />
          </Section>

          <Section title="VPN, proxy or shared address">
            <Clues report={report} busy={busy} />
          </Section>

          {desktop && (
            <Suspense fallback={<LoadingRows rows={2} />}>
              <ThisDevice />
            </Suspense>
          )}

          {/* a leak test done before this check may belong to another connection */}
          <WebRtcTest key={report.at} />

          <Suspense fallback={<LoadingRows rows={8} />}>
            <BrowserFacts place={report.place} />
          </Suspense>
        </div>
      )}
    </div>
  )
}

function savedText(report: ConnectionReport): string {
  const { v4, v6, edge, trace, names = {} } = report
  const address = (family: Family, state?: AddressState) =>
    state?.status === "found" ? state.ip : state && MISSING[state.status][family][0]
  return paragraphs(
    factText([
      ["IPv4", address(4, v4)],
      ["IPv6", address(6, v6)],
      ...seenAddresses(report).map((ip) => [`Reverse name of ${ip}`, names[ip]] as const),
      ["Nearest Cloudflare site", edge?.colo?.city ?? edge?.colo?.code ?? trace?.colo],
    ]),
    findingsToText(connectionClues(report, localTimeZone(), report.at ?? 0))
  )
}

const MISSING: Record<
  Exclude<AddressState["status"], "found">,
  Record<Family, [string, string]>
> = {
  none: {
    4: ["No IPv4", "Services that only speak IPv4 cannot be reached from this network."],
    6: [
      "No IPv6",
      "Services that only speak IPv6 cannot be reached from this network. Almost every site also has IPv4.",
    ],
  },
  stalled: {
    4: ["IPv4 does not answer", "Requests leave and nothing comes back."],
    6: [
      "IPv6 is broken here",
      "Requests leave and nothing comes back, which makes some sites slow to open. Restart the router, or turn IPv6 off on it.",
    ],
  },
  unknown: {
    4: ["Could not check", "The services were blocked or are down. A content blocker can do this."],
    6: ["Could not check", "The services were blocked or are down. A content blocker can do this."],
  },
}

function Address({
  family,
  state,
  preferred,
}: {
  family: Family
  state?: AddressState
  preferred: boolean
}) {
  return (
    <div>
      <dt className="text-muted-foreground flex min-h-6 items-center gap-2 text-sm">
        IPv{family}
        {preferred && <Badge variant="outline">Used first</Badge>}
      </dt>
      <dd className={cn("mt-1", family === 4 ? "min-h-10" : "min-h-8")}>
        {state === undefined ? (
          <span className="bg-muted text-muted-foreground inline-flex h-9 w-56 max-w-full animate-pulse items-center rounded px-3 text-sm">
            Asking
          </span>
        ) : state.status === "found" ? (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span
              className={cn(
                "tabular min-w-0 font-mono font-semibold tracking-tight break-all",
                family === 4 ? "text-3xl sm:text-4xl" : "text-xl sm:text-2xl"
              )}
            >
              {state.ip}
            </span>
            <span className="flex items-center gap-1">
              <CopyButton value={state.ip} label={`IPv${family} address`} size="icon" />
              <Button asChild variant="link" size="sm">
                <AppLink href={lookupHref(state.ip)}>
                  Look it up<span className="sr-only">: {state.ip}</span>
                </AppLink>
              </Button>
              <Button asChild variant="link" size="sm">
                <AppLink href={`/tools/blocklist-check/?q=${encodeURIComponent(state.ip)}`}>
                  Check the blocklists<span className="sr-only">: {state.ip}</span>
                </AppLink>
              </Button>
            </span>
          </span>
        ) : (
          <>
            <span className="text-lg font-medium">{MISSING[state.status][family][0]}</span>
            <span className="text-muted-foreground block max-w-prose text-sm text-pretty">
              {MISSING[state.status][family][1]}
            </span>
          </>
        )}
      </dd>
    </div>
  )
}

// only worth saying when the browser had a choice
function prefers({ v4, v6, edge, trace }: ConnectionReport): Family | null {
  const used = edge?.ip ?? trace?.ip
  return used && v4?.status === "found" && v6?.status === "found" ? familyOf(used) : null
}

function describe(report: ConnectionReport): string {
  const [first] = seenAddresses(report)
  if (!first) return ""
  const asn = report.edge?.asn ?? report.place?.asn
  const provider = report.edge?.provider ?? report.place?.provider
  const { place, edge } = report
  const where = (place && placeText(place)) || (edge && edgePlaceText(edge))
  // "belongs to" and not "your provider is": behind a vpn those are two companies
  const owner = provider && `belongs to ${provider}${asn ? ` (AS${asn})` : ""}`
  const parts = [owner, where && `points to ${where}`].filter(Boolean)
  return parts.length > 0 ? `Your address ${parts.join(" and ")}.` : ""
}

function ConnectionFacts({ report, busy }: { report: ConnectionReport; busy: boolean }) {
  const { edge, trace, place, names = {} } = report
  const facts: Fact[] = []
  const asn = edge?.asn ?? place?.asn
  const provider = edge?.provider ?? place?.provider
  const missing = edge || place ? "Unknown" : "Could not check"

  if (provider || asn) {
    facts.push({
      label: "Provider",
      value: (
        <>
          {provider} {asn && <Entity value={`AS${asn}`} />}
        </>
      ),
    })
  } else if (!busy) facts.push({ label: "Provider", value: missing })
  const rough = place ? placeText(place) : ""
  const second = edge && edgePlaceText(edge)
  if (rough || second) {
    facts.push({
      label: "Approximate location",
      value: (
        <>
          {rough || second}
          {rough && second && edge?.city && edge.city !== place?.city && (
            <span className="text-muted-foreground block text-xs font-normal">
              Cloudflare says {second}
            </span>
          )}
        </>
      ),
    })
  } else if (!busy) facts.push({ label: "Approximate location", value: missing })
  for (const ip of seenAddresses(report)) {
    const name = names[ip]
    // null is an answer, undefined is a lookup that failed or is still running
    if (name === undefined && busy) continue
    facts.push({
      label: `Reverse name, IPv${familyOf(ip)}`,
      value: name ? <Entity value={name} /> : name === null ? "None set" : "Could not check",
    })
  }
  const code = edge?.colo?.code ?? trace?.colo
  if (code) {
    facts.push({
      label: "Nearest Cloudflare site",
      value: edge?.colo?.city ? `${edge.colo.city} (${code})` : code,
    })
  }
  if (trace?.tls) {
    facts.push({
      label: "Encryption",
      value: `${trace.tls.replace("TLSv", "TLS ")}${trace.postQuantum ? ", post-quantum key exchange" : ""}`,
    })
  }

  if (facts.length === 0) return <LoadingRows rows={2} label="Asking who provides this address" />
  return (
    <div className="space-y-3">
      <Facts items={facts} className="grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))]" />
      {(rough || second) && (
        <p className="text-muted-foreground max-w-prose text-xs text-pretty">
          The location is where databases place the address, not where your device is.
          {place?.accuracyKm
            ? ` This one claims to be right to within ${place.accuracyKm} km, and is often the provider's nearest hub.`
            : place && !edge?.city
              ? " This one only knows the country."
              : ""}{" "}
          {place &&
            "Location from GeoJS, which uses GeoLite data created by MaxMind (maxmind.com). "}
          {edge && `Provider${rough ? "" : ", location"} and connection details from Cloudflare.`}
        </p>
      )}
    </div>
  )
}

function Clues({ report, busy }: { report: ConnectionReport; busy: boolean }) {
  const clues = connectionClues(report, localTimeZone(), report.at ?? 0)
  if (busy && clues.length === 0) return <LoadingRows rows={2} label="Looking for signs" />
  // every source failing is not the same as every source finding nothing
  const checked = [report.edge, report.trace, report.place].some(Boolean)
  const unchecked = busy || !checked ? [] : uncheckedClues(report)
  return (
    <div className="space-y-3">
      <FindingList
        findings={clues}
        empty={
          !checked
            ? "Could not check, because the services that describe the address did not answer."
            : unchecked.length > 0
              ? "No sign in what could be checked."
              : "No sign of a VPN, proxy, Tor or hosting company. That is no proof: a VPN that ends in someone's home looks the same."
        }
      />
      {unchecked.length > 0 && (
        <p className="text-muted-foreground text-sm text-pretty">
          Could not check {new Intl.ListFormat("en-GB").format(unchecked)}.
        </p>
      )}
      {clues.every((clue) => clue.id !== "cgnat") && (
        <p className="text-muted-foreground max-w-prose text-sm text-pretty">
          To see whether you share this address with other customers (carrier-grade NAT), open your
          router&apos;s status page. If its WAN address is different from the one above, or lies
          between 100.64.0.0 and 100.127.255.255, you do, and port forwarding will not work.
        </p>
      )}
    </div>
  )
}
