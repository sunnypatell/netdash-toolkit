import type { Finding } from "@/lib/findings"
import {
  displayName,
  isCa,
  partyName,
  serverNames,
  type Certificate,
  type SigningRequest,
} from "./certificate"
import { dateState, formatDay, formatMinute, lifetimeDays, plural, validityText } from "./dates"
import type { PublicKey } from "./keys"
import { listNames } from "./names"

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

const APPLE_LIMIT = 825

export function lifetimeFinding(validity: { validFrom: number; validTo: number }): Finding | null {
  const days = lifetimeDays(validity)
  const limit = lifetimeLimit(validity.validFrom)
  if (limit === null || days <= limit) return null
  return {
    id: "lifetime",
    severity: days > APPLE_LIMIT ? "risk" : "improve",
    title: `It is valid for ${plural(days, "day")}, longer than the ${limit} a public CA may issue`,
    why:
      days > APPLE_LIMIT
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

export function certificateFindings(certificate: Certificate, now: number): Finding[] {
  const { extensions, signatureAlgorithm } = certificate
  const { purposes } = extensions
  const ca = isCa(certificate)
  const server =
    !ca && (!purposes || purposes.includes("TLS server") || purposes.includes("Any purpose"))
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
    findings.push({
      id: "names",
      severity: "broken",
      title: "It lists no subject alternative names",
      why: "Browsers ignore the common name and match only this list, so they refuse it for every site.",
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

export function requestFindings(request: SigningRequest): Finding[] {
  const findings: (Finding | null)[] = [keyFinding(request.key)]
  if (serverNames(request).length === 0) {
    findings.push({
      id: "names",
      severity: "improve",
      title: "It asks for no subject alternative names",
      why: "Many CAs copy the common name over, but a private CA may not, and browsers match only this list.",
      fix: `openssl req -new -key private.key -subj "/CN=${displayName(request)}" -addext "subjectAltName=DNS:${displayName(request)}" -out request.csr`,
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

export function certificateSentence(certificate: Certificate, now: number): string {
  const names = serverNames(certificate)
  const who = names.length > 0 ? listNames(names) : displayName(certificate)
  const issuer = certificate.selfIssued
    ? "signed by itself"
    : `issued by ${partyName(certificate.issuer)}`
  const role = isCa(certificate) ? "a CA certificate for" : "a certificate for"
  const state = dateState(certificate, now)
  const until =
    state === "current" || state === "soon" ? `, until ${formatDay(certificate.validTo)}` : ""
  return `This is ${role} ${who}, ${issuer}. ${validityText(certificate, now)}${until}.`
}
