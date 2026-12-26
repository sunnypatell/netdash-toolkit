import { RR_TYPES } from "@/lib/net/dns-wire"
import type { DesktopOp, DesktopOps, Family, StartTls } from "@/types/desktop"
import { dns, dnsTrace } from "./dns"
import { Failure } from "./failure"
import { http } from "./http"
import { mtu, ping, trace } from "./icmp"
import { interfaces, listening, neighbours } from "./local"
import { scan } from "./scan"
import { STARTTLS_STEPS, tls } from "./tls"
import {
  validateDnsName,
  validateDnsServer,
  validateHost,
  validatePort,
  validatePorts,
  validateUrl,
  validateWhois,
  type Validation,
} from "./validation"
import { whois } from "./whois"

// everything here arrives from the page, so each field is checked before any work starts

type Input = Record<string, unknown>

export interface Context<K extends DesktopOp> {
  signal: AbortSignal
  emit: (event: DesktopOps[K]["event"]) => void
}

type Operation<K extends DesktopOp> = (
  input: Input,
  context: Context<K>
) => Promise<DesktopOps[K]["result"]>

const invalid = (message: string) => new Failure("invalid", message)

function take<T>(checked: Validation<T>): T {
  if (!checked.valid) throw invalid(checked.error)
  return checked.sanitized
}

// out of range is brought into range; anything that is not a number is a mistake
function whole(input: Input, key: string, fallback: number, min: number, max: number): number {
  const value = input[key]
  if (value === undefined) return fallback
  if (typeof value !== "number" || !Number.isFinite(value)) throw invalid(`${key} is a number.`)
  return Math.min(max, Math.max(min, Math.floor(value)))
}

function flag(input: Input, key: string): boolean {
  const value = input[key]
  if (value === undefined) return false
  if (typeof value !== "boolean") throw invalid(`${key} is true or false.`)
  return value
}

function family({ family: value }: Input): Family | undefined {
  if (value === undefined || value === 4 || value === 6) return value
  throw invalid("family is 4 or 6.")
}

function recordType({ type }: Input): string {
  const name = typeof type === "string" ? type.trim().toUpperCase() : ""
  if (name === "ANY") return "TYPE255"
  const code = /^TYPE(\d{1,5})$/.exec(name)?.[1]
  if (Object.hasOwn(RR_TYPES, name) || (code && Number(code) < 65536)) return name
  throw invalid("Choose a DNS record type, such as MX or TXT.")
}

function starttls({ starttls: value }: Input): StartTls | "none" | undefined {
  if (value === undefined || value === "none") return value
  if (typeof value === "string" && Object.hasOwn(STARTTLS_STEPS, value)) return value as StartTls
  throw invalid(`starttls is none or one of ${Object.keys(STARTTLS_STEPS).join(", ")}.`)
}

export const OPERATIONS: { readonly [K in DesktopOp]: Operation<K> } = {
  ping: async (input, context) =>
    ping(
      {
        host: take(validateHost(input.host)),
        count: whole(input, "count", 4, 1, 100),
        timeoutMs: whole(input, "timeoutMs", 2000, 500, 10_000),
        family: family(input),
      },
      context
    ),
  trace: async (input, context) =>
    trace(
      {
        host: take(validateHost(input.host)),
        maxHops: whole(input, "maxHops", 30, 1, 64),
        rounds: whole(input, "rounds", 3, 1, 10),
        family: family(input),
      },
      context
    ),
  scan: async (input, context) =>
    scan(
      {
        host: take(validateHost(input.host)),
        ports: take(validatePorts(input.ports)),
        timeoutMs: whole(input, "timeoutMs", 2000, 200, 10_000),
        concurrency: whole(input, "concurrency", 100, 1, 256),
        banners: flag(input, "banners"),
      },
      context
    ),
  dns: async (input, context) =>
    dns(
      {
        name: dnsName(input),
        type: recordType(input),
        server: take(validateDnsServer(input.server)),
        tcp: flag(input, "tcp"),
        dnssec: flag(input, "dnssec"),
      },
      context
    ),
  dnsTrace: async (input, context) =>
    dnsTrace({ name: dnsName(input), type: recordType(input) }, context),
  http: async (input, context) => {
    const { method = "HEAD" } = input
    if (method !== "HEAD" && method !== "GET") throw invalid("method is HEAD or GET.")
    return http(
      {
        url: take(validateUrl(input.url)),
        method,
        follow: whole(input, "follow", 0, 0, 20),
        timeoutMs: whole(input, "timeoutMs", 10_000, 500, 60_000),
      },
      context
    )
  },
  tls: async (input, context) => {
    const { port = 443, servername } = input
    if (!validatePort(port)) throw invalid("Ports run from 1 to 65535.")
    return tls(
      {
        host: take(validateHost(input.host)),
        port,
        ...(servername === undefined ? {} : { servername: take(validateHost(servername)) }),
        starttls: starttls(input),
      },
      context
    )
  },
  whois: async (input, context) => whois(take(validateWhois(input.query)), context),
  mtu: async (input, context) => mtu({ host: take(validateHost(input.host)) }, context),
  interfaces: async (_input, context) => interfaces({}, context),
  neighbours: async (_input, context) => neighbours({}, context),
  listening: async (_input, context) => listening({}, context),
}

// an address is a fair thing to look up: it stands for the name it points back to
function dnsName({ name }: Input): string {
  const address = validateHost(name)
  return address.valid && /^[\d.]+$|:/.test(address.sanitized)
    ? address.sanitized.replace(/%.*$/, "")
    : take(validateDnsName(name))
}

export const isOperation = (name: unknown): name is DesktopOp =>
  typeof name === "string" && Object.hasOwn(OPERATIONS, name)
