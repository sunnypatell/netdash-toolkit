import { runDesktop } from "@/lib/desktop"
import { resolveDns } from "@/lib/net/doh"
import { measure } from "@/lib/net/globalping/client"
import { placeName, probeNetwork, toLocations } from "@/lib/net/globalping/locations"
import {
  failureText,
  isFinished,
  probeRows,
  roundMs,
  tcpVerdict,
} from "@/lib/net/globalping/results"
import type { Measurement } from "@/lib/net/globalping/types"
import { shodanExposure, type Exposure as ShodanExposure } from "@/lib/net/providers/internetdb"
import { NetError, isAbort } from "@/lib/net/request"
import { hiddenReason } from "@/lib/net/special-use"
import { nonPublicReason, parseHost } from "@/lib/net/target"
import {
  CATEGORIZED_PORTS,
  listenerOn,
  portEntry,
  portsNamed,
  riskOf,
} from "@/lib/reference/service-ports"
import type { PortReport } from "@/types/desktop"

// a browser cannot open a socket, so volunteer probes and shodan's weekly crawl stand in for it
export type PortState = "open" | "closed" | "filtered" | "unreachable" | "unknown"

export const STATE_LABEL: Readonly<Record<PortState, string>> = {
  open: "Open",
  closed: "Closed",
  filtered: "No answer",
  unreachable: "Unreachable",
  unknown: "Could not check",
}

// globalping's terms rule out scanning, so a run through its probes is a handful of named ports
export const OUTSIDE_PORT_LIMIT = 5

// nmap's --top-ports 100, tcp
const TOP_100 =
  "7,9,13,21-23,25-26,37,53,79-81,88,106,110-111,113,119,135,139,143-144,179,199,389,427," +
  "443-445,465,513-515,543-544,548,554,587,631,646,873,990,993,995,1025-1029,1110,1433,1720," +
  "1723,1755,1900,2000-2001,2049,2121,2717,3000,3128,3306,3389,3986,4899,5000,5009,5051,5060," +
  "5101,5190,5357,5432,5631,5666,5800,5900,6000-6001,6646,7070,8000,8008-8009,8080-8081,8443," +
  "8888,9100,9999-10000,32768,49152-49157"

const riskyPorts = () =>
  CATEGORIZED_PORTS.filter((entry) => entry.protocol !== "UDP" && riskOf(entry.port)).map(
    (entry) => entry.port
  )

export interface PortListParse {
  ports: number[]
  errors: string[]
}

const isPort = (value: number) => Number.isInteger(value) && value >= 1 && value <= 65535

// numbers, ranges, service names, and the two sets "top100" and "risky", in any mix
export function parsePortList(input: string): PortListParse {
  const ports = new Set<number>()
  const errors: string[] = []
  const parts = input
    .toLowerCase()
    .replace(/top[\s-]*100\b/g, "top100")
    .replace(/(\d)\s*[-–]\s*(?=\d)/g, "$1-")
    .replace(/\/(?:tcp|udp)\b/g, "")
    .split(/[\s,;]+/)
    .filter(Boolean)

  for (const part of parts) {
    if (part === "top100") {
      parsePortList(TOP_100).ports.forEach((port) => ports.add(port))
      continue
    }
    if (part === "risky") {
      riskyPorts().forEach((port) => ports.add(port))
      continue
    }
    const numbers = /^(\d+)(?:-(\d+))?$/.exec(part)
    if (!numbers) {
      const named = portsNamed(part)
      if (named.length === 0) errors.push(`${part} is not a port, a range or a known service.`)
      named.forEach((port) => ports.add(port))
      continue
    }
    const start = Number(numbers[1])
    const end = Number(numbers[2] ?? numbers[1])
    if (!isPort(start) || !isPort(end)) {
      errors.push(`${part} is out of range. Ports run from 1 to 65535.`)
    } else if (end < start) {
      errors.push(`${part} ends before it starts. Write ${end}-${start}.`)
    } else {
      for (let port = start; port <= end; port++) ports.add(port)
    }
  }
  return { ports: [...ports].sort((a, b) => a - b), errors }
}

// 1,2,3,7 as "1-3, 7"
export function formatPortRanges(ports: readonly number[], most = Infinity): string {
  const spans: [number, number][] = []
  for (const port of [...ports].sort((a, b) => a - b)) {
    const last = spans.at(-1)
    if (last && port === last[1] + 1) last[1] = port
    else spans.push([port, port])
  }
  const shown = spans
    .slice(0, most)
    .map(([start, end]) => (start === end ? `${start}` : `${start}-${end}`))
  const left = spans.length - shown.length
  return shown.join(", ") + (left > 0 ? ` and ${left} more ${left === 1 ? "range" : "ranges"}` : "")
}

export interface PortView {
  id: string
  from: string
  network: string
  state: PortState
  ms: number | null
  // what the probe said when it could not say anything about the port
  problem?: string
}

export interface PortCheck {
  port: number
  pending: boolean
  state: PortState
  views: PortView[]
  measurementId?: string
  raw: string
}

const PLACES = ["US", "DE", "SG"]

// two places settle most answers; one or two ports can afford a third opinion
export const placesFor = (portCount: number): string[] =>
  portCount <= 2 ? PLACES : PLACES.slice(0, 2)

export const costOf = (portCount: number): number => portCount * placesFor(portCount).length

const VERDICT_STATE = {
  open: "open",
  refused: "closed",
  "no-answer": "filtered",
  unknown: "unknown",
} as const satisfies Record<ReturnType<typeof tcpVerdict>, PortState>

// one connection proves it open, and a quick failure says more than silence
export function combineViews(views: readonly PortView[]): PortState {
  for (const state of ["open", "closed", "filtered"] as const) {
    if (views.some((view) => view.state === state)) return state
  }
  return "unknown"
}

type PingMeasurement = Extract<Measurement, { type: "ping" }>

export function toPortCheck(port: number, measurement: PingMeasurement): PortCheck {
  const views = probeRows(measurement).map(({ key, probe, result }): PortView => {
    const finished = isFinished(result)
    return {
      id: key,
      from: placeName(probe.country),
      network: probeNetwork(probe),
      state: finished ? VERDICT_STATE[tcpVerdict(result)] : "unknown",
      ms: finished && result.stats.avg !== null ? roundMs(result.stats.avg) : null,
      ...(finished ? {} : { problem: failureText(result) }),
    }
  })
  return {
    port,
    pending: false,
    state: combineViews(views),
    views,
    measurementId: measurement.id,
    raw: probeRows(measurement)
      .map(({ probe, result }) => `# ${probe.city}, ${probe.country}\n${result.rawOutput ?? ""}`)
      .join("\n\n"),
  }
}

export type Seen =
  | { state: "pending" }
  | { state: "done"; ip: string; record: ShodanExposure | null }
  | { state: "failed"; ip: string | null; error: unknown }

export interface Exposure {
  host: string
  // empty when the name could not be resolved from here
  addresses: string[]
  // why nobody on the internet can test it, so nothing was asked
  local?: string
  checks: PortCheck[]
  checksError?: unknown
  seen: Seen
}

async function addressesOf(host: string, signal: AbortSignal) {
  const target = parseHost(host)
  if (target?.kind === "ip") return { addresses: [target.ip], v6Only: false }
  const [v4, v6] = await Promise.all([
    resolveDns(host, "A", { signal }),
    resolveDns(host, "AAAA", { signal }),
  ])
  const addresses = [...v4.records, ...v6.records].map((record) => record.data)
  // a lookup that failed does not prove that there is no address
  const settled = ({ status }: typeof v4) => status === "NOERROR" || status === "NXDOMAIN"
  if (addresses.length === 0) {
    throw settled(v4) && settled(v6)
      ? new NetError("not-found", host, `${host} has no address. Check the spelling.`)
      : new NetError(
          "bad-response",
          host,
          `The DNS lookup for ${host} failed, so its address is not known`
        )
  }
  const v6Only = v4.records.length === 0 && settled(v4)
  return { addresses, v6Only }
}

const waiting = (port: number): PortCheck => ({
  port,
  pending: true,
  state: "unknown",
  views: [],
  raw: "",
})

export async function checkExposure(
  { host, ports }: { host: string; ports: readonly number[] },
  signal: AbortSignal,
  onUpdate: (partial: Exposure) => void
): Promise<Exposure> {
  const hidden = hiddenReason(host)
  if (hidden) {
    return { host, addresses: [], local: `${hidden}.`, checks: [], seen: { state: "pending" } }
  }

  let found = { addresses: [] as string[], v6Only: false }
  let lookupError: unknown = null
  try {
    found = await addressesOf(host, signal)
  } catch (error) {
    if (isAbort(error) || (error instanceof NetError && error.kind === "not-found")) throw error
    // the probes resolve the name themselves, so a blocked resolver only costs the shodan half
    lookupError = error
  }

  const { addresses, v6Only } = found
  const ip = addresses[0] ?? null
  const reason = ip && nonPublicReason(ip)
  if (reason) {
    return {
      host,
      addresses,
      local: `${host} points to ${ip}, which is not a public address (${reason}).`,
      checks: [],
      seen: { state: "pending" },
    }
  }

  let result: Exposure = {
    host,
    addresses,
    checks: ports.map(waiting),
    seen: ip ? { state: "pending" } : { state: "failed", ip, error: lookupError },
  }
  const publish = (change: Partial<Exposure>) => {
    result = { ...result, ...change }
    onUpdate(result)
  }
  publish({})

  const locations = toLocations(placesFor(ports.length))
  const failures: unknown[] = []

  await Promise.all([
    ip &&
      shodanExposure(ip, signal).then(
        (record) => publish({ seen: { state: "done", ip, record } }),
        (error: unknown) => publish({ seen: { state: "failed", ip, error } })
      ),
    ...ports.map(async (port) => {
      let check: PortCheck
      try {
        const measurement = await measure(
          {
            type: "ping",
            target: host,
            locations,
            timeout: 5,
            measurementOptions: {
              protocol: "TCP",
              port,
              packets: 1,
              ...(v6Only ? { ipVersion: 6 as const } : {}),
            },
          },
          { signal }
        )
        check = toPortCheck(port, measurement)
      } catch (error) {
        failures.push(error)
        check = { ...waiting(port), pending: false }
      }
      publish({ checks: result.checks.map((item) => (item.port === port ? check : item)) })
    }),
  ])
  signal.throwIfAborted()
  return failures.length > 0 ? { ...result, checksError: failures[0] } : result
}

export interface DeviceScan {
  host: string
  ip: string | null
  total: number
  done: number
  open: PortReport[]
  // the ports behind each other state
  rest: Record<Exclude<PortState, "open" | "unknown">, number[]>
}

// the main process caps one call, so a full range goes over in pieces
const CHUNK = 4096
const REDRAW_MS = 120

export async function scanFromDevice(
  { host, ports }: { host: string; ports: readonly number[] },
  signal: AbortSignal,
  onUpdate: (partial: DeviceScan) => void
): Promise<DeviceScan> {
  const seen = new Map<number, PortReport>()
  let ip: string | null = null
  let redraw: ReturnType<typeof setTimeout> | undefined

  const add = (report: PortReport) => {
    seen.set(report.port, report.ms === undefined ? report : { ...report, ms: roundMs(report.ms) })
  }
  const snapshot = (): DeviceScan => {
    const open: PortReport[] = []
    const rest: DeviceScan["rest"] = { closed: [], filtered: [], unreachable: [] }
    for (const port of ports) {
      const report = seen.get(port)
      if (report?.state === "open") open.push(report)
      else if (report) rest[report.state].push(port)
    }
    return { host, ip, total: ports.length, done: seen.size, open, rest }
  }
  const draw = () => {
    clearTimeout(redraw)
    redraw = undefined
    onUpdate(snapshot())
  }
  draw()

  // a stop shows everything that came in before it
  signal.addEventListener("abort", draw, { once: true })
  try {
    for (let at = 0; at < ports.length; at += CHUNK) {
      const report = await runDesktop(
        "scan",
        {
          host,
          ports: ports.slice(at, at + CHUNK),
          timeoutMs: nonPublicReason(host) ? 1000 : 2000,
          concurrency: 200,
          banners: true,
        },
        {
          signal,
          onEvent: (event) => {
            if (signal.aborted) return
            add(event)
            redraw ??= setTimeout(draw, REDRAW_MS)
          },
        }
      )
      ip = report.ip
      report.ports.forEach(add)
    }
  } finally {
    signal.removeEventListener("abort", draw)
    // a scan that fails halfway keeps what it found
    if (redraw !== undefined) draw()
  }
  return snapshot()
}

export interface Sentence {
  lead: string
  rest: string
}

const list = new Intl.ListFormat("en", { type: "conjunction" })
export const listPorts = (ports: readonly number[]): string => list.format(ports.map(String))

// every test here is over tcp, so a service that only speaks udp is not what answered
export const isUdpOnly = (port: number): boolean => listenerOn(port)?.protocol === "UDP"

export function portLabel(port: number): string {
  const entry = listenerOn(port)
  return entry && !isUdpOnly(port) ? `${port} (${entry.service})` : String(port)
}

const count = (value: number, noun: string) =>
  `${value.toLocaleString("en-US")} ${noun}${value === 1 ? "" : "s"}`

export function exposureSentence(host: string, checks: readonly PortCheck[]): Sentence {
  if (checks.some((check) => check.pending)) {
    return { lead: "Stopped", rest: " before every port was tested." }
  }
  if (checks.length === 1) {
    const [{ port, state, views }] = checks
    const label = `${isUdpOnly(port) ? "TCP port" : "Port"} ${portLabel(port)}`
    switch (state) {
      case "open": {
        const connected = views.filter((view) => view.state === "open").length
        // a probe that failed says nothing about a firewall
        const tried = views.filter((view) => view.state !== "unknown").length
        const places = ["The one place", "Both places"][tried - 1] ?? `All ${tried} places`
        const able = tried < views.length ? " that could test it" : ""
        return {
          lead: `${label} is open`,
          rest:
            connected === tried
              ? ` on ${host}. ${places}${able} connected.`
              : ` on ${host}. ${connected} of ${tried} places connected, so a firewall may be letting only some networks in.`,
        }
      }
      case "closed":
        return {
          lead: `${label} is closed`,
          rest: ` on ${host}. The connection was turned away at once. Usually nothing listens on that port, but a firewall or a missing route looks the same.`,
        }
      case "filtered":
        return {
          lead: `${label} did not answer`,
          rest: ` on ${host}. A firewall is dropping the connection, or nothing is at that address.`,
        }
      default:
        return { lead: `Could not check port ${port}`, rest: ` on ${host}.` }
    }
  }

  const inState = (state: PortState) =>
    checks.filter((check) => check.state === state).map((check) => check.port)
  const open = inState("open")
  const others = [
    [inState("closed"), "Closed"],
    [inState("filtered"), "No answer"],
    [inState("unknown"), "Could not check"],
  ] as const
  const tail = others
    .filter(([ports]) => ports.length > 0)
    .map(([ports, what]) => ` ${what}: ${listPorts(ports)}.`)
    .join("")
  if (inState("unknown").length === checks.length) {
    return { lead: "Could not check these ports", rest: ` on ${host}.` }
  }
  return open.length === 0
    ? { lead: "No port is open", rest: ` on ${host}, out of ${checks.length} tested.${tail}` }
    : {
        lead: `${open.length} of ${checks.length} ports ${open.length === 1 ? "is" : "are"} open`,
        rest: ` on ${host}: ${listPorts(open)}.${tail}`,
      }
}

export function seenSentence(host: string, ip: string, record: ShodanExposure | null): Sentence {
  if (!record || record.ports.length === 0) {
    return {
      lead: "Shodan has no record",
      rest: ` of ${ip}. Its weekly crawl has seen nothing answer there, which does not prove every port is closed.`,
    }
  }
  const name = host === ip ? ip : `${host} (${ip})`
  return {
    lead: `Shodan saw ${count(record.ports.length, "open port")}`,
    rest: ` on ${name} in its weekly crawl: ${listPorts(record.ports.slice(0, 12))}${record.ports.length > 12 ? ` and ${record.ports.length - 12} more` : ""}.`,
  }
}

export function scanSentence(scan: DeviceScan): Sentence {
  const { open, rest, host, done, total } = scan
  const quiet = rest.filtered.length + rest.unreachable.length
  const tail = [
    rest.closed.length > 0 ? `${rest.closed.length.toLocaleString("en-US")} refused` : "",
    quiet > 0 ? `${quiet.toLocaleString("en-US")} gave no answer` : "",
  ].filter(Boolean)
  const stopped =
    done < total ? ` Stopped after ${done.toLocaleString("en-US")} of ${count(total, "port")}.` : ""
  const others = stopped + (tail.length > 0 ? ` ${tail.join(", ")}.` : "")
  if (open.length === 0 && quiet === done) {
    return stopped
      ? {
          lead: `Nothing answered on ${host} so far.`,
          rest: `${stopped} The machine may be off, or a firewall may be dropping the connections.`,
        }
      : {
          lead: `Nothing answered on ${host}.`,
          rest: ` It may be off, or a firewall may be dropping all ${count(done, "port")}.`,
        }
  }
  if (open.length === 0) {
    return stopped
      ? { lead: "No open port so far", rest: ` on ${host}.${others}` }
      : { lead: "No port is open", rest: ` on ${host}, out of ${count(done, "port")}.${others}` }
  }
  const named = open.slice(0, 8).map((report) => portLabel(report.port))
  const more = open.length > 8 ? [`${open.length - 8} more`] : []
  return {
    lead: `${count(open.length, "port")} ${open.length === 1 ? "is" : "are"} open`,
    rest: ` on ${host}: ${list.format([...named, ...more])}.${others}`,
  }
}

const HOME_BLOCKED = new Set([25, 80, 443, 445])

// what to look at when a port should have been open and was not
export function nextSteps(exposure: Exposure, own: boolean): string[] {
  const silent = exposure.checks.filter((check) => check.state === "filtered")
  const shut = silent.filter((check) => !isUdpOnly(check.port))
  const refused = exposure.checks.filter(
    (check) => check.state === "closed" && !isUdpOnly(check.port)
  )
  const udp = exposure.checks.filter(
    (check) => (check.state === "filtered" || check.state === "closed") && isUdpOnly(check.port)
  )
  const steps: string[] = []
  if (refused.length > 0) {
    const ports = listPorts(refused.map((check) => check.port))
    steps.push(
      own
        ? `${ports}: start the service, or point the port forward at the machine that runs it.`
        : `${ports}: start the service, and check it listens on 0.0.0.0 or [::] and not only on 127.0.0.1.`
    )
  }
  if (shut.length > 0) {
    const ports = listPorts(shut.map((check) => check.port))
    steps.push(
      own
        ? `${ports}: forward TCP in the router to the machine's current local address, and allow it in that machine's own firewall.`
        : `${ports}: allow TCP in the host firewall, and in the cloud security group or edge firewall in front of it.`
    )
  }
  if (udp.length > 0) {
    const ports = listPorts(udp.map((check) => check.port))
    steps.push(
      own
        ? `${ports}: forward UDP in the router, allow it in the machine's own firewall, and test with the app itself.`
        : `${ports}: allow UDP in the firewalls in front of it, and test with the app itself.`
    )
  }
  if (!own || silent.length === 0) return steps
  steps.push(
    `Compare your router's WAN address with ${exposure.host}. If they differ, your provider shares one address between customers (CGNAT) and port forwarding cannot work. Ask for a public address, or use a tunnel.`
  )
  const blocked = shut.filter((check) => HOME_BLOCKED.has(check.port))
  if (blocked.length > 0) {
    steps.push(
      `Many home providers block ${listPorts(blocked.map((check) => check.port))} inbound. Try a different outside port.`
    )
  }
  return steps
}

// a tcp test says nothing about a service that only speaks udp
export function udpOnly(ports: readonly number[]): string[] {
  return ports.flatMap((port) => {
    const entry = portEntry(port)
    if (entry?.protocol !== "UDP") return []
    return `${entry.service} on ${port} uses UDP. This is a TCP test, so it says nothing about ${entry.service}.`
  })
}
