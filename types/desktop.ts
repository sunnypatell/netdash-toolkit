// the contract between the page and the main process: every operation streams, resolves and can stop

export type Family = 4 | 6

export interface DesktopFailure {
  code:
    | "unresolved"
    | "invalid"
    | "unreachable"
    | "refused"
    | "timeout"
    | "denied"
    | "missing-tool"
    | "cancelled"
    | "failed"
  message: string
}

export interface PingReply {
  seq: number
  // null when no reply came back
  ms: number | null
  ttl?: number
}

export interface PingReport {
  ip: string
  sent: number
  received: number
  replies: PingReply[]
}

export interface TraceHop {
  hop: number
  // null when nothing answered at this distance
  ip: string | null
  name?: string
  asn?: number
  sent: number
  received: number
  best: number | null
  avg: number | null
  worst: number | null
}

export interface TraceReport {
  ip: string
  hops: TraceHop[]
  reached: boolean
}

export type PortState = "open" | "closed" | "filtered" | "unreachable"

export interface PortReport {
  port: number
  state: PortState
  ms?: number
  // first line the service volunteered, when asked for
  banner?: string
}

export interface DnsReply {
  server: string
  status: string
  authoritative: boolean
  authenticated: boolean
  ms: number
  // txt data keeps its quotes and escapes, as dig prints it
  answers: { name: string; type: string; ttl: number; data: string }[]
  authority: { name: string; type: string; ttl: number; data: string }[]
  // rfc 8914: the server's own reason for a failure
  errors?: { code: number; text: string }[]
}

export interface HttpHop {
  url: string
  status: number
  statusText: string
  httpVersion: string
  // in arrival order with original casing; repeated names stay separate
  headers: [string, string][]
  location?: string
  ip?: string
  // how long each phase took, in ms
  timings: { dns?: number; tcp?: number; tls?: number; firstByte?: number; total: number }
  // set for https hops that completed a handshake
  tls?: { protocol: string; cipher: string; authorized: boolean; error?: string }
}

export interface Certificate {
  subject: string
  issuer: string
  names: string[]
  validFrom: string
  validTo: string
  serial: string
  fingerprint256: string
  keyType: string
  keyBits: number | null
  pem: string
}

export type StartTls = "smtp" | "imap" | "pop3" | "ftp" | "ldap" | "postgres"

export interface TlsReport {
  ip: string
  protocol: string
  cipher: string
  authorized: boolean
  // openssl's code, such as CERT_HAS_EXPIRED
  error?: string
  // what the server sent, leaf first
  chain: Certificate[]
  alpn?: string
  starttls?: StartTls
  // a version that could not be tested is left out
  protocols: { name: "TLSv1" | "TLSv1.1" | "TLSv1.2" | "TLSv1.3"; supported: boolean }[]
}

export interface NetworkAddress {
  address: string
  prefix: number
  family: Family
  scope: "global" | "private" | "link-local" | "loopback"
}

export interface NetworkInterface {
  name: string
  mac: string
  internal: boolean
  addresses: NetworkAddress[]
}

export interface Neighbour {
  ip: string
  mac: string
  interface?: string
  kind: "unicast" | "multicast" | "broadcast"
}

export interface ListeningPort {
  protocol: "tcp" | "udp"
  address: string
  port: number
  pid?: number
  process?: string
}

interface Op<Args, Result, Event = never> {
  args: Args
  result: Result
  event: Event
}

export interface DesktopOps {
  ping: Op<
    { host: string; count?: number; timeoutMs?: number; family?: Family },
    PingReport,
    PingReply
  >
  trace: Op<
    { host: string; maxHops?: number; rounds?: number; family?: Family },
    TraceReport,
    TraceHop
  >
  scan: Op<
    { host: string; ports: number[]; timeoutMs?: number; concurrency?: number; banners?: boolean },
    { ip: string; ports: PortReport[] },
    PortReport
  >
  // `server` is an address or a name, with an optional port; without it the system's own is asked
  dns: Op<
    { name: string; type: string; server?: string; tcp?: boolean; dnssec?: boolean },
    DnsReply
  >
  // from the root servers down, one reply per referral
  dnsTrace: Op<{ name: string; type: string }, { steps: DnsReply[] }, DnsReply>
  http: Op<
    { url: string; method?: "HEAD" | "GET"; follow?: number; timeoutMs?: number },
    { hops: HttpHop[] },
    HttpHop
  >
  // mail, ftp, ldap and postgres ports are upgraded first; `starttls` forces or refuses that
  tls: Op<
    { host: string; port?: number; servername?: string; starttls?: StartTls | "none" },
    TlsReport
  >
  whois: Op<{ query: string }, { answers: { server: string; text: string }[] }>
  mtu: Op<{ host: string }, { ip: string; mtu: number }, { size: number; fits: boolean }>
  interfaces: Op<
    Record<string, never>,
    {
      interfaces: NetworkInterface[]
      dnsServers: string[]
      // the router of the default route
      gateway?: string
      // where internet traffic really leaves; null with no way out, absent when that is not known
      exit?: { address: string; interface?: string; gateway?: string } | null
    }
  >
  neighbours: Op<Record<string, never>, { entries: Neighbour[] }>
  listening: Op<Record<string, never>, { ports: ListeningPort[] }>
}

export type DesktopOp = keyof DesktopOps

export type DesktopOutcome<K extends DesktopOp> =
  { ok: true; result: DesktopOps[K]["result"] } | { ok: false; error: DesktopFailure }

// what preload exposes as window.netdash
export interface DesktopBridge {
  readonly platform: "win32" | "darwin" | "linux"
  readonly version: string
  run<K extends DesktopOp>(
    op: K,
    args: DesktopOps[K]["args"],
    onEvent?: (event: DesktopOps[K]["event"]) => void
  ): { done: Promise<DesktopOutcome<K>>; cancel: () => void }
}

declare global {
  interface Window {
    netdash?: DesktopBridge
  }
}
