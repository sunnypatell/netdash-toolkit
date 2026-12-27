import { isValidIPv4, isValidIPv6 } from "@/lib/network-utils"
import { isHostName, stripZonePrefix, type Draft, type Problem } from "./record"

// ---- srv (rfc 2782)

export interface SrvRow {
  id: string
  priority: string
  weight: string
  port: string
  target: string
}

export interface SrvState {
  service: string
  rows: SrvRow[]
}

export const SRV_SERVICES: Record<string, { port: string; use: string }> = {
  "_sip._tls": { port: "443", use: "Phone calls over SIP with TLS" },
  "_sipfederationtls._tcp": { port: "5061", use: "Teams and Skype federation" },
  "_minecraft._tcp": { port: "25565", use: "A Minecraft server" },
  "_ldap._tcp": { port: "389", use: "Directory lookups" },
  "_kerberos._tcp": { port: "88", use: "Kerberos sign-in" },
  "_xmpp-client._tcp": { port: "5222", use: "Chat clients over XMPP" },
  "_imaps._tcp": { port: "993", use: "Mail apps finding the IMAP server" },
  "_submissions._tcp": { port: "465", use: "Mail apps finding the sending server" },
  "_caldavs._tcp": { port: "443", use: "Calendar apps" },
  "_matrix-fed._tcp": { port: "8448", use: "Matrix federation" },
}

export const SRV_START: SrvState = {
  service: "_sip._tls",
  rows: [{ id: "1", priority: "10", weight: "10", port: "443", target: "" }],
}

export function readSrvRows(values: readonly string[]): SrvRow[] | null {
  const rows = values.flatMap((value, index) => {
    const match = /^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)$/.exec(stripZonePrefix(value, "SRV"))
    if (!match) return []
    const [, priority, weight, port, target] = match
    return [{ id: `r${index}`, priority, weight, port, target: target.replace(/(.)\.$/, "$1") }]
  })
  return rows.length > 0 ? rows : null
}

const isUint16 = (text: string) => /^\d{1,5}$/.test(text) && Number(text) <= 65535

export const isServiceName = (text: string) => /^_[a-z0-9-]{1,62}\._[a-z0-9-]{1,62}$/i.test(text)

export function srvRowError(row: SrvRow): string | null {
  if (![row.priority, row.weight, row.port].every(isUint16)) {
    return "Priority, weight and port are numbers from 0 to 65535"
  }
  if (isValidIPv4(row.target) || isValidIPv6(row.target)) {
    return `The target has to be a host name, and ${row.target} is an address`
  }
  if (row.target !== "" && row.target !== "." && !isHostName(row.target)) {
    return `${row.target} is not a host name, such as server.example.com`
  }
  return null
}

const absolute = (host: string) => (host === "." ? host : `${host.replace(/\.$/, "")}.`)

export function buildSrv({ service, rows }: SrvState, domain: string): Draft {
  const problems: Problem[] = rows.flatMap((row) => {
    const text = srvRowError(row)
    return text ? [{ level: "error" as const, text, field: row.id }] : []
  })
  if (!isServiceName(service)) {
    problems.push({
      level: "error",
      text: "The service is two names that start with an underscore, such as _sip._tcp",
      field: "service",
    })
  }
  const ready = rows.filter((row) => row.target && srvRowError(row) === null)
  const name = `${service}.${domain}`
  const records = isServiceName(service)
    ? ready.map((row) => ({
        name,
        type: "SRV" as const,
        value: `${Number(row.priority)} ${Number(row.weight)} ${Number(row.port)} ${absolute(row.target)}`,
      }))
    : []
  const lowest = Math.min(...ready.map((row) => Number(row.priority)))
  const first = ready.filter((row) => Number(row.priority) === lowest)
  const use = SRV_SERVICES[service.toLowerCase()]?.use
  return {
    records,
    summary: first[0]
      ? first[0].target === "."
        ? `${domain} says it does not offer ${service}.`
        : `Clients looking for ${service} at ${domain} connect to ${first
            .map((row) => `${row.target} on port ${Number(row.port)}`)
            .join(" or ")}${ready.length > first.length ? " first" : ""}${
            first.length > 1 ? ", and the weights set how often each is picked" : ""
          }.`
      : "Enter the server that runs the service, and the record appears here.",
    parts: [
      {
        text: service,
        meaning: use ? `${use}.` : "The service and its protocol, tcp, udp or tls.",
      },
      ...ready.map((row) => ({
        text: `${row.priority} ${row.weight} ${row.port} ${row.target}`,
        meaning: `Priority ${row.priority}, lowest is tried first. Weight ${row.weight} shares load between equal priorities.`,
      })),
    ],
    problems,
  }
}

// ---- https and svcb (rfc 9460)

export interface SvcbState {
  type: "HTTPS" | "SVCB"
  priority: string
  target: string
  alpn: string
  port: string
  ipv4: string
  ipv6: string
  // parameters without a field of their own, kept as written
  other: string
}

export const SVCB_START: SvcbState = {
  type: "HTTPS",
  priority: "1",
  target: ".",
  alpn: "h3, h2",
  port: "",
  ipv4: "",
  ipv6: "",
  other: "",
}

const list = (text: string) => text.split(/[\s,;]+/).filter(Boolean)

export function readSvcbState(
  values: readonly string[],
  type: SvcbState["type"] = "HTTPS"
): SvcbState | null {
  for (const value of values) {
    const text = stripZonePrefix(stripZonePrefix(value, "HTTPS"), "SVCB")
    const match = /^(\d{1,5})\s+(\S+)\s*(.*)$/.exec(text)
    if (!match) continue
    const params = new Map(
      [...match[3].matchAll(/([a-z0-9-]+)(?:=("[^"]*"|\S*))?/gi)].map(([raw, key, content]) => [
        key.toLowerCase(),
        { raw, content: (content ?? "").replace(/^"|"$/g, "") },
      ])
    )
    const take = (key: string) => {
      const content = params.get(key)?.content ?? ""
      params.delete(key)
      return content
    }
    return {
      type,
      priority: match[1],
      target: match[2] === "." ? "." : match[2].replace(/\.$/, ""),
      alpn: take("alpn").split(",").join(", "),
      port: take("port"),
      ipv4: take("ipv4hint").split(",").join(", "),
      ipv6: take("ipv6hint").split(",").join(", "),
      other: [...params.values()].map((entry) => entry.raw).join(" "),
    }
  }
  return null
}

const ALPN: Record<string, string> = {
  h3: "HTTP/3",
  h2: "HTTP/2",
  "http/1.1": "HTTP/1.1",
  dot: "DNS over TLS",
}

export function buildSvcb(state: SvcbState, domain: string): Draft {
  const problems: Problem[] = []
  const error = (field: string, text: string) => problems.push({ level: "error", text, field })
  const alias = Number(state.priority) === 0
  const alpn = list(state.alpn)
  const v4 = list(state.ipv4)
  const v6 = list(state.ipv6)
  const { target } = state
  // only an https record is for browsers, and only it moves them to https
  const web = state.type === "HTTPS"

  if (!isUint16(state.priority)) error("priority", "The priority is 0 for an alias, or 1 and up")
  const waiting = alias && target === ""
  if (!waiting && target !== "." && !isHostName(target)) {
    error(
      "target",
      `${target || "An empty target"} is not a host name. A single dot means the domain itself`
    )
  }
  if (state.port && (!isUint16(state.port) || Number(state.port) === 0)) {
    error("port", "The port is a number from 1 to 65535")
  }
  for (const address of v4)
    if (!isValidIPv4(address)) error("ipv4", `${address} is not an IPv4 address`)
  for (const address of v6)
    if (!isValidIPv6(address) || /[%[\]]/.test(address))
      error("ipv6", `${address} is not an IPv6 address`)
  const params = [
    ...(alpn.length > 0
      ? [
          {
            text: `alpn="${alpn.join(",")}"`,
            meaning: `The server speaks ${alpn.map((id) => ALPN[id] ?? id).join(" and ")}, so ${web ? "browsers" : "clients"} start with it.`,
          },
        ]
      : []),
    ...(state.port
      ? [{ text: `port=${state.port}`, meaning: `Connect to port ${state.port}.` }]
      : []),
    ...(v4.length > 0
      ? [
          {
            text: `ipv4hint=${v4.join(",")}`,
            meaning: "IPv4 addresses to try before the A lookup returns.",
          },
        ]
      : []),
    ...(v6.length > 0
      ? [
          {
            text: `ipv6hint=${v6.join(",")}`,
            meaning: "IPv6 addresses to try before the AAAA lookup returns.",
          },
        ]
      : []),
    ...(state.other ? [{ text: state.other, meaning: "Kept as it was in the record." }] : []),
  ]
  if (alias && target === ".") {
    error("target", "An alias needs a target, because a dot here means the service does not exist")
  }
  if (alias && params.length > 0) {
    problems.push({ level: "warning", text: "An alias takes no parameters, so they are left out" })
  }
  if (v4.length > 0 || v6.length > 0) {
    problems.push({
      level: "note",
      text: "Hints go stale. Update them whenever the addresses change",
    })
  }
  const used = alias ? [] : params
  const host = target === "." ? "." : `${target.replace(/\.$/, "")}.`
  const value = [state.priority, host, ...used.map((param) => param.text)].join(" ")
  const where = target === "." ? domain : target
  return {
    records:
      waiting || problems.some((problem) => problem.level === "error")
        ? []
        : [{ name: domain, type: state.type, value }],
    summary: waiting
      ? "Enter the name this should point to, and the record appears here."
      : alias
        ? `${domain} is an alias of ${where}, which also works at the top of a zone, where CNAME does not.`
        : `${web ? "Browsers" : "Clients of this service"} reach ${domain} at ${where}${state.port ? ` port ${state.port}` : ""}${
            alpn.length > 0 ? ` with ${alpn.map((id) => ALPN[id] ?? id).join(" or ")}` : ""
          }${web ? " and go straight to HTTPS" : ""}.`,
    parts: waiting
      ? []
      : [
          {
            text: state.priority,
            meaning: alias ? "0 makes this an alias." : "The lowest number is tried first.",
          },
          {
            text: host,
            meaning: target === "." ? `The same name, ${domain}.` : `The server is ${target}.`,
          },
          ...used,
        ],
    problems,
  }
}
