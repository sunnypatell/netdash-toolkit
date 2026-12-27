import type { Finding } from "@/lib/findings"
import { longForChrome, parseHsts, type Hsts } from "@/lib/http-header-parse"
import { dateState, daysBetween, formatDay, plural, validityText } from "./dates"
import { dateFinding, keyFinding } from "./inspect"
import type { PublicKey } from "./keys"
import { coversHost, isAddress, listNames } from "./names"

// what a server presented, whoever connected to it
export interface ServedCertificate {
  names: string[]
  commonName: string
  // "Let's Encrypt (R12)"
  issuer: string
  issuerOrganization: string
  validFrom: number
  validTo: number
  key: Pick<PublicKey, "type" | "bits" | "label">
  serial: string
  // upper case, colon separated
  sha256: string
  signature?: string
  pem?: string
}

export type Trust = "trusted" | "untrusted" | "unchecked"

export interface TlsObservation {
  host: string
  port: number
  certificate: ServedCertificate | null
  trust: Trust
  // openssl's code for the first thing that went wrong
  error?: string
  // why there is no certificate, as a clause: "nothing answers on port 8443"
  failure?: string
  protocol?: string
  cipher?: string
  ip?: string
  // null when the server answered without the header, undefined when nobody looked
  hsts?: string | null
  protocols?: { name: string; supported: boolean }[]
}

export interface Verdict {
  tone: "ok" | "warning" | "bad" | "unknown"
  sentence: string
}

const SELF_SIGNED = "DEPTH_ZERO_SELF_SIGNED_CERT"
const UNKNOWN_ROOT = "SELF_SIGNED_CERT_IN_CHAIN"
// only the server's own certificate arrived
const LEAF_ONLY = "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
// more than that arrived, and none of it leads to a known root
const NO_PATH = ["UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "UNABLE_TO_GET_ISSUER_CERT"]

// the dates and names already say these, unless the fault is in a certificate further up
function saidElsewhere({ certificate, host, error }: TlsObservation, now: number): boolean {
  if (!certificate) return false
  if (error === "CERT_HAS_EXPIRED") return now > certificate.validTo
  if (error === "CERT_NOT_YET_VALID") return now < certificate.validFrom
  if (error === "ERR_TLS_CERT_ALTNAME_INVALID") return !coversHost(certificate.names, host)
  return false
}

function trustProblem(seen: TlsObservation, now: number): string | null {
  const { error, trust, host } = seen
  if (trust !== "untrusted" || saidElsewhere(seen, now)) return null
  if (!error) return "Verification failed, and the check gave no reason"
  if (error === "CERT_HAS_EXPIRED") {
    return "A CA certificate in its chain has expired, so clients refuse it"
  }
  if (error === "CERT_NOT_YET_VALID") return "A CA certificate in its chain is not valid yet"
  if (error === "ERR_TLS_CERT_ALTNAME_INVALID") {
    return `It lists ${host}, but the client that checked it did not accept the match`
  }
  if (error === SELF_SIGNED) return "It is self-signed, so browsers refuse it"
  if (error === UNKNOWN_ROOT) return "Its chain ends in a root that browsers do not know"
  if (error === LEAF_ONLY) {
    return "The server does not send the intermediate certificate, so many clients refuse it"
  }
  if (NO_PATH.includes(error)) return "Its chain does not lead to a root that browsers know"
  if (error === "CERT_REVOKED") return "Its CA has revoked it"
  return `Verification failed: ${error.toLowerCase().replaceAll("_", " ")}`
}

export function tlsVerdict(seen: TlsObservation, now: number, revoked = false): Verdict {
  const { certificate, host } = seen
  if (!certificate) {
    return {
      tone: "bad",
      sentence: `No certificate from ${host}: ${seen.failure ?? "the server did not present one"}.`,
    }
  }
  const state = dateState(certificate, now)
  const covered = coversHost(certificate.names, host)
  const chain = trustProblem(seen, now)
  const dates = validityText(certificate, now)
  const live = state === "current" || state === "soon"

  if (live && covered && !chain && !revoked) {
    if (seen.trust === "unchecked") {
      const soon = state === "soon"
      return {
        tone: soon ? "warning" : "unknown",
        sentence: `${dates} and covers ${host}.${soon ? " Renew it now." : ""} Whether browsers trust its issuer was not checked.`,
      }
    }
    return state === "soon"
      ? { tone: "warning", sentence: `${dates}, trusted, covers ${host}. Renew it now.` }
      : { tone: "ok", sentence: `${dates}, trusted, covers ${host}.` }
  }
  const problems = [
    revoked ? "Its CA has revoked it" : null,
    covered ? null : `The certificate is for ${listNames(certificate.names)}, not ${host}`,
    chain,
  ].filter(Boolean)
  // the reason it fails comes first; dates lead only when they are the reason
  const parts = live ? [...problems, dates] : [dates, ...problems]
  return { tone: "bad", sentence: `${parts.join(". ")}.` }
}

const isLetsEncrypt = (certificate: ServedCertificate) => /let's encrypt/i.test(certificate.issuer)

function cipherFinding({ cipher, protocol }: TlsObservation): Finding | null {
  if (!cipher || protocol === "TLSv1.3") return null
  if (!/^(?:TLS_)?(?:ECDHE|DHE)/.test(cipher)) {
    return {
      id: "cipher",
      severity: "improve",
      title: "The cipher has no forward secrecy",
      evidence: cipher,
      why: "Someone who records traffic now can read it later if the private key ever leaks. Prefer ECDHE suites. In nginx:",
      fix: "ssl_ciphers ECDHE+AESGCM:ECDHE+CHACHA20;",
    }
  }
  if (!/GCM|CHACHA20|CCM/.test(cipher)) {
    return {
      id: "cipher",
      severity: "improve",
      title: "The cipher uses CBC mode",
      evidence: cipher,
      why: "It has a history of padding attacks. Prefer AES-GCM or ChaCha20. In nginx:",
      fix: "ssl_ciphers ECDHE+AESGCM:ECDHE+CHACHA20;",
    }
  }
  return null
}

function protocolFindings({ protocol, protocols }: TlsObservation): Finding[] {
  const old = (name: string) => name === "TLSv1" || name === "TLSv1.0" || name === "TLSv1.1"
  const accepted = protocols?.filter(({ supported }) => supported).map(({ name }) => name) ?? []
  const outdated = accepted.filter(old)
  if ((protocol && old(protocol)) || outdated.length > 0) {
    return [
      {
        id: "protocol",
        severity: "risk",
        title:
          protocol && old(protocol)
            ? `The connection used ${protocol}, which browsers have dropped`
            : `The server still accepts ${outdated.join(" and ")}`,
        why: "These versions were retired in 2021 (RFC 8996). Allow only TLS 1.2 and 1.3. In nginx:",
        fix: "ssl_protocols TLSv1.2 TLSv1.3;",
      },
    ]
  }
  if (protocols && accepted.length > 0 && !accepted.includes("TLSv1.3")) {
    return [
      {
        id: "protocol",
        severity: "improve",
        title: "The server does not offer TLS 1.3",
        why: "It connects a round trip faster and drops every weak option of TLS 1.2. In nginx:",
        fix: "ssl_protocols TLSv1.2 TLSv1.3;",
      },
    ]
  }
  return []
}

const readHsts = (header: string): Hsts | null => {
  const hsts = parseHsts(header)
  return typeof hsts === "string" ? null : hsts
}

const duration = (seconds: number) =>
  seconds < 3600
    ? plural(seconds, "second")
    : seconds < 86400
      ? plural(Math.floor(seconds / 3600), "hour")
      : plural(Math.floor(seconds / 86400), "day")

export function hstsText(header: string | null | undefined, trust?: Trust): string {
  if (header === undefined) return "Not checked"
  if (header === null) return "Not set"
  const hsts = readHsts(header)
  if (!hsts) return "Set, but not valid, so browsers ignore it"
  if (hsts.maxAge === 0) return "Turned off (max-age=0)"
  // rfc 6797 8.1: nothing is noted from a connection with a certificate error
  if (trust === "untrusted") return "Sent, but browsers ignore it until they trust the certificate"
  const extras = [hsts.subdomains && "subdomains", hsts.preload && "preload"].filter(Boolean)
  const span = duration(hsts.maxAge)
  const capped = longForChrome(hsts) ? `${span} (365 in Chrome)` : span
  return [capped, ...extras].join(", ")
}

function hstsFinding({ hsts, host, port }: TlsObservation): Finding | null {
  if (hsts === undefined || port !== 443 || isAddress(host)) return null
  const parsed = hsts === null ? null : readHsts(hsts)
  if (parsed && parsed.maxAge >= 86400 * 180) return null
  return {
    id: "hsts",
    severity: "improve",
    title:
      parsed && parsed.maxAge > 0 ? `HSTS lasts only ${duration(parsed.maxAge)}` : "HSTS is not on",
    evidence: hsts ?? undefined,
    why: "Without it, a first visit over plain http can be intercepted before the redirect. Start with a short max-age if any subdomain still needs http.",
    fix: "Strict-Transport-Security: max-age=31536000",
  }
}

export function servedFindings(seen: TlsObservation, now: number): Finding[] {
  const { certificate, host, error } = seen
  if (!certificate) return []
  const findings: (Finding | null)[] = []
  const covered = coversHost(certificate.names, host)

  const dates = dateFinding(certificate, now)
  if (dates && now < certificate.validFrom) findings.push(dates)
  else if (dates) {
    findings.push({
      ...dates,
      fix: isLetsEncrypt(certificate) ? "certbot renew && systemctl reload nginx" : undefined,
      why: isLetsEncrypt(certificate)
        ? `${dates.why} If the renewed file is already on disk, the server only needs a reload. With certbot and nginx:`
        : `${dates.why} It came from ${certificate.issuer}.`,
    })
  }
  if (!covered) {
    const reissue = isLetsEncrypt(certificate) && !isAddress(host)
    const parent = host.split(".").slice(1).join(".")
    const wildcards = certificate.names.filter((name) => name.startsWith("*."))
    const deep = wildcards.some((name) => host.endsWith(name.slice(1).toLowerCase()))
    const apex = wildcards.some((name) => name.slice(2).toLowerCase() === host)
    findings.push({
      id: "host",
      severity: "broken",
      title: `It does not cover ${host}`,
      evidence: listNames(certificate.names, 6),
      why:
        (deep
          ? `A wildcard covers one label only, so ${host} needs its own name or *.${parent}.`
          : apex
            ? `*.${host} covers what is below ${host}, not ${host} itself. Reissue the certificate with both names.`
            : isAddress(host)
              ? "A connection to a bare address cannot say which site it wants, so the server sends its default certificate. Check the host name instead."
              : "Either the server is answering with its default site, or the certificate was issued without this name. Add the name and reissue it, or fix which site answers.") +
        (reissue ? " With certbot and nginx:" : ""),
      fix: reissue ? `certbot --nginx -d ${host}` : undefined,
    })
  }
  if (error === SELF_SIGNED) {
    findings.push({
      id: "chain",
      severity: "broken",
      title: "It is self-signed",
      evidence: error,
      why: `Nothing outside this server vouches for it. Install it on every client that needs it, or use a free certificate from an ACME CA${isAddress(host) ? "." : ", with certbot and nginx:"}`,
      fix: isAddress(host) ? undefined : `certbot --nginx -d ${host}`,
    })
  } else if (error === UNKNOWN_ROOT) {
    findings.push({
      id: "chain",
      severity: "broken",
      title: "The chain ends in a root that is not in public trust stores",
      evidence: error,
      why: `That is expected for a private CA: install its root on the clients. For a public site, get the certificate from a public CA instead of ${certificate.issuer}.`,
    })
  } else if (error && NO_PATH.includes(error)) {
    findings.push({
      id: "chain",
      severity: "broken",
      title: "The chain does not lead to a public root",
      evidence: error,
      why: `The server sends at least one CA certificate, but nothing links it to a root that clients know. For a private CA that is expected: install its root on the clients. For a public site a certificate is missing in the middle: serve the full chain that ${certificate.issuer} gave you.`,
    })
  } else if (error === LEAF_ONLY) {
    findings.push({
      id: "chain",
      severity: "broken",
      title: "The server does not send the intermediate certificate",
      evidence: error,
      why: `Some browsers fetch or remember it, but curl, Java and many phones fail. Serve the full chain: this certificate, then ${certificate.issuer}. If that is your own private CA, install its root on the clients instead.`,
      fix: isLetsEncrypt(certificate)
        ? `ssl_certificate /etc/letsencrypt/live/${host}/fullchain.pem;`
        : "cat server.crt intermediate.crt > fullchain.pem",
    })
  } else {
    const problem = trustProblem(seen, now)
    if (problem) {
      const above = error === "CERT_HAS_EXPIRED" || error === "CERT_NOT_YET_VALID"
      findings.push({
        id: "chain",
        severity: "broken",
        title: problem,
        evidence: error,
        why: above
          ? `Its own dates are fine. The server most likely still sends an old intermediate: replace the chain file with the current one from ${certificate.issuer}, then reload.`
          : undefined,
      })
    }
  }
  findings.push(
    keyFinding(certificate.key),
    cipherFinding(seen),
    ...protocolFindings(seen),
    hstsFinding(seen)
  )
  return findings.filter((finding): finding is Finding => finding !== null)
}

// ---- issued certificates, from the public logs

export interface IssuedCertificate {
  id: string
  // null for merkle tree certificates
  sha256: string | null
  names: string[]
  issuer: string
  // values a caa record may use for this ca
  caaDomains: string[]
  validFrom: number
  validTo: number
  revoked: boolean
}

export interface IssuedList {
  certificates: IssuedCertificate[]
  // false when the log had more pages than were read; the newest ones come last
  complete: boolean
}

const sameHash = (issued: IssuedCertificate, served: ServedCertificate) =>
  issued.sha256?.toUpperCase() === served.sha256.replaceAll(":", "").toUpperCase()

const nameKey = (names: readonly string[]) =>
  [...new Set(names.map((name) => name.toLowerCase()))].sort().join(" ")

// a log may hold only the precertificate, whose hash differs, so the same second and names count too
export function findServed({ certificates }: IssuedList, served: ServedCertificate | null) {
  if (!served) return undefined
  const exact = certificates.find((issued) => sameHash(issued, served))
  if (exact) return exact
  const names = nameKey(served.names)
  const twins = certificates.filter(
    (issued) =>
      issued.validFrom === served.validFrom &&
      issued.validTo === served.validTo &&
      nameKey(issued.names) === names
  )
  return twins.length === 1 ? twins[0] : undefined
}

export function issuedFindings(
  { certificates }: IssuedList,
  served: ServedCertificate | null,
  host: string,
  now: number
): Finding[] {
  const findings: Finding[] = []
  if (!served) return findings
  const logged = findServed({ certificates, complete: true }, served)
  if (logged?.revoked) {
    findings.push({
      id: "revoked",
      severity: "broken",
      title: "Its CA has revoked this certificate",
      why: "Clients that check revocation refuse it. Replace it, and assume the private key is known to someone else.",
      source: "Cert Spotter",
    })
  }
  const covering = certificates.filter((issued) => coversHost(issued.names, host))
  const newer = covering
    .filter(
      (issued) =>
        !issued.revoked &&
        issued.validTo > served.validTo &&
        issued.validFrom > served.validFrom &&
        issued.issuer === (logged?.issuer ?? issued.issuer)
    )
    .sort((a, b) => b.validTo - a.validTo)[0]
  // renewals overlap for weeks, so this matters only once the served one is running out
  if (newer && dateState(served, now) !== "current") {
    findings.push({
      id: "not-deployed",
      severity: "risk",
      title: `A newer certificate exists, but the server still sends the old one`,
      evidence: `issued ${formatDay(newer.validFrom)}, valid until ${formatDay(newer.validTo)}, ${newer.issuer}`,
      why: "The renewal worked and the last step did not. Check every machine behind a load balancer, and reload the server. For nginx:",
      fix: "systemctl reload nginx",
      source: "Cert Spotter",
    })
  }
  const others = covering.filter(
    (issued) => logged && issued.issuer !== logged.issuer && issued.validTo > now
  )
  if (others.length > 0) {
    const issuers = [...new Set(others.map(({ issuer }) => issuer))]
    findings.push({
      id: "other-issuer",
      severity: "info",
      title: `${listNames(issuers, 3)} ${issuers.length === 1 ? "has" : "have"} also issued ${plural(others.length, "current certificate")} for this name`,
      why: "A CDN, a hosting platform or a second server often explains it. If nobody here asked for them, find out who did.",
      source: "Cert Spotter",
    })
  }
  return findings
}

// ---- caa

export interface CaaRecord {
  flags: number
  tag: string
  value: string
}

export interface CaaPolicy {
  // where the records were found; null when no level has any
  domain: string | null
  records: CaaRecord[]
}

const CAA_TEXT = /^(\d+)\s+([a-z0-9]+)\s+"?(.*?)"?$/i

// resolvers answer in presentation form, or as "\# length hex" when they do not know the type
export function parseCaa(data: string): CaaRecord | null {
  const generic = /^\\#\s+\d+\s+([0-9a-f\s]+)$/i.exec(data)
  if (generic) {
    const bytes = (generic[1].replace(/\s/g, "").match(/../g) ?? []).map((pair) =>
      parseInt(pair, 16)
    )
    const text = String.fromCharCode(...bytes.slice(2))
    const length = bytes[1] ?? 0
    return {
      flags: bytes[0] ?? 0,
      tag: text.slice(0, length).toLowerCase(),
      value: text.slice(length),
    }
  }
  const match = CAA_TEXT.exec(data.trim())
  return match ? { flags: Number(match[1]), tag: match[2].toLowerCase(), value: match[3] } : null
}

const isWildcard = (name: string) => name.startsWith("*.")

const hasRule = ({ records }: CaaPolicy, tag: string) =>
  records.some((record) => record.tag === tag)

// cas allowed to issue for this name. issuewild replaces issue for wildcards only (rfc 8659 4.3)
export function allowedIssuers(policy: CaaPolicy, wildcard = false): string[] | null {
  const tag = wildcard && hasRule(policy, "issuewild") ? "issuewild" : "issue"
  const chosen = policy.records.filter((record) => record.tag === tag)
  if (chosen.length === 0) return null
  return [
    ...new Set(chosen.map(({ value }) => value.split(";")[0].trim().toLowerCase()).filter(Boolean)),
  ]
}

export function caaFindings(
  policy: CaaPolicy,
  issued: IssuedCertificate | undefined,
  host: string
): Finding[] {
  const findings: Finding[] = []
  const ca = issued?.caaDomains[0]
  if (allowedIssuers(policy) === null) {
    findings.push({
      id: "caa",
      severity: "improve",
      title: "Any CA may issue certificates for this name",
      why: "A CAA record limits that to the CAs you use, so a mistake or an attack at another one cannot produce a valid certificate. Add one record for each CA you use.",
      // naming a ca that is not theirs would block their next renewal
      fix: ca && `${host}. IN CAA 0 issue "${ca}"`,
    })
  }
  if (!issued || !ca) return findings
  // one certificate can hold names of both kinds, and a renewal has to pass both rules
  for (const wildcard of [false, true]) {
    const own = wildcard && hasRule(policy, "issuewild")
    const allowed = allowedIssuers(policy, wildcard)
    if (
      !issued.names.some((name) => isWildcard(name) === wildcard) ||
      allowed === null ||
      issued.caaDomains.some((domain) => allowed.includes(domain)) ||
      (!own && findings.some(({ id }) => id === "caa"))
    ) {
      continue
    }
    findings.push({
      id: own ? "caa-wildcard" : "caa",
      severity: "risk",
      title: `The CAA record ${own ? "for wildcards " : ""}does not allow ${issued.issuer}, which issued this certificate`,
      evidence: `${policy.domain}: ${allowed.join(", ") || "no CA allowed"}`,
      why: "The certificate stays valid, but the next renewal from the same CA will be refused.",
      fix: `${policy.domain}. IN CAA 0 ${own ? "issuewild" : "issue"} "${ca}"`,
    })
  }
  return findings
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((entry) => b.includes(entry))

export function caaText(policy: CaaPolicy): string {
  const allowed = allowedIssuers(policy)
  const plain =
    allowed === null
      ? "No limit: any CA may issue"
      : allowed.length > 0
        ? `Only ${listNames(allowed, 4)}`
        : "No CA may issue"
  const wild = allowedIssuers(policy, true) ?? []
  if (!hasRule(policy, "issuewild") || (allowed && sameList(wild, allowed))) return plain
  return `${plain}. Wildcards: ${wild.length > 0 ? `only ${listNames(wild, 4)}` : "no CA may issue"}`
}

export const daysLeft = (certificate: Pick<ServedCertificate, "validTo">, now: number) =>
  daysBetween(now, certificate.validTo)
