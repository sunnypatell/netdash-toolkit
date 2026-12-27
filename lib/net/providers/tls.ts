import type { Finding } from "@/lib/findings"
import { DesktopError, runDesktop } from "@/lib/desktop"
import { cached } from "@/lib/net/cache"
import { resolveDns } from "@/lib/net/doh"
import { measure } from "@/lib/net/globalping/client"
import { probeLabel, probeNetwork, toLocations } from "@/lib/net/globalping/locations"
import {
  failureText,
  isFinished,
  lookupFailure,
  probeRows,
  type ProbeRow,
} from "@/lib/net/globalping/results"
import type { MeasurementRequest, TlsInfo } from "@/lib/net/globalping/types"
import { NetError, describeNetError, isAbort, requestRaw } from "@/lib/net/request"
import { hiddenReason } from "@/lib/net/special-use"
import { parseHost, targetText } from "@/lib/net/target"
import { compressIPv6, isValidIPv6 } from "@/lib/network-utils"
import type { Certificate } from "@/lib/x509/certificate"
import {
  parseCaa,
  type CaaPolicy,
  type ServedCertificate,
  type TlsObservation,
  type Trust,
} from "@/lib/x509/live"
import { isAddress } from "@/lib/x509/names"

const NETWORKCALC_API = "https://networkcalc.com/api/security/certificate/"

// ---- what to check

export interface TlsTarget {
  host: string
  port: number
}

// these begin in plain text and upgrade, which a probe cannot follow. `app` is what the desktop app can
const STARTTLS: Record<number, { openssl: string; instead?: number; app?: boolean }> = {
  21: { openssl: "ftp", instead: 990, app: true },
  25: { openssl: "smtp", instead: 465, app: true },
  110: { openssl: "pop3", instead: 995, app: true },
  143: { openssl: "imap", instead: 993, app: true },
  389: { openssl: "ldap", instead: 636, app: true },
  587: { openssl: "smtp", instead: 465, app: true },
  2525: { openssl: "smtp", instead: 465, app: true },
  3306: { openssl: "mysql" },
  5222: { openssl: "xmpp" },
  5432: { openssl: "postgres", app: true },
}

// tls from the first byte, but not http, so an http probe learns nothing from them
const NOT_HTTP = new Set([465, 563, 636, 853, 989, 990, 993, 995, 3269, 5061, 5671, 6697, 8883])

export function parseTlsTarget(input: string, desktop = false): TlsTarget | { error: string } {
  const target = parseHost(input)
  if (!target) return { error: "Enter a host name, such as example.com or mail.example.com:993." }
  const host = targetText(target)
  const port = target.port ?? 443
  if (port === 80) {
    return {
      error: "Port 80 is plain HTTP and has no certificate. Leave the port off to check 443.",
    }
  }
  const upgrade = STARTTLS[port]
  if (upgrade && !(desktop && upgrade.app)) {
    const other = upgrade.instead ? `Try ${bracketed(host)}:${upgrade.instead}, or run: ` : "Run: "
    return {
      error: `Port ${port} starts unencrypted and upgrades later (STARTTLS), which this check cannot follow. ${other}openssl s_client -starttls ${upgrade.openssl} -connect ${bracketed(host)}:${port}`,
    }
  }
  const hidden = hiddenReason(host)
  if (hidden && !desktop) {
    return {
      error: `${hidden}, so nothing on the internet can reach it. The desktop app can, or paste the certificate into the Certificate Decoder.`,
    }
  }
  return { host, port }
}

const bracketed = (host: string) => (isValidIPv6(host) ? `[${host}]` : host)

export const targetLabel = ({ host, port }: TlsTarget) =>
  port === 443 ? host : `${bracketed(host)}:${port}`

export function opensslCommand({ host, port }: TlsTarget): string {
  const upgrade = STARTTLS[port]
  return [
    `openssl s_client -connect ${bracketed(host)}:${port}`,
    ...(upgrade ? [`-starttls ${upgrade.openssl}`] : []),
    ...(isAddress(host) ? [] : [`-servername ${host}`]),
    "-showcerts </dev/null | openssl x509 -noout -subject -issuer -dates -ext subjectAltName",
  ].join(" ")
}

export function parseTargetList(text: string, desktop = false) {
  const targets = new Map<string, TlsTarget>()
  const rejected: { input: string; error: string }[] = []
  for (const input of text.split(/[\s,;]+/).filter(Boolean)) {
    const parsed = parseTlsTarget(input, desktop)
    if ("error" in parsed) rejected.push({ input, error: parsed.error })
    else targets.set(targetLabel(parsed), parsed)
  }
  return { targets: [...targets.values()], rejected }
}

// ---- the live certificate

export type Vantage = "here" | "one" | "three"

export interface PlaceAnswer {
  id: string
  from: string
  network: string
  seen: TlsObservation
}

export interface TlsCheck {
  // the worst answer when several places disagree, so a bad server never hides behind a good one
  seen: TlsObservation
  source: "globalping" | "networkcalc" | "desktop"
  places: PlaceAnswer[]
  measurementId?: string
  // everything the server sent, leaf first; only a real socket sees more than the leaf
  chain?: Certificate[]
  // why networkcalc answered instead of a probe, as a clause
  fallback?: string
  raw: string
  at: number
}

const issuerName = (organization = "", common = "") =>
  organization && common && !common.includes(organization)
    ? `${organization} (${common})`
    : common || organization || "an unnamed issuer"

const CURVE_BY_BITS: Record<number, string> = { 256: "P-256", 384: "P-384", 521: "P-521" }

function probedKey({ keyType, keyBits }: TlsInfo): ServedCertificate["key"] {
  if (keyType === "RSA") return { type: "RSA", bits: keyBits, label: `RSA ${keyBits ?? ""}`.trim() }
  if (keyType === "EC") {
    return { type: "EC", bits: keyBits, label: `EC ${CURVE_BY_BITS[keyBits ?? 0] ?? ""}`.trim() }
  }
  return { type: "other", bits: keyBits, label: "Not reported" }
}

// "DNS:a.com, IP Address:1.1.1.1, URI:https://...": only the first two kinds can match a host
const HOST_NAMES = /(?:DNS|IP Address):([^,\s"]+)/g

export function servedFromProbe(tls: TlsInfo): ServedCertificate {
  return {
    // browsers ignore the common name, so a certificate without this list covers nothing
    names: [...(tls.subject.alt ?? "").matchAll(HOST_NAMES)].map(([, name]) =>
      isValidIPv6(name) ? compressIPv6(name) : name
    ),
    commonName: tls.subject.CN ?? "",
    issuer: issuerName(tls.issuer.O, tls.issuer.CN),
    issuerOrganization: tls.issuer.O ?? tls.issuer.CN ?? "",
    validFrom: Date.parse(tls.createdAt),
    validTo: Date.parse(tls.expiresAt),
    key: probedKey(tls),
    serial: tls.serialNumber,
    sha256: tls.fingerprint256.toUpperCase(),
  }
}

async function servedFromDer(certificate: Certificate): Promise<ServedCertificate> {
  const [{ attribute, partyName, serverNames }, { certificatePem }, { fingerprintsOf }] =
    await Promise.all([
      import("@/lib/x509/certificate"),
      import("@/lib/x509/decode"),
      import("@/lib/x509/verify"),
    ])
  return {
    names: serverNames(certificate),
    commonName: attribute(certificate.subject, "CN") ?? "",
    issuer: partyName(certificate.issuer),
    issuerOrganization: attribute(certificate.issuer, "O") ?? partyName(certificate.issuer),
    validFrom: certificate.validFrom,
    validTo: certificate.validTo,
    key: certificate.key,
    serial: certificate.serial,
    sha256: (await fingerprintsOf(certificate)).sha256,
    signature: certificate.signatureAlgorithm.name,
    pem: certificatePem(certificate),
  }
}

async function readPems(text: string): Promise<Certificate[]> {
  const { decodeText } = await import("@/lib/x509/decode")
  return decodeText(text).filter((item): item is Certificate => item.kind === "certificate")
}

// the handshake worked and http did not, so whoever only wants the certificate can still get it
const PAST_THE_HANDSHAKE: [RegExp, string][] = [
  [/does not match the HTTP/i, "this port does not speak HTTP"],
  [/certificate required/i, "the server wants a client certificate, which a probe does not have"],
  [/first response byte|downloading the response/i, "the page behind it did not answer in time"],
]

const pastHandshake = (text: string) =>
  PAST_THE_HANDSHAKE.find(([pattern]) => pattern.test(text))?.[1]

// the end of "No certificate from example.com: ..."
export function failureClause(
  result: { status: string; rawOutput?: string },
  port: number
): string {
  const text = result.rawOutput ?? ""
  const other = asClause(failureText(result))
  if (lookupFailure(text)) return other
  if (/ENOTFOUND|ENODATA|NXDOMAIN/i.test(text)) return "the name does not resolve"
  if (/private ip/i.test(text)) return "the name points to a private address"
  if (/ECONNREFUSED/i.test(text)) return `port ${port} is closed`
  if (/establishing the TCP|ETIMEDOUT|EHOSTUNREACH/i.test(text))
    return `nothing answers on port ${port}`
  if (/during the TLS handshake/i.test(text)) {
    return `port ${port} accepts connections but does not finish the TLS handshake`
  }
  if (/wrong version number|packet length too long|http request/i.test(text)) {
    return `port ${port} answers, but not with TLS`
  }
  if (/unsupported protocol|protocol version|version too low|shared cipher/i.test(text)) {
    return "it offers no TLS version or cipher that current clients accept"
  }
  if (/unrecognized name/i.test(text)) return "the server does not know this name"
  // alert 40 covers both, and a cdn sends it for every name it holds no certificate for
  if (/handshake failure/i.test(text)) {
    return "the server refused the handshake. Either it has no certificate for this name, or no TLS version or cipher that current clients accept"
  }
  if (/ECONNRESET|socket hang up/i.test(text))
    return "it closed the connection during the handshake"
  const reason = pastHandshake(text)
  if (reason) return `TLS works on port ${port}, but ${reason}, so the certificate was not returned`
  return other
}

function observe(target: TlsTarget, result: ProbeRow<HttpResult>["result"]): TlsObservation {
  const base = { ...target, certificate: null, trust: "unchecked" as Trust }
  if (!isFinished(result) || !result.tls) {
    const ip = "resolvedAddress" in result ? (result.resolvedAddress ?? undefined) : undefined
    return { ...base, ip, failure: failureClause(result, target.port) }
  }
  const header = result.headers["strict-transport-security"]
  return {
    ...target,
    certificate: servedFromProbe(result.tls),
    trust: result.tls.authorized ? "trusted" : "untrusted",
    error: result.tls.error,
    protocol: result.tls.protocol,
    cipher: result.tls.cipherName,
    ip: result.resolvedAddress ?? undefined,
    hsts: (Array.isArray(header) ? header[0] : header) ?? null,
  }
}

type HttpMeasurement = Awaited<ReturnType<typeof runProbe>>
type HttpResult = HttpMeasurement["results"][number]["result"]

const THREE_PLACES = ["US", "DE", "SG"]

function runProbe({ host, port }: TlsTarget, from: Vantage, signal: AbortSignal) {
  const request = {
    type: "http" as const,
    target: host,
    ...(from === "three" ? { locations: toLocations(THREE_PLACES) } : { limit: 1 }),
    measurementOptions: {
      request: { method: "HEAD" as const },
      ...(port === 443 ? {} : { port }),
    },
  } satisfies MeasurementRequest
  return measure(request, { signal })
}

// the one that fails, and among those that pass, the one that ends first
function isWorse(a: TlsObservation, b: TlsObservation): boolean {
  if (!a.certificate || !b.certificate) return b.certificate === null && a.certificate !== null
  if (a.trust !== b.trust) return a.trust === "untrusted"
  return a.certificate.validTo < b.certificate.validTo
}

async function fromProbes(
  target: TlsTarget,
  from: Vantage,
  signal: AbortSignal
): Promise<TlsCheck> {
  let measurement = await runProbe(target, from, signal)
  const ownFault = ({ result }: { result: HttpResult }) =>
    result.status === "offline" ||
    (result.status === "failed" && result.failureSource === "internal")
  if (measurement.results.every(ownFault)) measurement = await runProbe(target, from, signal)

  const rows = probeRows(measurement)
  const places = rows.map(({ key, probe, result }) => ({
    id: key,
    from: probeLabel(probe),
    network: probeNetwork(probe),
    seen: observe(target, result),
  }))
  if (places.length === 0) {
    throw new NetError("unreachable", "api.globalping.io", "No probe was free to run the check")
  }
  return {
    seen: places.reduce((worst, { seen }) => (isWorse(seen, worst) ? seen : worst), places[0].seen),
    source: "globalping",
    places,
    measurementId: measurement.id,
    raw: rows
      .map(({ result }, index) => {
        const head = `# ${places[index].from}, ${places[index].network}`
        const tls = isFinished(result) ? result.tls : null
        // the key alone is two screens of hex
        const shown = tls && { ...tls, publicKey: undefined }
        return [head, shown ? JSON.stringify(shown, null, 2) : "", result.rawOutput]
          .filter(Boolean)
          .join("\n")
      })
      .join("\n\n"),
    // the service's clock, because a visitor's wrong one would expire good certificates
    at: Date.parse(measurement.updatedAt) || Date.now(),
  }
}

interface NetworkCalcAnswer {
  status: string
  certificate?: { raw: string }
}

const NETWORKCALC_FAILURES: Record<string, string> = {
  // a name with only ipv6 addresses gets this answer too
  HOST_NOT_RESOLVED: "the name does not exist or has no IPv4 address",
  INVALID_HOST: "the service does not accept this address",
}

async function askNetworkCalc({ host, port }: TlsTarget, signal: AbortSignal) {
  const query = port === 443 ? "" : `?port=${port}`
  // it explains a failed connection in the body of a 400
  const res = await requestRaw(`${NETWORKCALC_API}${encodeURIComponent(host)}${query}`, {
    signal,
    timeoutMs: 20_000,
  })
  const service = "networkcalc.com"
  if (res.status === 429) {
    throw new NetError("rate-limited", service, `${service} is rate limiting this connection`)
  }
  const body = (await res.json().catch(() => null)) as NetworkCalcAnswer | null
  if (!body?.status) {
    throw new NetError("bad-response", service, `${service} sent an answer this tool cannot read`)
  }
  const [certificate] = body.certificate ? await readPems(body.certificate.raw) : []
  return { certificate, status: body.status }
}

async function fromNetworkCalc(
  target: TlsTarget,
  fallback: string,
  signal: AbortSignal
): Promise<TlsCheck> {
  const { certificate, status } = await askNetworkCalc(target, signal)
  const served = certificate ? await servedFromDer(certificate) : null
  return {
    seen: {
      ...target,
      certificate: served,
      trust: "unchecked",
      failure: served
        ? undefined
        : (NETWORKCALC_FAILURES[status] ?? `nothing answers with TLS on port ${target.port}`),
    },
    source: "networkcalc",
    places: [],
    fallback,
    raw: served?.pem ?? status,
    at: Date.now(),
  }
}

// the file itself, which probes do not return
export async function fullCertificate(target: TlsTarget, signal: AbortSignal) {
  const { certificate } = await askNetworkCalc(target, signal)
  if (!certificate) {
    throw new NetError(
      "not-found",
      "networkcalc.com",
      "networkcalc.com could not read a certificate there"
    )
  }
  return certificate
}

async function fromWeb(target: TlsTarget, from: Vantage, signal: AbortSignal): Promise<TlsCheck> {
  if (NOT_HTTP.has(target.port)) {
    return fromNetworkCalc(target, "this port does not speak HTTP", signal)
  }
  let first: TlsCheck
  try {
    first = await fromProbes(target, from, signal)
  } catch (error) {
    if (signal.aborted || isAbort(error)) throw error
    if (error instanceof NetError && error.kind === "offline") throw error
    const why = `Globalping did not answer: ${describeNetError(error).title}`
    const second = await fromNetworkCalc(target, why, signal).catch(() => null)
    // the first failure is the one worth explaining
    if (!second?.seen.certificate) throw error
    return second
  }
  const reason = first.seen.certificate ? undefined : pastHandshake(first.raw)
  if (reason) {
    const second = await fromNetworkCalc(target, reason, signal).catch(() => null)
    if (second?.seen.certificate) return second
  }
  return first
}

// certain answers from this machine; anything else is worth a second try from the internet
function desktopClause({ code, message }: DesktopError, port: number): string | null {
  if (/ECONNREFUSED/.test(message)) return `port ${port} is closed`
  if (/Nothing answered/.test(message)) return `nothing answers on port ${port}`
  if (/EAI_/.test(message)) return "the DNS lookup failed"
  if (/only an IPv6 address/.test(message)) {
    return "it has only an IPv6 address, and this device has no IPv6"
  }
  if (code === "unresolved") return "the name does not resolve"
  if (code === "unreachable") return "there is no route to it from here"
  return null
}

const asClause = (message: string) =>
  `${message.charAt(0).toLowerCase()}${message.slice(1).replace(/\.$/, "")}`

async function fromHere(target: TlsTarget, signal: AbortSignal): Promise<TlsCheck> {
  const { host, port } = target
  const url = `https://${bracketed(host)}:${port}/`
  const [report, headers] = await Promise.all([
    runDesktop("tls", { host, port, ...(isAddress(host) ? {} : { servername: host }) }, { signal }),
    NOT_HTTP.has(port) || STARTTLS[port]
      ? undefined
      : runDesktop("http", { url, method: "HEAD", follow: 0 }, { signal }).then(
          ({ hops }) => hops[0]?.headers,
          () => undefined
        ),
  ])
  const chain = await readPems(report.chain.map(({ pem }) => pem).join("\n"))
  // without this, an issuer could stand in for a server certificate that did not parse
  if (chain.length !== report.chain.length) {
    throw new NetError("bad-response", host, `${host} sent a certificate this tool cannot read`)
  }
  const hsts = headers?.find(([name]) => name.toLowerCase() === "strict-transport-security")?.[1]
  return {
    seen: {
      ...target,
      certificate: chain[0] ? await servedFromDer(chain[0]) : null,
      trust: report.authorized ? "trusted" : "untrusted",
      error: report.error,
      protocol: report.protocol,
      cipher: report.cipher,
      ip: report.ip,
      hsts: headers ? (hsts ?? null) : undefined,
      protocols: report.protocols,
    },
    source: "desktop",
    places: [],
    chain,
    raw: JSON.stringify(report, null, 2),
    at: Date.now(),
  }
}

export async function checkTls(
  target: TlsTarget,
  from: Vantage,
  signal: AbortSignal
): Promise<TlsCheck> {
  if (from === "here") {
    try {
      return await fromHere(target, signal)
    } catch (error) {
      if (signal.aborted) throw error
      // a private name stays here, and a probe cannot follow a port that upgrades later
      const onlyHere = STARTTLS[target.port] !== undefined || hiddenReason(target.host) !== null
      const failure =
        error instanceof DesktopError
          ? (desktopClause(error, target.port) ?? (onlyHere ? asClause(error.message) : null))
          : null
      if (failure) {
        return {
          seen: { ...target, certificate: null, trust: "unchecked", failure },
          source: "desktop",
          places: [],
          raw: (error as Error).message,
          at: Date.now(),
        }
      }
      if (onlyHere) throw error
    }
  }
  // long enough to absorb a double click, short enough that a fix shows on the next check
  return cached(
    `tls:${targetLabel(target)}:${from}`,
    { ttlMs: 20_000 },
    (inner) => fromWeb(target, from, inner),
    signal
  )
}

export function placeFindings({ places }: TlsCheck): Finding[] {
  if (places.length < 2) return []
  const groups = new Map<string, string[]>()
  for (const { from, seen } of places) {
    if (!seen.certificate) continue
    const key = seen.certificate.sha256
    groups.set(key, [...(groups.get(key) ?? []), from])
  }
  const findings: Finding[] = []
  if (groups.size > 1) {
    findings.push({
      id: "places-differ",
      severity: "info",
      title: `Different places get different certificates: ${groups.size} are in use`,
      evidence: [...groups]
        .map(([hash, from]) => `${hash.slice(0, 11)}: ${from.join("; ")}`)
        .join(" | "),
      why: "Normal for a CDN. Behind a load balancer it can mean that one server missed the last renewal.",
    })
  }
  const silent = places.filter(({ seen }) => !seen.certificate)
  if (silent.length > 0 && groups.size > 0) {
    findings.push({
      id: "places-silent",
      severity: "risk",
      title: `No certificate from ${silent.map(({ from }) => from).join(" and ")}`,
      evidence: silent[0].seen.failure,
      why: "The site may block that country or that probe, or one of its addresses may be down.",
    })
  }
  return findings
}

// ---- who may issue for the name

export async function caaPolicy(host: string, signal: AbortSignal): Promise<CaaPolicy> {
  const labels = host.split(".")
  const domains = labels.map((_, index) => labels.slice(index).join("."))
  const answers = await Promise.allSettled(
    domains.map((name) => resolveDns(name, "CAA", { signal }))
  )
  signal.throwIfAborted()
  // rfc 8659: the closest level with a record decides, and a level that failed cannot be skipped
  for (const [index, answer] of answers.entries()) {
    if (answer.status === "rejected") throw answer.reason
    const { status, resolver, records } = answer.value
    if (status !== "NOERROR" && status !== "NXDOMAIN") {
      throw new NetError("bad-response", resolver, `${domains[index]} answered ${status} for CAA`)
    }
    const found = records.map(({ data }) => parseCaa(data)).filter((record) => record !== null)
    if (found.length > 0) return { domain: domains[index], records: found }
  }
  return { domain: null, records: [] }
}
