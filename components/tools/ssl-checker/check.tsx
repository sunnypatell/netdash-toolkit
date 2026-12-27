"use client"

import { Suspense, lazy, useState } from "react"
import { Entity } from "@/components/net/entity"
import { FindingList } from "@/components/net/findings"
import { ProbeNote } from "@/components/net/probe-note"
import { RawOutput } from "@/components/net/raw-output"
import { EmptyResult, LoadingRows, RunError } from "@/components/net/run-status"
import { Facts, Section, type Fact } from "@/components/net/section"
import { SourceNote } from "@/components/net/source-note"
import { TargetForm } from "@/components/net/target-form"
import { useRun } from "@/components/net/use-run"
import { ChainView } from "@/components/tools/certificate-decoder/chain-view"
import { NameList } from "@/components/tools/certificate-decoder/name-list"
import { ValidityBar } from "@/components/tools/certificate-decoder/validity-bar"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { ResultCard } from "@/components/ui/result-card"
import { SaveReport } from "@/components/ui/save-report"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useIsElectron } from "@/components/use-is-electron"
import { issuedCertificates } from "@/lib/cert-transparency"
import { findingsToText, type Finding } from "@/lib/findings"
import {
  caaPolicy,
  checkTls,
  opensslCommand,
  parseTargetList,
  parseTlsTarget,
  placeFindings,
  targetLabel,
  type TlsCheck,
  type TlsTarget,
  type Vantage,
} from "@/lib/net/providers/tls"
import { NetError, describeNetError } from "@/lib/net/request"
import { hiddenReason } from "@/lib/net/special-use"
import { factText, paragraphs } from "@/lib/projects/saved-report"
import { buildChains, type Chain } from "@/lib/x509/chain"
import { formatDay, formatMinute, validityText } from "@/lib/x509/dates"
import {
  caaFindings,
  caaText,
  findServed,
  hstsText,
  issuedFindings,
  servedFindings,
  tlsVerdict,
  type CaaPolicy,
  type IssuedList,
  type Verdict,
} from "@/lib/x509/live"
import { isAddress } from "@/lib/x509/names"
import { calendarFormat, isoDates, readable } from "./exports"
import { IssuedSection } from "./issued"
import { Reminder } from "./reminder"
import { VerdictLine } from "./verdict-line"

const FullCertificate = lazy(() => import("./full-certificate"))

type Part<T> =
  | { state: "waiting" }
  | { state: "skipped" }
  | { state: "ok"; data: T }
  | { state: "failed"; error: unknown }

interface Report {
  target: TlsTarget
  live: Part<TlsCheck>
  chain: Chain | null
  issued: Part<IssuedList>
  caa: Part<CaaPolicy>
}

const EXAMPLES = [
  "example.com",
  "expired.badssl.com",
  "wrong.host.badssl.com",
  "imap.gmail.com:993",
]

const VANTAGES: Record<Vantage, string> = {
  here: "From this machine",
  one: "From one place",
  three: "From three places",
}

export default function CheckPanel({
  host,
  onHostChange,
  onList,
}: {
  host: string
  onHostChange: (host: string) => void
  onList: (hosts: string) => void
}) {
  const desktop = useIsElectron()
  const [chosen, setChosen] = useState<Vantage | null>(null)
  const [invalid, setInvalid] = useState<string | null>(null)
  const asIs = parseTlsTarget(host, desktop)

  const check = useRun<[TlsTarget, Vantage], Report>(
    async ({ signal, update }, target, vantage) => {
      // names that only exist inside a network are nobody else's business
      const listed = !isAddress(target.host) && hiddenReason(target.host) === null
      const open = { state: listed ? "waiting" : "skipped" } as const
      let report: Report = {
        target,
        live: { state: "waiting" },
        chain: null,
        issued: open,
        caa: open,
      }
      const settle = async <K extends "live" | "issued" | "caa">(
        key: K,
        work: Promise<unknown>
      ) => {
        const part = await work.then(
          (data) => ({ state: "ok", data }) as Report[K],
          (error: unknown) => {
            signal.throwIfAborted()
            return { state: "failed", error } as Report[K]
          }
        )
        report = { ...report, [key]: part }
        update(report)
      }
      update(report)
      const connect = async () => {
        const live = await checkTls(target, vantage, signal)
        const chain = live.chain?.length ? (await buildChains(live.chain))[0] : null
        report = { ...report, chain }
        return live
      }
      await Promise.all([
        settle("live", connect()),
        ...(listed
          ? [
              settle("issued", issuedCertificates(target.host, signal)),
              settle("caa", caaPolicy(target.host, signal)),
            ]
          : []),
      ])
      return report
    },
    {
      name: "ssl-checker/check",
      input: "error" in asIs ? null : [asIs, "one"],
      // the vantage is not in the address, so the picker takes it from the answer
      by: targetLabel,
      worth: ({ live }) => live.state === "ok",
    }
  )
  const from = chosen ?? check.asked?.[1] ?? (desktop ? "here" : "one")

  const start = (value: string) => {
    // a list, or one host inside a command or a config line
    const several = /[\s,;]/.test(value.trim())
    const found = several ? parseTargetList(value, from === "here").targets : []
    if (found.length > 1) return onList(found.map(targetLabel).join(" "))
    const target = found.length === 1 ? found[0] : parseTlsTarget(value, from === "here")
    if ("error" in target) {
      // an old answer under a new host's error reads as if it were about that host
      check.reset()
      return setInvalid(target.error)
    }
    setInvalid(null)
    // a pasted link can carry a password or a token, and this field is in the address bar
    onHostChange(targetLabel(target))
    check.run(target, from)
  }

  const { data } = check
  return (
    <div className="space-y-6">
      <TargetForm
        label="Host name"
        value={host}
        onChange={(value) => {
          onHostChange(value)
          setInvalid(null)
        }}
        onRun={start}
        onStop={check.stop}
        busy={check.busy}
        runLabel="Check"
        placeholder="example.com or mail.example.com:993"
        error={invalid}
        examples={EXAMPLES}
      >
        <Select value={from} onValueChange={(value) => setChosen(value as Vantage)}>
          <SelectTrigger className="h-10 w-auto" aria-label="Where to check from">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(VANTAGES) as Vantage[])
              .filter((vantage) => vantage !== "here" || desktop)
              .map((vantage) => (
                <SelectItem key={vantage} value={vantage}>
                  {VANTAGES[vantage]}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </TargetForm>

      <div aria-live="polite" aria-busy={check.busy}>
        {data && <Headline report={data} busy={check.busy} />}
      </div>

      {!data && !check.busy && check.error === null && (
        <EmptyResult>
          Whether the certificate is trusted, covers the name and has time left, and exactly what to
          change when it is not.
        </EmptyResult>
      )}
      {check.error !== null && <RunError error={check.error} onRetry={() => start(host)} />}
      {data?.live.state === "failed" && (
        <RunError error={data.live.error} onRetry={() => start(host)} />
      )}
      {data && <Results report={data} busy={check.busy} at={check.at} />}
    </div>
  )
}

const loggedAs = ({ live, issued }: Report) =>
  live.state === "ok" && issued.state === "ok"
    ? findServed(issued.data, live.data.seen.certificate)
    : undefined

function headline(report: Report, busy: boolean): Verdict {
  const { live, issued, target } = report
  if (live.state === "ok") {
    return tlsVerdict(live.data.seen, live.data.at, loggedAs(report)?.revoked)
  }
  if (live.state === "waiting") {
    return {
      tone: "unknown",
      sentence: busy
        ? `Connecting to ${targetLabel(target)}`
        : "Stopped before the server answered.",
    }
  }
  const newest = issued.state === "ok" ? issued.data.certificates[0] : undefined
  return {
    tone: "unknown",
    sentence: newest
      ? `The live certificate could not be checked. The newest one in the public logs for ${target.host} ends on ${formatDay(newest.validTo)}, but the server may be sending another.`
      : "The live certificate could not be checked.",
  }
}

function Headline({ report, busy }: { report: Report; busy: boolean }) {
  return <VerdictLine verdict={headline(report, busy)} />
}

const partText = <T,>(part: Part<T>, busy: boolean, show: (data: T) => string) => {
  if (part.state === "ok") return show(part.data)
  if (part.state === "failed") return `Could not check: ${describeNetError(part.error).title}`
  return part.state === "waiting" && busy ? "Checking" : "Not checked"
}

function collectFindings(report: Report): Finding[] {
  const { live, issued, caa, target } = report
  if (live.state !== "ok") return []
  const { seen, at } = live.data
  const { certificate } = seen
  const findings = [...servedFindings(seen, at), ...placeFindings(live.data)]
  if (issued.state === "ok") {
    findings.push(...issuedFindings(issued.data, certificate, target.host, at))
  }
  if (caa.state === "ok" && certificate) {
    findings.push(...caaFindings(caa.data, loggedAs(report), target.host))
  }
  return findings
}

// an empty list means "all clear" only for what was really checked
function nothingToFix({ live, issued, caa }: Report, busy: boolean): string {
  if (busy) return "Nothing so far. The certificate logs and CAA are still being checked."
  const missed = [
    ...(live.state === "ok" && live.data.seen.trust === "unchecked"
      ? ["trust", "protocol", "HSTS"]
      : []),
    ...(issued.state === "failed" || issued.state === "waiting" ? ["the certificate logs"] : []),
    ...(caa.state === "failed" || caa.state === "waiting" ? ["CAA"] : []),
  ]
  return missed.length > 0
    ? `Nothing in what was checked. Not checked: ${missed.join(", ")}.`
    : "Nothing. The certificate and its setup are in order."
}

const CHECKED_BY: Record<TlsCheck["source"], string> = {
  globalping: "a Globalping probe",
  networkcalc: "NetworkCalc",
  desktop: "this computer",
}

function savedText(report: Report, { seen, source }: TlsCheck): string {
  const { certificate } = seen
  return paragraphs(
    findingsToText(collectFindings(report)),
    factText([
      ["Issuer", certificate?.issuer],
      ["Valid from", certificate && formatMinute(certificate.validFrom)],
      ["Valid until", certificate && formatMinute(certificate.validTo)],
      ["Names", certificate?.names.join(", ")],
      ["Key", certificate?.key.label],
      ["Signature", certificate?.signature],
      ["Serial number", certificate?.serial],
      ["SHA-256 fingerprint", certificate?.sha256],
      ["Protocol", seen.protocol?.replace("TLSv", "TLS ")],
      ["Cipher", seen.cipher],
      ["Address", seen.ip],
      ["HSTS", report.target.port === 443 ? hstsText(seen.hsts, seen.trust) : null],
      ["CAA", partText(report.caa, false, caaText)],
      ["Checked by", CHECKED_BY[source]],
    ])
  )
}

function Results({ report, busy, at }: { report: Report; busy: boolean; at: number | null }) {
  const { target, live, issued, caa } = report
  const check = live.state === "ok" ? live.data : null
  const seen = check?.seen
  const certificate = seen?.certificate ?? null
  const now = check?.at ?? at ?? 0
  const label = targetLabel(target)
  const reminders = certificate
    ? calendarFormat(
        [
          {
            host: label,
            issuer: certificate.issuer,
            validTo: certificate.validTo,
            id: certificate.sha256,
          },
        ],
        now
      )
    : []

  const connection: Fact[] = [
    { label: "Protocol", value: seen?.protocol?.replace("TLSv", "TLS ") ?? "Not reported" },
    { label: "Cipher", value: seen?.cipher ?? "Not reported", mono: true },
    ...(seen?.ip ? [{ label: "Address", value: <Entity value={seen.ip} /> }] : []),
    ...(check?.places.length === 1 ? [{ label: "Seen from", value: check.places[0].from }] : []),
    ...(target.port === 443 && !isAddress(target.host)
      ? [{ label: "HSTS", value: hstsText(seen?.hsts, seen?.trust) }]
      : []),
    ...(caa.state === "skipped" ? [] : [{ label: "CAA", value: partText(caa, busy, caaText) }]),
  ]

  return (
    <div className="space-y-8">
      {certificate && check && seen && (
        <>
          <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
            <ValidityBar
              validFrom={certificate.validFrom}
              validTo={certificate.validTo}
              now={now}
              className="min-w-0 flex-[1_1_18rem]"
            />
            <Reminder
              format={reminders[0]}
              name={`tls-${target.host}`}
              validTo={certificate.validTo}
              now={now}
            />
          </div>

          <Section
            title="What to fix"
            aside={
              <div className="flex flex-wrap gap-2">
                <ExportMenu
                  name={`tls-${target.host}`}
                  formats={[
                    jsonFormat(() => ({
                      checkedAt: new Date(now).toISOString(),
                      source: check.source,
                      ...readable(seen),
                      findings: collectFindings(report),
                      caa: caa.state === "ok" ? caa.data : null,
                      issued:
                        issued.state === "ok"
                          ? { ...issued.data, certificates: issued.data.certificates.map(isoDates) }
                          : null,
                    })),
                    ...reminders,
                  ]}
                />
                <SaveReport
                  name={label}
                  summary={headline(report, busy).sentence}
                  text={() => savedText(report, check)}
                  query={{ host: label }}
                  disabled={busy}
                />
              </div>
            }
          >
            <FindingList findings={collectFindings(report)} empty={nothingToFix(report, busy)} />
          </Section>

          <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
            <ResultCard
              title="Certificate"
              data={[
                { label: "Issuer", value: certificate.issuer },
                { label: "Valid from", value: formatMinute(certificate.validFrom) },
                { label: "Valid until", value: formatMinute(certificate.validTo) },
                { label: "Key", value: certificate.key.label },
                ...(certificate.signature
                  ? [{ label: "Signature", value: certificate.signature }]
                  : []),
                { label: "Serial number", value: certificate.serial },
                { label: "SHA-256 fingerprint", value: certificate.sha256 },
              ]}
            />
            <Section title="Connection">
              <Facts items={connection} />
            </Section>
          </div>

          <Section
            title={`Names covered (${certificate.names.length})`}
            aside={<CopyButton value={certificate.names.join("\n")} label="names" />}
          >
            {certificate.names.length > 0 ? (
              <NameList names={certificate.names} host={target.host} linked />
            ) : (
              <p className="text-sm">
                None. Browsers ignore the common name{" "}
                {certificate.commonName && (
                  <span className="font-mono">{certificate.commonName}</span>
                )}
                .
              </p>
            )}
          </Section>
        </>
      )}

      {check && check.places.length > 1 && <Places check={check} now={now} />}
      {report.chain && (
        <ChainView
          chain={report.chain}
          now={now}
          title="Chain the server sent"
          missing="not sent. Browsers add a known root themselves"
        />
      )}
      {check && certificate && !report.chain && hiddenReason(target.host) === null && (
        <Suspense fallback={<LoadingRows rows={1} />}>
          <FullCertificate
            key={certificate.sha256}
            target={target}
            sha256={certificate.sha256}
            pem={certificate.pem}
            at={at}
          />
        </Suspense>
      )}

      {issued.state === "ok" && (
        <IssuedSection host={target.host} list={issued.data} served={certificate} />
      )}
      {issued.state === "waiting" && busy && (
        <Section title="Issued for this name">
          <LoadingRows rows={3} label="Searching the certificate logs" />
        </Section>
      )}
      {issued.state === "failed" && (
        <Section title="Issued for this name">
          <p className="text-sm">
            The certificate logs could not be searched. {issuedProblem(issued.error)}
          </p>
        </Section>
      )}

      {check && (
        <div className="space-y-3">
          <RawOutput text={check.raw} />
          <RawOutput label="Check it with openssl" text={opensslCommand(target)} />
          {check.source === "globalping" && <ProbeNote measurementId={check.measurementId} />}
          {check.source === "networkcalc" && (
            <SourceNote source="NetworkCalc" href="https://networkcalc.com" at={check.at}>
              Used because {check.fallback}. It returns the certificate but does not test trust,
              protocol or cipher.
            </SourceNote>
          )}
          {target.port === 443 && !isAddress(target.host) && hiddenReason(target.host) === null && (
            <p className="text-muted-foreground text-xs">
              For every protocol and cipher the server accepts, run{" "}
              <a
                href={`https://www.ssllabs.com/ssltest/analyze.html?d=${encodeURIComponent(target.host)}&hideResults=on`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-link underline-offset-4 hover:underline"
              >
                SSL Labs
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              . It takes about two minutes.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function issuedProblem(error: unknown): string {
  const { title, detail } = describeNetError(error)
  return error instanceof NetError && error.kind === "rate-limited"
    ? `${title}: it allows about 100 lookups an hour from one network.`
    : `${title}. ${detail}`
}

function Places({ check, now }: { check: TlsCheck; now: number }) {
  return (
    <Section title="By place">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>From</TableHead>
            <TableHead>Address</TableHead>
            <TableHead>Certificate</TableHead>
            <TableHead>Result</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {check.places.map(({ id, from, network, seen }) => (
            <TableRow key={id}>
              <TableCell className="whitespace-normal">
                <span className="font-medium">{from}</span>
                <span className="text-muted-foreground block text-xs">{network}</span>
              </TableCell>
              <TableCell>{seen.ip ? <Entity value={seen.ip} /> : ""}</TableCell>
              <TableCell className="font-mono text-xs">
                {seen.certificate?.sha256.slice(0, 11) ?? ""}
              </TableCell>
              <TableCell className="whitespace-normal">
                {seen.certificate
                  ? `${seen.trust === "trusted" ? "Trusted" : "Refused"}. ${validityText(seen.certificate, now)}`
                  : (seen.failure ?? "No answer")}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}
