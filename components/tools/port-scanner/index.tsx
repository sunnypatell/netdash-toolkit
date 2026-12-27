"use client"

import { Suspense, lazy, useId, useRef, useState } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Scan } from "lucide-react"
import { EmptyResult, LoadingRows, RunError } from "@/components/net/run-status"
import { TargetForm } from "@/components/net/target-form"
import { useRun } from "@/components/net/use-run"
import { Button } from "@/components/ui/button"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Input } from "@/components/ui/input"
import { SaveReport } from "@/components/ui/save-report"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ToolHeader } from "@/components/ui/tool-header"
import { useIsElectron } from "@/components/use-is-electron"
import { anySignal } from "@/lib/abort"
import { toCsv } from "@/lib/csv"
import { publicAddress } from "@/lib/net/providers/connection"
import { describeNetError } from "@/lib/net/request"
import { hiddenReason } from "@/lib/net/special-use"
import { parseHost, parseTarget, targetText } from "@/lib/net/target"
import {
  OUTSIDE_PORT_LIMIT,
  STATE_LABEL,
  checkExposure,
  costOf,
  exposureSentence,
  formatPortRanges,
  parsePortList,
  placesFor,
  scanFromDevice,
  scanSentence,
  seenSentence,
  type DeviceScan,
  type Exposure,
  type Sentence,
} from "@/lib/port-probe"
import { factText } from "@/lib/projects/saved-report"
import { listenerOn } from "@/lib/reference/service-ports"

const OutsideResult = lazy(() => import("./outside"))
const DeviceResult = lazy(() => import("./device"))
const LocalCommands = lazy(() => import("./local-commands"))

const FROM = ["device", "internet"] as const
// the one public host that invites everyone to test its ports
const EXAMPLES = ["scanme.nmap.org:22", "scanme.nmap.org"]
const COMMON = [22, 80, 443, 3389, 8080, 25565, 32400]
const SETS = [
  { label: "Top 100", value: "top100" },
  { label: "1 to 1024", value: "1-1024" },
  { label: "Often exposed", value: "risky" },
  { label: "All 65,535", value: "1-65535" },
]
// a lan name such as nas or printer, which only the desktop app can reach
const LAN_NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
// a link-local address means nothing without the interface after the percent sign
const SCOPED = /^fe[89ab][0-9a-f]:[0-9a-f:]+%[\w.-]+$/i

// the advice for the visitor's own address has to survive a look at another page, as the answer does
let ownAddress: string | null = null

export function PortScanner() {
  // older links also carry a tab, which needs no handling: host and ports mean the same
  const [query, setQuery] = useQueryStates(
    {
      host: parseAsString.withDefault(""),
      ports: parseAsString,
      from: parseAsStringLiteral(FROM).withDefault("device"),
    },
    { history: "replace" }
  )
  const portsId = useId()
  const desktop = useIsElectron()
  const device = desktop && query.from === "device"
  const { host } = query
  const portText = query.ports ?? (device ? "top100" : "443")
  const { ports, errors } = parsePortList(portText)

  const [hostError, setHostError] = useState<string | null>(null)
  const [portError, setPortError] = useState<string | null>(null)
  const [own, setOwn] = useState(ownAddress)

  const asIs: [string, number[]] | null =
    host && ports.length > 0 && errors.length === 0 ? [host, ports] : null
  const outside = useRun<[string, number[]], Exposure>(
    ({ signal, update }, target, list) =>
      checkExposure({ host: target, ports: list }, signal, update),
    {
      name: "port-scanner/outside",
      input: device ? null : asIs,
      by: (target, list) => [target, formatPortRanges(list)],
      worth: ({ checksError }) => checksError === undefined,
    }
  )
  // useRun drops what comes after its own stop, so the scan hears of it first
  const halt = useRef<AbortController | null>(null)
  const inside = useRun<[string, number[]], DeviceScan>(
    ({ signal, update }, target, list) => {
      halt.current = new AbortController()
      const stopped = anySignal(signal, halt.current.signal)
      return scanFromDevice({ host: target, ports: list }, stopped, update)
    },
    {
      name: "port-scanner/device",
      input: device ? asIs : null,
      by: (target, list) => [target, formatPortRanges(list)],
    }
  )
  const address = useRun<[], string>(async ({ signal }) => {
    const ip = await publicAddress(4, signal)
    ownAddress = ip
    setOwn(ip)
    setHostError(null)
    // from inside the network the router answers itself, so this only means something from outside
    void setQuery({ host: ip, from: desktop ? "internet" : null })
    return ip
  })
  const active = device ? inside : outside
  const stop = () => {
    halt.current?.abort()
    active.stop()
  }

  const run = (target: string, list: number[]) => {
    outside.reset()
    inside.reset()
    address.reset()
    active.run(target, list)
  }

  const start = (value: string) => {
    const text = value.trim()
    const target = parseHost(text)
    if (!target && !LAN_NAME.test(text)) {
      return setHostError(
        parseTarget(text)?.kind === "prefix"
          ? "Enter one host, not a whole network, such as 192.0.2.10."
          : "Enter a host name or an IP address, such as example.com or example.com:3389."
      )
    }
    setHostError(null)
    const clean = target && !(device && SCOPED.test(text)) ? targetText(target) : text.toLowerCase()
    const named =
      target?.port ?? (target?.scheme === "http" && query.ports === null ? 80 : undefined)
    const wanted = named ? { ports: [named], errors: [] } : parsePortList(portText)
    if (wanted.errors.length > 0) return setPortError(wanted.errors[0])
    if (device && wanted.ports.length === 0) {
      return setPortError("Name at least one port, such as 443 or 1-1024.")
    }
    // nothing is sent for a local address, so there is no quota to protect
    if (!device && wanted.ports.length > OUTSIDE_PORT_LIMIT && !hiddenReason(clean)) {
      return setPortError(
        `Name up to ${OUTSIDE_PORT_LIMIT} ports; you have ${wanted.ports.length.toLocaleString("en-US")}. Volunteer probes are for checks, not scans. The desktop app scans whole ranges.`
      )
    }
    setPortError(null)
    void setQuery({ host: clean, ...(named ? { ports: String(named) } : {}) })
    run(clean, wanted.ports)
  }

  const setPorts = (value: string) => {
    setPortError(null)
    void setQuery({ ports: value })
  }
  const toggle = (port: number) =>
    setPorts(
      (ports.includes(port) ? ports.filter((item) => item !== port) : [...ports, port])
        .sort((a, b) => a - b)
        .join(", ")
    )

  const exposure = device ? null : outside.data
  const { busy } = active
  // a scan that failed before the first port has nothing to show under its error
  const scan = device && (busy || inside.data?.done) ? inside.data : null
  const sentence = busy ? null : describe(exposure, scan, own)
  const tested = exposure?.host ?? scan?.host
  // a local address gets advice, not a result
  const found = exposure?.local ? null : sentence
  const shownPortError = portError ?? (errors.length > 0 && portText ? errors[0] : null)

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Scan}
        title="Port Scanner"
        description={
          device
            ? "Scan any host or range from this device, or test a port from the internet"
            : "Test whether a port is open from the internet, and see what Shodan last saw"
        }
        actions={
          <>
            <ExportMenu
              name={`ports-${tested ?? "scan"}`}
              disabled={!found}
              formats={[csvFormat(() => rows(exposure, scan)), jsonFormat(() => exposure ?? scan)]}
            />
            {found && (
              <SaveReport
                name={tested ?? host}
                summary={`${found.lead}${found.rest}`}
                text={() => onRecord(exposure)}
                table={() => rows(exposure, scan)}
                query={{
                  host: tested ?? host,
                  ...(exposure?.checks.length && {
                    ports: exposure.checks.map(({ port }) => port).join(", "),
                  }),
                }}
              />
            )}
          </>
        }
      />

      <div className="space-y-3">
        <TargetForm
          label="Host name or IP address"
          value={host}
          onChange={(value) => {
            setHostError(null)
            if (address.error !== null) address.reset()
            void setQuery({ host: value || null })
          }}
          onRun={start}
          onStop={stop}
          busy={busy}
          runLabel={device ? "Scan" : "Test"}
          placeholder="example.com:3389"
          error={hostError ?? addressError(address.error)}
          examples={device ? undefined : EXAMPLES}
        >
          <div className="flex min-w-48 flex-1 items-center gap-2 lg:flex-none">
            <label htmlFor={portsId} className="text-sm font-medium">
              Ports
            </label>
            <Input
              id={portsId}
              value={portText}
              onChange={(event) => setPorts(event.target.value)}
              placeholder={device ? "top100, 8000-8100, rdp" : "443, rdp"}
              aria-invalid={shownPortError ? true : undefined}
              aria-describedby={`${portsId}-${shownPortError ? "error" : "cost"}`}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-10 min-w-32 font-mono md:text-sm lg:w-44"
            />
          </div>
          {desktop && (
            <Select
              value={query.from}
              onValueChange={(value) => {
                // the stop button is about to belong to the other kind of run
                stop()
                void setQuery({ from: value as (typeof FROM)[number] })
              }}
            >
              <SelectTrigger className="h-10 w-auto" aria-label="Test from">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="device">From this device</SelectItem>
                <SelectItem value="internet">From the internet</SelectItem>
              </SelectContent>
            </Select>
          )}
        </TargetForm>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={address.busy || busy}
            onClick={address.run}
          >
            Use my address
          </Button>
          <div role="group" aria-label="Common ports" className="flex flex-wrap gap-1.5">
            {device
              ? SETS.map(({ label, value }) => (
                  <Pick key={value} on={portText === value} onClick={() => setPorts(value)}>
                    {label}
                  </Pick>
                ))
              : COMMON.map((port) => (
                  <Pick key={port} on={ports.includes(port)} onClick={() => toggle(port)}>
                    <span className="tabular font-mono">{port}</span> {shortName(port)}
                  </Pick>
                ))}
          </div>
        </div>

        {shownPortError ? (
          <p id={`${portsId}-error`} role="alert" className="text-destructive text-sm">
            {shownPortError}
          </p>
        ) : (
          <p
            id={`${portsId}-cost`}
            className="text-muted-foreground max-w-prose text-sm text-pretty"
          >
            {own === host && own !== null && "This is your public address. "}
            {cost(ports.length, device)}
            {!active.data && !busy && " Only test systems you own or have permission to test."}
          </p>
        )}
      </div>

      <div className="space-y-8">
        <p
          aria-live="polite"
          className={busy || sentence ? "max-w-prose text-lg text-pretty" : "sr-only"}
        >
          {busy ? (
            `Testing ${active.data?.host ?? host}`
          ) : sentence ? (
            <>
              <strong>{sentence.lead}</strong>
              {sentence.rest}
            </>
          ) : null}
        </p>
        {active.error !== null && <RunError error={active.error} onRetry={() => start(host)} />}
        {!exposure && !scan && !busy && active.error === null && (
          <EmptyResult>
            {device
              ? "Open ports appear here as they are found, with what each service says about itself."
              : "Whether each port is open, closed or silent from the internet, and the ports, software and possible vulnerabilities Shodan has on record."}
          </EmptyResult>
        )}
        <Suspense fallback={<LoadingRows />}>
          {exposure?.local ? (
            <LocalCommands host={exposure.host} ports={ports} desktop={desktop} />
          ) : exposure ? (
            <OutsideResult
              exposure={exposure}
              busy={busy}
              own={exposure.host === own}
              onTest={(next) => {
                void setQuery({ ports: next.join(", ") })
                run(exposure.host, next)
              }}
              onRetry={() => start(host)}
            />
          ) : (
            scan && <DeviceResult scan={scan} busy={busy} />
          )}
        </Suspense>
      </div>
    </div>
  )
}

function Pick({
  on,
  onClick,
  children,
}: {
  on: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Button
      type="button"
      variant={on ? "secondary" : "outline"}
      size="sm"
      aria-pressed={on}
      onClick={onClick}
      className="gap-1.5"
    >
      {children}
    </Button>
  )
}

const shortName = (port: number) => listenerOn(port)?.service.split(/[ ,]/)[0] ?? ""

function cost(count: number, device: boolean): string {
  if (device) {
    return `Opens a TCP connection to ${count.toLocaleString("en-US")} ${count === 1 ? "port" : "ports"} from this device.`
  }
  if (count === 0) return "No port named, so this only looks up what Shodan has on record."
  if (count > OUTSIDE_PORT_LIMIT) return `Up to ${OUTSIDE_PORT_LIMIT} ports in one run.`
  return `TCP from ${placesFor(count).length} places: ${costOf(count)} of the 250 free tests an hour.`
}

function addressError(error: unknown): string | null {
  if (error === null) return null
  const { title } = describeNetError(error)
  return `Your public address could not be read. ${title}.`
}

function describe(
  exposure: Exposure | null,
  scan: DeviceScan | null,
  own: string | null
): Sentence | null {
  if (scan) return scanSentence(scan)
  if (!exposure) return null
  if (exposure.local) {
    return {
      lead: exposure.local,
      rest: " Nothing on the internet can reach it, so test it from a computer on the same network.",
    }
  }
  const host = exposure.host === own ? `your address ${own}` : exposure.host
  if (exposure.checks.length > 0) return exposureSentence(host, exposure.checks)
  return exposure.seen.state === "done"
    ? seenSentence(exposure.host, exposure.seen.ip, exposure.seen.record)
    : null
}

function onRecord(exposure: Exposure | null): string {
  const record = exposure?.seen.state === "done" ? exposure.seen.record : null
  return factText([
    ["Addresses", exposure?.addresses.join(", ")],
    ["Names on record", record?.hostnames.join(", ")],
    ["Software on record", record?.software.join(", ")],
    ["Possible vulnerabilities on record", record?.vulns.join(", ")],
  ])
}

function rows(exposure: Exposure | null, scan: DeviceScan | null): string {
  if (scan) {
    return toCsv(
      ["port", "service", "state", "ms", "banner"],
      [
        ...scan.open.map((report) => [
          report.port,
          listenerOn(report.port)?.service ?? "",
          "open",
          report.ms ?? "",
          report.banner ?? "",
        ]),
        ...Object.entries(scan.rest).flatMap(([state, ports]) =>
          ports.map((port) => [port, listenerOn(port)?.service ?? "", state, "", ""])
        ),
      ]
    )
  }
  const record = exposure?.seen.state === "done" ? exposure.seen.record : null
  return toCsv(
    ["port", "service", "state", "source", "from", "ms"],
    [
      ...(exposure?.checks ?? []).flatMap((check) => {
        const service = listenerOn(check.port)?.service ?? ""
        if (check.views.length === 0) {
          const state = check.pending ? "not tested" : STATE_LABEL.unknown.toLowerCase()
          return [[check.port, service, state, "Globalping", "", ""]]
        }
        return check.views.map((view) => [
          check.port,
          service,
          STATE_LABEL[view.state].toLowerCase(),
          "Globalping",
          `${view.from}, ${view.network}`,
          view.ms ?? "",
        ])
      }),
      ...(record?.ports ?? []).map((port) => [
        port,
        listenerOn(port)?.service ?? "",
        "seen open",
        "Shodan InternetDB, weekly",
        "",
        "",
      ]),
    ]
  )
}
