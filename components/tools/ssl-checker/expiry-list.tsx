"use client"

import { useState } from "react"
import { Entity } from "@/components/net/entity"
import { ProbeNote } from "@/components/net/probe-note"
import { EmptyResult, RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { useRun } from "@/components/net/use-run"
import { Button } from "@/components/ui/button"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { SaveReport } from "@/components/ui/save-report"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { useIsElectron } from "@/components/use-is-electron"
import { toCsv } from "@/lib/csv"
import {
  checkTls,
  parseTargetList,
  parseTlsTarget,
  targetLabel,
  type TlsCheck,
  type TlsTarget,
} from "@/lib/net/providers/tls"
import { describeNetError } from "@/lib/net/request"
import { dateState, formatDay, plural, validityText } from "@/lib/x509/dates"
import { daysLeft, servedFindings, tlsVerdict } from "@/lib/x509/live"
import { cn } from "@/lib/utils"
import { calendarFormat, readable } from "./exports"

const LIMIT = 10
const AT_ONCE = 3

interface Row {
  target: TlsTarget
  check?: TlsCheck
  error?: unknown
}

const DOT = {
  ok: "bg-success",
  warning: "bg-warning",
  bad: "bg-destructive",
  unknown: "bg-muted-foreground",
}

const DUE = { early: "Not valid yet", expired: "Renew it", soon: "Renew it now" }

function describeRow(
  { check, error }: Row,
  busy: boolean
): {
  tone: keyof typeof DOT
  status: string
  left: string
} {
  if (error)
    return {
      tone: "unknown",
      status: `Could not check. ${describeNetError(error).title}`,
      left: "",
    }
  if (!check) return { tone: "unknown", status: busy ? "Waiting" : "Not checked", left: "" }
  const { seen, at } = check
  const { tone } = tlsVerdict(seen, at)
  if (!seen.certificate) return { tone, status: `No certificate: ${seen.failure}`, left: "" }
  const left = validityText(seen.certificate, at)
  const broken = servedFindings(seen, at).filter(
    ({ severity, id }) => severity === "broken" && id !== "dates"
  )
  if (broken.length > 0) return { tone, status: broken.map(({ title }) => title).join(". "), left }
  const state = dateState(seen.certificate, at)
  if (state !== "current") return { tone, status: DUE[state], left }
  return { tone, status: seen.trust === "unchecked" ? "Trust not checked" : "Trusted", left }
}

const isUrgent = ({ check }: Row) =>
  check !== undefined && ["bad", "warning"].includes(tlsVerdict(check.seen, check.at).tone)

// what needs attention first, then the soonest to end
const byUrgency = (a: Row, b: Row) =>
  Number(isUrgent(b)) - Number(isUrgent(a)) ||
  (a.check?.seen.certificate?.validTo ?? Infinity) -
    (b.check?.seen.certificate?.validTo ?? Infinity) ||
  0

export default function ExpiryPanel({
  hosts,
  onHostsChange,
}: {
  hosts: string
  onHostsChange: (hosts: string) => void
}) {
  const desktop = useIsElectron()
  const [invalid, setInvalid] = useState<string | null>(null)
  const { targets, rejected } = parseTargetList(hosts, desktop)
  const chosen = targets.slice(0, LIMIT)

  const check = useRun<[TlsTarget[]], Row[]>(
    async ({ signal, update }, list) => {
      const rows: Row[] = list.map((target) => ({ target }))
      update([...rows])
      const queue = rows.keys()
      const worker = async () => {
        for (const index of queue) {
          const { target } = rows[index]
          try {
            const check = await checkTls(target, desktop ? "here" : "one", signal)
            rows[index] = { target, check }
          } catch (error) {
            signal.throwIfAborted()
            rows[index] = { target, error }
          }
          update([...rows])
        }
      }
      await Promise.all(Array.from({ length: AT_ONCE }, worker))
      return rows
    },
    {
      name: "ssl-checker/expiry",
      input: chosen.length > 0 ? [chosen] : null,
      by: (list) => list.map(targetLabel),
      worth: (rows) => rows.some((row) => row.check),
    }
  )

  const start = () => {
    if (chosen.length === 0) {
      return setInvalid(rejected[0]?.error ?? "Enter at least one host name, such as example.com.")
    }
    setInvalid(null)
    // pasted links can carry a password or a token, and this box is in the address bar
    onHostsChange(
      hosts.replace(/[^\s,;]+/g, (input) => {
        const target = parseTlsTarget(input, desktop)
        return "error" in target ? input : targetLabel(target)
      })
    )
    check.run(chosen)
  }

  const rows = [...(check.data ?? [])].sort(byUrgency)
  const done = rows.filter((row) => row.check || row.error)
  const found = rows.flatMap(({ target, check: result }) =>
    result?.seen.certificate ? [{ target, result, certificate: result.seen.certificate }] : []
  )
  const latest = Math.max(0, ...found.map(({ result }) => result.at))
  const probed = found.some(({ result }) => result.source === "globalping")

  const hint = (() => {
    if (chosen.length === 0)
      return `Up to ${LIMIT} hosts, one per line or separated by commas. Ports are fine: mail.example.com:993.`
    const parts = [
      desktop
        ? `Checks ${plural(chosen.length, "host")} from this machine.`
        : `Checks ${plural(chosen.length, "host")}, for about ${plural(chosen.length, "test")} of your free 250 an hour.`,
      targets.length > LIMIT ? `Only the first ${LIMIT} of ${targets.length} are checked.` : "",
      rejected.length > 0
        ? `Skips ${rejected
            .map(({ input }) => input)
            .slice(0, 3)
            .join(", ")}${rejected.length > 3 ? " and others" : ""}, which cannot be checked.`
        : "",
    ]
    return parts.filter(Boolean).join(" ")
  })()

  return (
    <div className="space-y-6">
      <form
        className="space-y-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (!check.busy) start()
        }}
      >
        <Field label="Hosts" error={invalid} hint={hint} className="max-w-3xl">
          {(control) => (
            <Textarea
              {...control}
              value={hosts}
              onChange={(event) => {
                onHostsChange(event.target.value)
                setInvalid(null)
              }}
              placeholder={"example.com\nwww.example.com\nmail.example.com:993"}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="max-h-64 min-h-28 overflow-y-auto font-mono"
            />
          )}
        </Field>
        {check.busy ? (
          <Button
            key="stop"
            type="button"
            variant="outline"
            className="h-10 min-w-20"
            onClick={check.stop}
          >
            Stop
          </Button>
        ) : (
          <Button key="run" type="submit" className="h-10 min-w-20">
            Check
          </Button>
        )}
      </form>

      <div aria-live="polite" aria-busy={check.busy}>
        {rows.length > 0 && (
          <p className="text-lg text-pretty">
            {check.busy ? `Checked ${done.length} of ${rows.length}` : summary(rows)}
          </p>
        )}
      </div>

      {rows.length === 0 && check.error === null && (
        <EmptyResult>
          Every host in one table, soonest to expire first, with a calendar file that reminds you 14
          days ahead.
        </EmptyResult>
      )}
      {check.error !== null && <RunError error={check.error} onRetry={start} />}

      {rows.length > 0 && (
        <Section
          title="Expiry"
          aside={
            <div className="flex flex-wrap gap-2">
              <ExportMenu
                name="certificate-expiry"
                disabled={check.busy || found.length === 0}
                formats={[
                  ...calendarFormat(
                    found.map(({ target, certificate }) => ({
                      host: targetLabel(target),
                      issuer: certificate.issuer,
                      validTo: certificate.validTo,
                      id: certificate.sha256,
                    })),
                    latest
                  ),
                  csvFormat(() => tableOf(rows)),
                  jsonFormat(() =>
                    rows.map((row) => ({
                      ...row.target,
                      status: describeRow(row, false).status,
                      ...(row.check && readable(row.check.seen)),
                    }))
                  ),
                ]}
              />
              <SaveReport
                name={rows.length === 1 ? targetLabel(rows[0].target) : `${rows.length} hosts`}
                summary={summary(rows)}
                table={() => tableOf(rows)}
                query={{ hosts: rows.map(({ target }) => targetLabel(target)).join(" ") }}
                disabled={check.busy || found.length === 0}
              />
            </div>
          }
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Host</TableHead>
                <TableHead>Time left</TableHead>
                <TableHead className="hidden sm:table-cell">Ends</TableHead>
                <TableHead className="hidden sm:table-cell">Status</TableHead>
                <TableHead className="hidden sm:table-cell">Issuer</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const { tone, status, left } = describeRow(row, check.busy)
                const certificate = row.check?.seen.certificate
                return (
                  <TableRow key={targetLabel(row.target)}>
                    <TableCell className="whitespace-normal">
                      <span className="break-all">
                        <Entity value={row.target.host} />
                        {row.target.port !== 443 && (
                          <span className="text-muted-foreground font-mono">
                            :{row.target.port}
                          </span>
                        )}
                      </span>
                      <Status
                        tone={tone}
                        text={status}
                        className="[overflow-wrap:anywhere] sm:hidden"
                      />
                    </TableCell>
                    <TableCell>{left.replace(/, on .*$/, "").replace(/^Valid for /, "")}</TableCell>
                    <TableCell className="tabular hidden sm:table-cell">
                      {certificate ? formatDay(certificate.validTo) : ""}
                    </TableCell>
                    <TableCell className="hidden min-w-48 whitespace-normal sm:table-cell">
                      <Status tone={tone} text={status} />
                    </TableCell>
                    <TableCell className="hidden whitespace-normal sm:table-cell">
                      {certificate?.issuer ?? ""}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          {probed && <ProbeNote />}
        </Section>
      )}
    </div>
  )
}

function Status({
  tone,
  text,
  className,
}: {
  tone: keyof typeof DOT
  text: string
  className?: string
}) {
  return (
    <span className={cn("flex items-baseline gap-2", className)}>
      <span className={cn("size-2 shrink-0 rounded-full", DOT[tone])} aria-hidden="true" />
      {text}
    </span>
  )
}

const tableOf = (rows: readonly Row[]) =>
  toCsv(
    ["Host", "Port", "Days left", "Valid until", "Issuer", "Status", "SHA-256"],
    rows.map((row) => {
      const certificate = row.check?.seen.certificate
      return [
        row.target.host,
        row.target.port,
        certificate ? daysLeft(certificate, row.check!.at) : "",
        certificate ? new Date(certificate.validTo).toISOString() : "",
        certificate?.issuer ?? "",
        describeRow(row, false).status,
        certificate?.sha256 ?? "",
      ]
    })
  )

function summary(rows: readonly Row[]): string {
  const checked = rows.filter(({ check }) => check)
  const found = checked.filter(({ check }) => check!.seen.certificate)
  const urgent = found.filter(isUrgent).length
  const silent = checked.length - found.length
  const unknown = rows.length - checked.length
  return [
    urgent > 0 && `${plural(urgent, "certificate needs", "certificates need")} attention.`,
    urgent === 0 && found.length === 1 && "The one certificate found has time left.",
    urgent === 0 && found.length > 1 && `All ${found.length} certificates found have time left.`,
    silent > 0 && `${plural(silent, "host")} returned no certificate.`,
    unknown > 0 && `${plural(unknown, "host was", "hosts were")} not checked.`,
  ]
    .filter(Boolean)
    .join(" ")
}
