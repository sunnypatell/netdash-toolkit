import type { Finding } from "@/lib/findings"
import {
  attribute,
  displayName,
  isCa,
  partyName,
  serverNames,
  type Certificate,
  type DistinguishedName,
  type Extensions,
  type SigningRequest,
} from "./certificate"
import { dateState, formatDay, formatMinute, lifetimeDays, plural, validityText } from "./dates"
import type { PublicKey } from "./keys"
import { coversHost, isAddress, listNames } from "./names"

export function keyFinding(key: Pick<PublicKey, "type" | "bits" | "label">): Finding | null {
  const weak =
    (key.type === "RSA" && key.bits !== null && key.bits < 2048) ||
    (key.type === "EC" && key.bits !== null && key.bits < 256)
  if (weak) {
    return {
      id: "weak-key",
      severity: "risk",
      title: `The key is too short: ${key.label}`,
      why: "Browsers and public CAs need at least RSA 2048 or EC P-256.",
      fix: "openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout new.key -out new.csr",
    }
  }
  return null
}

// ca/browser forum ballot sc-081: the ceiling drops in steps, by date of issue
const LIFETIMES: [number, number][] = [
  [Date.UTC(2029, 2, 15), 47],
  [Date.UTC(2027, 2, 15), 100],
  [Date.UTC(2026, 2, 15), 200],
  [Date.UTC(2020, 8, 1), 398],
  [Date.UTC(2018, 2, 1), 825],
]

export function lifetimeLimit(issuedAt: number): number | null {
  return LIFETIMES.find(([since]) => issuedAt >= since)?.[1] ?? null
}

// support.apple.com/103769: counted for certificates issued after 1 july 2019
const overAppleLimit = (validity: { validFrom: number; validTo: number }) =>
  lifetimeDays(validity) > 825 && validity.validFrom > Date.UTC(2019, 6, 1)

export function lifetimeFinding(validity: { validFrom: number; validTo: number }): Finding | null {
  const days = lifetimeDays(validity)
  const limit = lifetimeLimit(validity.validFrom)
  if (limit === null || days <= limit) return null
  return {
    id: "lifetime",
    severity: overAppleLimit(validity) ? "risk" : "improve",
    title: `It is valid for ${plural(days, "day")}, longer than the ${limit} a public CA may issue`,
    why: overAppleLimit(validity)
      ? "A private CA can do this, but Apple devices refuse any server certificate over 825 days."
      : "Fine from a private CA. From a public one, browsers would reject it.",
  }
}

export function dateFinding(
  validity: { validFrom: number; validTo: number },
  now: number
): Finding | null {
  const state = dateState(validity, now)
  if (state === "current") return null
  const evidence = `${formatMinute(validity.validFrom)} to ${formatMinute(validity.validTo)}`
  if (state === "soon") {
    return {
      id: "dates",
      severity: "risk",
      title: `${validityText(validity, now)}, until ${formatDay(validity.validTo)}`,
      evidence,
      why: "Automatic renewal normally runs well before this point, so check that it still works.",
    }
  }
  return {
    id: "dates",
    severity: "broken",
    title: validityText(validity, now),
    evidence,
    why:
      state === "expired"
        ? "Clients refuse it until it is renewed and the server is reloaded."
        : "Clients refuse it until then. If that date is wrong, check the clock on the machine that issued it.",
  }
}

const isForServers = ({ purposes }: Extensions) => purposes?.includes("TLS server") === true

// openssl req -x509 makes every certificate a ca, also one meant for a single server
const allowsServers = (extensions: Extensions) =>
  !extensions.purposes || isForServers(extensions) || extensions.purposes.includes("Any purpose")

const mayServe = (extensions: Extensions) => !extensions.ca?.isCa && allowsServers(extensions)

// spiffe asks for the server purpose too, and names a workload, not a host
const needsHost = (extensions: Extensions) =>
  isForServers(extensions) && !extensions.names.some(({ value }) => value.startsWith("spiffe://"))

// rfc 9110 4.3.5: a client looks for an address only among the ip address entries
function strayAddresses({ names }: Extensions): string[] {
  const of = (wanted: string) =>
    names.filter(({ kind }) => kind === wanted).map(({ value }) => value)
  return of("dns").filter((name) => isAddress(name) && !coversHost(of("ip"), name))
}

const asDnsName = (addresses: readonly string[]) =>
  `${listNames(addresses)} as ${addresses.length > 1 ? "DNS names, not as IP addresses" : "a DNS name, not as an IP address"}`

const ADDRESS_ENTRIES = "Clients look for an address only among the IP address entries"

export function certificateFindings(certificate: Certificate, now: number): Finding[] {
  const { extensions, signatureAlgorithm } = certificate
  const ca = isCa(certificate)
  const server = mayServe(extensions)
  const dates = dateFinding(certificate, now)
  const findings: (Finding | null)[] = [
    dates && ca && now > certificate.validTo
      ? { ...dates, why: "Clients refuse every chain that depends on it." }
      : dates,
    keyFinding(certificate.key),
    server ? lifetimeFinding(certificate) : null,
  ]
  // a root's signature on itself proves nothing, so its hash does not matter
  if (signatureAlgorithm.broken && !certificate.selfIssued) {
    findings.push({
      id: "signature",
      severity: "broken",
      title: `It is signed with ${signatureAlgorithm.name}`,
      why: "Collisions for this hash are practical, so every current client refuses it. Have it reissued with SHA-256.",
    })
  }
  if (extensions.poison) {
    findings.push({
      id: "precertificate",
      severity: "broken",
      title: "This is a precertificate, not the certificate",
      why: "CAs log this copy first. It carries a marker that makes every client refuse it, so do not install it.",
    })
  }
  if (server && serverNames(certificate).length === 0) {
    findings.push(
      extensions.names.length === 0
        ? {
            id: "names",
            severity: "broken",
            title: "It lists no subject alternative names",
            why: "Browsers ignore the common name and match only this list, so they refuse it for every site.",
          }
        : needsHost(extensions)
          ? {
              id: "names",
              severity: "broken",
              title: "It lists no host name or address",
              why: "It is meant for TLS servers, but browsers ignore the common name and the names it lists are of another kind, so they refuse it for every site.",
            }
          : {
              id: "names",
              severity: "info",
              title: "It lists no host name or address",
              why: "Browsers refuse it for every site. A certificate for a person or a service does not need one.",
            }
    )
  }
  const stray = strayAddresses(extensions)
  if (allowsServers(extensions) && stray.length > 0) {
    findings.push({
      id: "address-names",
      severity: stray.length === serverNames(certificate).length ? "broken" : "risk",
      title: `It lists ${asDnsName(stray)}`,
      why: `${ADDRESS_ENTRIES}, so they refuse this certificate when they connect to ${listNames(stray)}. Have it reissued with ${listNames(stray.map((address) => `IP:${address}`))}.`,
    })
  }
  if (certificate.selfIssued && !ca) {
    findings.push({
      id: "self-signed",
      severity: "risk",
      title: "It is self-signed",
      why: "Only devices that were told to trust this exact certificate will accept it.",
    })
  }
  if (certificate.selfIssued && ca && allowsServers(extensions) && serverNames(certificate)[0]) {
    findings.push({
      id: "self-signed",
      severity: "info",
      title: "It is self-signed and also names a host",
      why: `If a server uses it, only devices that were told to trust it will accept it.${
        overAppleLimit(certificate)
          ? ` Apple devices refuse any server certificate over 825 days, and this one is valid for ${plural(lifetimeDays(certificate), "day")}.`
          : ""
      }`,
    })
  }
  if (extensions.mustStaple) {
    findings.push({
      id: "must-staple",
      severity: "info",
      title: "It requires OCSP stapling",
      why: "Firefox refuses the connection when the server does not staple a revocation answer.",
    })
  }
  for (const entry of extensions.list) {
    if (entry.critical && !entry.readable) {
      findings.push({
        id: `critical-${entry.oid}`,
        severity: "unknown",
        title: `It has a critical extension this tool does not read: ${entry.name}`,
        why: "A client that does not know it must refuse the certificate.",
      })
    }
  }
  return findings.filter((finding): finding is Finding => finding !== null)
}

const HOST_NAME =
  /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i
// anything else means something to a shell or to -subj itself
const PLAIN = /^[\w .,:@*()&'-]+$/

// none when the name is not a host, or cannot be put in a command safely
function requestCommand(
  { attributes }: DistinguishedName,
  hosts: readonly string[]
): string | undefined {
  if (!hosts.every((host) => isAddress(host) || HOST_NAME.test(host))) return undefined
  if (!attributes.every(({ value }) => PLAIN.test(value))) return undefined
  const subject = attributes.map(({ label, value }) => `/${label}=${value}`).join("")
  const names = hosts.map((host) => `${isAddress(host) ? "IP" : "DNS"}:${host}`).join(",")
  return `openssl req -new -key private.key -subj "${subject}" -addext "subjectAltName=${names}" -out request.csr`
}

export function requestFindings(request: SigningRequest): Finding[] {
  const findings: (Finding | null)[] = [keyFinding(request.key)]
  const { extensions } = request
  const none = extensions.names.length === 0
  if (
    mayServe(extensions) &&
    serverNames(request).length === 0 &&
    (none || needsHost(extensions))
  ) {
    findings.push({
      id: "names",
      severity: "improve",
      title: `It asks for no ${none ? "subject alternative names" : "host name or address"}`,
      why: none
        ? "Many CAs copy the common name over, but a private CA may not, and browsers match only this list."
        : "It asks for a TLS server certificate, but the names it lists are of another kind, and browsers match only host names and addresses.",
      fix: requestCommand(request.subject, [attribute(request.subject, "CN") ?? ""]),
    })
  }
  const stray = strayAddresses(extensions)
  if (allowsServers(extensions) && stray.length > 0) {
    findings.push({
      id: "address-names",
      severity: "risk",
      title: `It asks for ${asDnsName(stray)}`,
      why: `${ADDRESS_ENTRIES}, so a certificate made from this request is refused when they connect to ${listNames(stray)}.`,
      // the command would leave out a ca flag and any other kind of name
      fix:
        !extensions.ca?.isCa &&
        extensions.names.every(({ kind }) => kind === "dns" || kind === "ip")
          ? requestCommand(request.subject, serverNames(request))
          : undefined,
    })
  }
  if (request.challengePassword) {
    findings.push({
      id: "challenge",
      severity: "improve",
      title: "It contains a challenge password in plain text",
      why: "Anyone who sees the request can read it. Public CAs ignore it, so leave it out.",
    })
  }
  if (request.signatureAlgorithm.broken) {
    findings.push({
      id: "signature",
      severity: "improve",
      title: `It is signed with ${request.signatureAlgorithm.name}`,
      why: "Some CAs refuse it. Create the request again with -sha256.",
    })
  }
  return findings.filter((finding): finding is Finding => finding !== null)
}

/** "for a.com and b.com", from the names a client accepts */
export function purposeOf(item: Certificate | SigningRequest): string {
  const stray = strayAddresses(item.extensions)
  const names = serverNames(item).filter((name) => !stray.includes(name))
  if (names.length === 0 && stray.length > 0) return `that lists ${asDnsName(stray)}`
  return `for ${names.length > 0 ? listNames(names) : displayName(item)}`
}

export function certificateSentence(certificate: Certificate, now: number): string {
  const issuer = certificate.selfIssued
    ? "signed by itself"
    : `issued by ${partyName(certificate.issuer)}`
  const role = isCa(certificate) ? "a CA certificate" : "a certificate"
  const state = dateState(certificate, now)
  const until =
    state === "current" || state === "soon" ? `, until ${formatDay(certificate.validTo)}` : ""
  return `This is ${role} ${purposeOf(certificate)}, ${issuer}. ${validityText(certificate, now)}${until}.`
}
