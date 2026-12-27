import type { Finding } from "@/lib/findings"
import { displayName, isCa, partyName, serverNames, type Certificate } from "@/lib/x509/certificate"
import {
  buildChains,
  chainFindings,
  isInOrder,
  matchFindings,
  signsItself,
  type Chain,
} from "@/lib/x509/chain"
import { daysBetween, formatMinute, plural, validityText } from "@/lib/x509/dates"
import type { Decoded } from "@/lib/x509/decode"
import {
  certificateFindings,
  certificateSentence,
  purposeOf,
  requestFindings,
} from "@/lib/x509/inspect"
import { fingerprintsOf, verifySignature, type Fingerprints } from "@/lib/x509/verify"

export interface Entry {
  item: Exclude<Decoded, { kind: "unreadable" }>
  title: string
  role: string
  prints?: Fingerprints
}

export interface Analysis {
  // when it was judged, epoch ms
  at: number
  sentence: string
  // the certificate the sentence is about
  lead: Certificate | null
  findings: Finding[]
  entries: Entry[]
  // set when the pasted certificates form one path
  chain: Chain | null
  ordered: boolean
  // when nothing at all could be read
  error: string | null
}

const isCertificate = (item: Decoded): item is Certificate => item.kind === "certificate"

function describe(item: Entry["item"]): Pick<Entry, "title" | "role"> {
  switch (item.kind) {
    case "certificate":
      return {
        title: displayName(item),
        role: isCa(item) ? (item.selfIssued ? "Root" : "Intermediate") : "Certificate",
      }
    case "request":
      return { title: displayName(item), role: "Signing request" }
    case "private-key":
      return { title: item.label, role: "Private key" }
    case "public-key":
      return { title: item.key.label, role: "Public key" }
  }
}

const article = (label: string) => (/^(?:DSA|Key)/.test(label) ? "a" : "an")

// the one people came for: the only certificate that is not a ca, or the start of the only chain
function chooseLead(chains: readonly Chain[]): Certificate | null {
  const leads = chains.map(({ links }) => links[0].certificate)
  const sites = leads.filter((certificate) => !isCa(certificate))
  return sites.length === 1 ? sites[0] : leads.length === 1 ? leads[0] : null
}

function severalSentence(certificates: readonly Certificate[], chains: number, now: number) {
  const first = certificates.reduce((a, b) => (b.validTo < a.validTo ? b : a))
  const text = validityText(first, now)
  const count = plural(certificates.length, "certificate")
  const lead =
    chains === certificates.length
      ? `These are ${count} with no link between them.`
      : `These are ${count} in ${chains} separate chains.`
  return `${lead} The first to end is ${displayName(first)}: ${text.charAt(0).toLowerCase()}${text.slice(1)}.`
}

function sentenceFor(items: Entry["item"][]): string {
  const request = items.find((item) => item.kind === "request")
  if (request) {
    const { label } = request.key
    return `This is a signing request ${purposeOf(request)}, with ${article(label)} ${label} key.`
  }
  const [first] = items
  if (first.kind === "private-key") {
    return first.encrypted
      ? "This is a private key locked with a passphrase."
      : `This is ${article(first.label)} ${first.label} private key with no passphrase.`
  }
  return first.kind === "public-key"
    ? `This is ${article(first.key.label)} ${first.key.label} public key.`
    : ""
}

export async function analyse(items: readonly Decoded[], now: number): Promise<Analysis> {
  const readable = await Promise.all(
    items
      .filter((item) => item.kind !== "unreadable")
      .map(async (item) =>
        isCertificate(item) && item.selfIssued && !(await signsItself(item))
          ? { ...item, selfIssued: false }
          : item
      )
  )
  const broken = items.filter((item) => item.kind === "unreadable")
  if (readable.length === 0) {
    const [first] = broken
    return {
      at: now,
      lead: null,
      sentence: "",
      findings: [],
      entries: [],
      chain: null,
      ordered: true,
      error: first ? (first.what ? `${first.what}: ${first.reason}` : first.reason) : null,
    }
  }

  const certificates = readable.filter(isCertificate)
  const [chains, matches] = await Promise.all([
    certificates.length > 0 ? buildChains(certificates) : [],
    matchFindings(readable),
  ])
  const leads = chains.map(({ links }) => links[0].certificate)
  const lead = chooseLead(chains)
  const chain = chains.length === 1 && chains[0].links.length > 1 ? chains[0] : null
  const ordered = !chain || isInOrder(chain, certificates)

  const findings: Finding[] = broken.map((item, index) => ({
    id: `unreadable-${index}`,
    severity: "broken",
    title: `${item.what} could not be read`,
    why: item.reason,
  }))
  for (const [index, certificate] of certificates.entries()) {
    const about = certificates.length > 1 ? ` (${displayName(certificate)})` : ""
    findings.push(
      ...certificateFindings(certificate, now).map((finding) => ({
        ...finding,
        id: `${index}-${finding.id}`,
        title: `${finding.title}${about}`,
      }))
    )
  }
  for (const [index, item] of readable.entries()) {
    if (item.kind !== "request") continue
    findings.push(
      ...requestFindings(item).map((finding) => ({ ...finding, id: `r${index}-${finding.id}` }))
    )
    const proof = await verifySignature(item, item.key)
    if (proof === "unchecked") {
      findings.push({
        id: `r${index}-proof`,
        severity: "unknown",
        title: "This browser cannot check the signature of the request",
        why: "A change made after it was signed would not show here.",
      })
    }
    if (proof === "invalid") {
      findings.push({
        id: `r${index}-proof`,
        severity: "broken",
        title: "The request does not verify with its own key",
        why: "It was changed after it was signed, so a CA will refuse it. Create it again.",
      })
    }
  }
  findings.push(...chainFindings(chains, certificates), ...matches)
  if (chain && ordered && chain.links.slice(0, -1).every((link) => link.signedByNext === "valid")) {
    findings.push({
      id: "chain-ok",
      severity: "ok",
      title: chain.complete
        ? `All ${chain.links.length} certificates link up, from ${displayName(leads[0])} to its root`
        : `The ${chain.links.length} certificates link up in the right order`,
    })
  }

  const entries = await Promise.all(
    readable.map(async (item) => ({
      item,
      ...describe(item),
      prints:
        item.kind === "certificate" && globalThis.crypto?.subtle
          ? await fingerprintsOf(item)
          : undefined,
    }))
  )
  // the certificate people came for goes first, whatever order it was pasted in
  const rank = ({ item }: Entry) =>
    item === lead ? 0 : item.kind !== "certificate" ? 3 : leads.includes(item) ? 1 : 2
  entries.sort((a, b) => rank(a) - rank(b))
  return {
    at: now,
    lead,
    sentence: lead
      ? certificateSentence(lead, now)
      : certificates.length > 0
        ? severalSentence(certificates, chains.length, now)
        : sentenceFor(readable),
    findings,
    entries,
    chain,
    ordered,
    error: null,
  }
}

export const CSV_HEADERS = [
  "Name",
  "Issuer",
  "Names",
  "Valid from",
  "Valid until",
  "Days left",
  "Key",
  "Serial",
  "SHA-256",
]

export function csvRows({ entries, at }: Analysis): string[][] {
  return entries.flatMap(({ item, title, prints }) =>
    item.kind === "certificate"
      ? [
          [
            title,
            partyName(item.issuer),
            serverNames(item).join(" "),
            formatMinute(item.validFrom),
            formatMinute(item.validTo),
            String(daysBetween(at, item.validTo)),
            item.key.label,
            item.serial,
            prints?.sha256 ?? "",
          ],
        ]
      : []
  )
}

// public fields only: the secret half of a key never reaches a file
export function toJson({ entries, findings }: Analysis) {
  return {
    items: entries.map(({ item, title, role, prints }) => {
      if (item.kind === "private-key") {
        return { role, type: item.label, format: item.format, encrypted: item.encrypted }
      }
      if (item.kind === "public-key") return { role, type: item.key.label }
      return {
        role,
        name: title,
        subject: item.subject.text,
        names: item.extensions.names,
        key: item.key.label,
        signature: item.signatureAlgorithm.name,
        ...(item.kind === "certificate"
          ? {
              issuer: item.issuer.text,
              serial: item.serial,
              validFrom: new Date(item.validFrom).toISOString(),
              validTo: new Date(item.validTo).toISOString(),
              fingerprints: prints,
            }
          : {}),
        extensions: { ...item.extensions, names: undefined },
      }
    }),
    findings,
  }
}
