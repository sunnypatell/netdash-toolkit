export type MeasurementType = "ping" | "traceroute" | "mtr" | "dns" | "http"
export type FailureSource = "target" | "resolver" | "internal"

// ---- request ----
export interface GpLocation {
  magic?: string // up to 4 filters joined with "+", max 128 chars
  continent?: "AF" | "AN" | "AS" | "EU" | "NA" | "OC" | "SA"
  region?: string
  country?: string // iso 3166-1 alpha-2
  state?: string // us only
  city?: string
  asn?: number
  network?: string
  tags?: string[]
  limit?: number // 1-50, not allowed together with the top level limit
}
export type DnsQueryType =
  | "A"
  | "AAAA"
  | "ANY"
  | "CNAME"
  | "DNSKEY"
  | "DS"
  | "HTTPS"
  | "MX"
  | "NS"
  | "NSEC"
  | "PTR"
  | "RRSIG"
  | "SOA"
  | "TXT"
  | "SRV"
  | "SVCB"
export interface PingOptions {
  packets?: number
  protocol?: "ICMP" | "TCP"
  port?: number
  ipVersion?: 4 | 6
}
export interface TracerouteOptions {
  protocol?: "ICMP" | "TCP" | "UDP"
  port?: number
  ipVersion?: 4 | 6
}
export interface MtrOptions {
  packets?: number
  protocol?: "ICMP" | "TCP" | "UDP"
  port?: number
  ipVersion?: 4 | 6
}
export interface DnsOptions {
  query?: { type?: DnsQueryType }
  resolver?: string // ipv4, ipv6 or hostname
  protocol?: "UDP" | "TCP"
  port?: number
  trace?: boolean
  ipVersion?: 4 | 6 // only when resolver is a hostname
}
export interface HttpOptions {
  request?: {
    method?: "HEAD" | "GET" | "OPTIONS"
    host?: string // also sets the sni
    path?: string // needs a token unless allowlisted
    query?: string // needs a token
    headers?: Record<string, string> // needs a token
  }
  protocol?: "HTTP" | "HTTPS" | "HTTP2"
  port?: number
  resolver?: string // ip only
  ipVersion?: 4 | 6
}
interface RequestBase {
  target: string
  locations?: GpLocation[] | string // string = id of an earlier measurement, reuses its probes
  limit?: number // 1-50 anonymous
  timeout?: number // 5-30 seconds, probe side
  inProgressUpdates?: boolean
}
export type MeasurementRequest = RequestBase &
  (
    | { type: "ping"; measurementOptions?: PingOptions }
    | { type: "traceroute"; measurementOptions?: TracerouteOptions }
    | { type: "mtr"; measurementOptions?: MtrOptions }
    | { type: "dns"; measurementOptions?: DnsOptions }
    | { type: "http"; measurementOptions?: HttpOptions }
  )
export interface CreateMeasurementResponse {
  id: string
  probesCount: number
}

// ---- response ----
export interface ProbeInfo {
  continent: string
  region: string
  country: string
  state: string | null
  city: string
  asn: number
  network: string
  latitude: number
  longitude: number
  tags: string[]
  resolvers: string[] // ip or the literal "private"
}
interface InProgress {
  status: "in-progress"
  rawOutput: string
  rawHeaders?: string
  rawBody?: string
} // rawHeaders and rawBody are sent for http only
interface Offline {
  status: "offline"
  rawOutput: string
}
interface Failed {
  status: "failed"
  failureSource?: FailureSource
  rawOutput: string
}

export interface PingStats {
  min: number | null
  avg: number | null
  max: number | null
  total: number
  rcv: number
  drop: number
  loss: number
}
type AllNull<T> = { [K in keyof T]: null }
export interface PingFinished {
  status: "finished"
  rawOutput: string
  resolvedAddress: string
  resolvedHostname: string
  timings: { rtt: number; ttl?: number }[] // ttl for icmp only, lost packets are absent
  stats: PingStats
}
export interface PingFailed extends Failed {
  resolvedAddress?: string | null
  resolvedHostname?: string | null
  timings?: { rtt: number; ttl?: number }[]
  stats?: PingStats | AllNull<PingStats>
}

export interface TracerouteHop {
  resolvedAddress: string | null
  resolvedHostname: string | null
  timings: { rtt: number }[]
}
export interface TracerouteFinished {
  status: "finished"
  rawOutput: string
  resolvedAddress: string | null
  resolvedHostname: string | null
  hops: TracerouteHop[]
}
export interface TracerouteFailed extends Failed {
  resolvedAddress?: string | null
}

export interface MtrStats extends PingStats {
  stDev: number | null
  jMin: number | null
  jAvg: number | null
  jMax: number | null
}
export interface MtrHop {
  asn: number[]
  resolvedAddress: string | null
  resolvedHostname: string | null
  stats: MtrStats
  timings: { rtt: number }[]
}
export interface MtrFinished {
  status: "finished"
  rawOutput: string
  resolvedAddress: string | null
  resolvedHostname: string | null
  hops: MtrHop[]
}
export interface MtrFailed extends Failed {
  resolvedAddress?: string | null
  resolvedHostname?: string | null
  hops?: MtrHop[]
}

export interface DnsAnswer {
  name: string
  type: string
  ttl: number
  class: string
  value: string
}
export interface DnsHop {
  statusCode: number
  statusCodeName: string
  resolver: string
  answers: DnsAnswer[]
  timings: { total: number }
}
export interface DnsFinished extends DnsHop {
  status: "finished"
  rawOutput: string
}
export interface DnsTraceFinished {
  status: "finished"
  rawOutput: string
  hops: DnsHop[]
}
export interface DnsFailed extends Failed {
  statusCode?: number | null
  statusCodeName?: string | null
  resolver?: string | null
  answers?: DnsAnswer[]
  timings?: { total: number | null }
  hops?: DnsHop[]
}

export interface TlsInfo {
  authorized: boolean
  error?: string // node/openssl code, only when authorized is false
  protocol: string
  cipherName: string
  createdAt: string // not before, iso
  expiresAt: string // not after, iso
  subject: { CN?: string; alt?: string } // alt = "DNS:a, DNS:b, IP Address:1.1.1.1"
  issuer: { C?: string; O?: string; CN?: string }
  keyType: "RSA" | "EC" | null
  keyBits: number | null
  serialNumber: string
  fingerprint256: string
  publicKey: string | null
}
export type HttpHeaders = Record<string, string | string[]> // lowercase names
export interface HttpFinished {
  status: "finished"
  rawOutput: string
  resolvedAddress: string | null
  statusCode: number
  statusCodeName: string // "" on http/2
  headers: HttpHeaders
  rawHeaders: string
  rawBody: string | null // null for HEAD and empty bodies, max 10000 chars
  truncated: boolean
  timings: {
    total: number
    dns: number | null
    tcp: number
    tls: number | null
    firstByte: number
    download: number
  }
  tls: TlsInfo | null
}
export interface HttpFailed extends Failed {
  resolvedAddress?: string | null
  statusCode?: number | null
  statusCodeName?: string | null
  headers?: HttpHeaders
  rawHeaders?: string | null
  rawBody?: string | null
  truncated?: boolean
  timings?: {
    total: number | null
    dns: number | null
    tcp: number | null
    tls: number | null
    firstByte: number | null
    download: number | null
  }
  tls?: TlsInfo | null
}

export interface ResultByType {
  ping: PingFinished | PingFailed
  traceroute: TracerouteFinished | TracerouteFailed
  mtr: MtrFinished | MtrFailed
  dns: DnsFinished | DnsTraceFinished | DnsFailed
  http: HttpFinished | HttpFailed
}
interface MeasurementBase<T extends MeasurementType, O> {
  id: string
  type: T
  target: string
  status: "in-progress" | "finished"
  createdAt: string
  updatedAt: string
  probesCount: number
  locations?: GpLocation[] // omitted when not given
  limit?: number // omitted when default
  timeout?: number // omitted when default
  measurementOptions?: O // non default values only
  results: { probe: ProbeInfo; result: ResultByType[T] | InProgress | Offline }[]
}
export type Measurement =
  | MeasurementBase<"ping", PingOptions>
  | MeasurementBase<"traceroute", TracerouteOptions>
  | MeasurementBase<"mtr", MtrOptions>
  | MeasurementBase<"dns", DnsOptions>
  | MeasurementBase<"http", HttpOptions>

export interface RateLimits {
  rateLimit: {
    measurements: {
      create: { type: "ip" | "user"; limit: number; remaining: number; reset: number }
    }
  }
  credits?: { remaining: number } // only with a token
}
export interface Probe {
  version: string
  location: Omit<ProbeInfo, "tags" | "resolvers">
  tags: string[]
  resolvers: string[]
}
export type ApiErrorType =
  | "validation_error"
  | "no_probes_found"
  | "rate_limit_exceeded"
  | "insufficient_credits"
  | "too_many_requests"
  | "authentication_required"
  | "unauthorized"
  | "insufficient_permissions"
  | "access_forbidden"
  | "not_found"
  | "api_error"
export interface ApiErrorBody {
  // a proxy in between can answer with json of its own
  error?: { type: ApiErrorType; message: string; params?: Record<string, string> }
  links?: { documentation?: string }
}
