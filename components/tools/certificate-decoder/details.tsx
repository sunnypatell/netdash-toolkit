"use client"

import { Section } from "@/components/net/section"
import { CopyButton } from "@/components/ui/copy-button"
import { ResultCard } from "@/components/ui/result-card"
import {
  serverNames,
  type Certificate,
  type Extensions,
  type SigningRequest,
} from "@/lib/x509/certificate"
import { formatMinute, plural } from "@/lib/x509/dates"
import type { PrivateKey, PublicKey } from "@/lib/x509/keys"
import type { Fingerprints } from "@/lib/x509/verify"
import { NameList } from "./name-list"

type Row = { label: string; value: string; description?: string }

const row = (label: string, value: string | undefined, description?: string): Row[] =>
  value ? [{ label, value, description }] : []

const list = (label: string, values: readonly string[] | undefined) =>
  row(label, values && values.length > 0 ? values.join(", ") : undefined)

function extensionRows(extensions: Extensions): Row[] {
  const { ca, policies, timestamps, permitted, excluded } = extensions
  const others = extensions.names.filter(({ kind }) => kind !== "dns" && kind !== "ip")
  const unread = extensions.list.filter(({ readable }) => !readable)
  return [
    ...row(
      "Certificate authority",
      ca && (ca.isCa ? "Yes" : "No"),
      ca?.pathLength === undefined
        ? undefined
        : `Allows ${plural(ca.pathLength, "more CA", "more CAs")} below it`
    ),
    ...list("Key usage", extensions.keyUsage),
    ...list("Purposes", extensions.purposes),
    ...list(
      "Other names",
      others.map(({ value }) => value)
    ),
    ...list(
      "Policies",
      policies?.map(({ oid, name }) => (name ? `${name} (${oid})` : oid))
    ),
    ...list(
      "Only for",
      permitted.map(({ value }) => value)
    ),
    ...list(
      "Never for",
      excluded.map(({ value }) => value)
    ),
    ...list("OCSP", extensions.ocsp),
    ...list("Issuer certificate", extensions.issuerUrls),
    ...list("Revocation list", extensions.crl),
    ...row("OCSP stapling", extensions.mustStaple ? "Required" : undefined),
    ...row(
      "Public log timestamps",
      timestamps?.length ? timestamps.map(({ at }) => formatMinute(at)).join(", ") : undefined,
      timestamps?.length ? "Promises from public logs to publish this certificate" : undefined
    ),
    ...row("Subject key ID", extensions.subjectKeyId),
    ...row("Authority key ID", extensions.authorityKeyId),
    ...list(
      "Not decoded",
      unread.map(({ name, oid }) => (name === oid ? oid : `${name} (${oid})`))
    ),
  ]
}

const keyText = (key: PublicKey) =>
  key.exponent && key.exponent !== "65537" ? `${key.label}, exponent ${key.exponent}` : key.label

function Names({ names }: { names: string[] }) {
  if (names.length === 0) return null
  return (
    <Section
      title={`Names (${names.length})`}
      aside={<CopyButton value={names.join("\n")} label="names" />}
    >
      <NameList names={names} />
    </Section>
  )
}

export function CertificateDetails({
  certificate,
  prints,
}: {
  certificate: Certificate
  prints?: Fingerprints
}) {
  const extensions = extensionRows(certificate.extensions)
  return (
    <div className="space-y-8">
      <Names names={serverNames(certificate)} />
      <ResultCard
        title="Certificate"
        data={[
          ...row("Subject", certificate.subject.text || "Empty"),
          ...row("Issuer", certificate.issuer.text),
          ...row("Valid from", formatMinute(certificate.validFrom)),
          ...row("Valid until", formatMinute(certificate.validTo)),
          ...row("Key", keyText(certificate.key)),
          ...row("Signature", certificate.signatureAlgorithm.name),
          ...row("Serial number", certificate.serial),
          ...row("SHA-256 fingerprint", prints?.sha256),
          ...row("SHA-1 fingerprint", prints?.sha1),
          ...row("Public key pin", prints?.pin, "SHA-256 of the public key, base64"),
          ...row(
            "TLSA record",
            prints && `3 1 1 ${prints.tlsa}`,
            "For DANE, on _443._tcp of the host"
          ),
          ...(certificate.version === 3 ? [] : row("Version", String(certificate.version))),
        ]}
      />
      {extensions.length > 0 && <ResultCard title="Extensions" data={extensions} />}
    </div>
  )
}

export function RequestDetails({ request }: { request: SigningRequest }) {
  const extensions = extensionRows(request.extensions)
  return (
    <div className="space-y-8">
      <Names names={serverNames(request)} />
      <ResultCard
        title="Signing request"
        data={[
          ...row("Subject", request.subject.text || "Empty"),
          ...row("Key", keyText(request.key)),
          ...row("Signature", request.signatureAlgorithm.name),
        ]}
      />
      {extensions.length > 0 && <ResultCard title="Requested extensions" data={extensions} />}
    </div>
  )
}

export function KeyDetails({
  item,
}: {
  item: PrivateKey | { kind: "public-key"; key: PublicKey }
}) {
  if (item.kind === "public-key") {
    return <ResultCard title="Public key" data={row("Type", keyText(item.key))} />
  }
  return (
    <ResultCard
      title="Private key"
      data={[
        ...(item.encrypted ? [] : row("Type", item.label)),
        ...row("Format", item.format),
        ...row("Locked with a passphrase", item.encrypted ? "Yes" : "No"),
      ]}
    />
  )
}
