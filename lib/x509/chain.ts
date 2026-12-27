import type { Finding } from "@/lib/findings"
import { displayName, isCa, partyName, type Certificate } from "./certificate"
import type { Decoded } from "./decode"
import { toHex } from "./der"
import { publicKeyOf } from "./keys"
import { verifySignature, type SignatureVerdict } from "./verify"

export interface ChainLink {
  certificate: Certificate
  // how the next certificate up vouches for this one; absent on the last
  signedByNext?: SignatureVerdict
}

export interface Chain {
  links: ChainLink[]
  // the last one signs itself, so nothing above it can be missing
  complete: boolean
}

const id = (certificate: Certificate) => toHex(certificate.raw)

// a home-made ca and the server it signed often share one name
export async function signsItself(certificate: Certificate): Promise<boolean> {
  if (!certificate.selfIssued) return false
  const verdict = await verifySignature(certificate, certificate.key)
  if (verdict === "valid") return true
  const { subjectKeyId, authorityKeyId } = certificate.extensions
  if (subjectKeyId && authorityKeyId) return subjectKeyId === authorityKeyId
  // rfc 5280 4.2.1.1: only a self-signed ca may leave its issuer's key id out
  return verdict !== "invalid" || isCa(certificate)
}

async function findIssuer(child: Certificate, pool: readonly Certificate[]) {
  const wanted = child.extensions.authorityKeyId
  const candidates = pool
    .filter((other) => other !== child && other.subject.id === child.issuer.id)
    // a renewed ca keeps its name, so its key id decides which one it was
    .sort(
      (a, b) =>
        Number(b.extensions.subjectKeyId === wanted) - Number(a.extensions.subjectKeyId === wanted)
    )
  let fallback: { issuer: Certificate; verdict: SignatureVerdict } | null = null
  for (const issuer of candidates) {
    const verdict = await verifySignature(child, issuer.key)
    if (verdict === "valid") return { issuer, verdict }
    if (!fallback || (fallback.verdict === "invalid" && verdict === "unchecked")) {
      fallback = { issuer, verdict }
    }
  }
  return fallback
}

export async function buildChains(input: readonly Certificate[]): Promise<Chain[]> {
  const pool = [...new Map(input.map((item) => [id(item), item])).values()]
  const above = new Map<Certificate, { issuer: Certificate; verdict: SignatureVerdict }>()
  const tops = new Set<Certificate>()
  for (const certificate of pool) {
    if (await signsItself(certificate)) {
      tops.add(certificate)
      continue
    }
    const found = await findIssuer(certificate, pool)
    if (found) above.set(certificate, found)
  }
  const issuers = new Set([...above.values()].map(({ issuer }) => issuer))
  const starts = pool.filter((certificate) => !issuers.has(certificate))
  return (starts.length > 0 ? starts : pool.slice(0, 1)).map((start) => {
    const links: ChainLink[] = []
    const seen = new Set<Certificate>()
    for (let at: Certificate | undefined = start; at && !seen.has(at);) {
      seen.add(at)
      const next = above.get(at)
      links.push({ certificate: at, signedByNext: next?.verdict })
      at = next?.issuer
    }
    return { links, complete: tops.has(links.at(-1)!.certificate) }
  })
}

// tls sends the site's certificate first and each issuer after the one it signed
export function isInOrder(chain: Chain, input: readonly Certificate[]): boolean {
  const ids = input.map(id)
  const positions = chain.links.map(({ certificate }) => ids.indexOf(id(certificate)))
  return positions.every((position, index) => index === 0 || position > positions[index - 1])
}

export function chainFindings(chains: readonly Chain[], input: readonly Certificate[]): Finding[] {
  const findings: Finding[] = []
  for (const [index, chain] of chains.entries()) {
    const last = chain.links.at(-1)!.certificate
    const name = displayName(chain.links[0].certificate)
    for (const [at, link] of chain.links.entries()) {
      if (link.signedByNext !== "invalid") continue
      const next = chain.links[at + 1].certificate
      findings.push({
        id: `signature-${index}-${at}`,
        severity: "broken",
        title: `${displayName(link.certificate)} was not signed by ${displayName(next)}`,
        why: "The names line up but the signature does not verify with that key. This is the wrong version of the issuer, or a forged certificate.",
      })
    }
    if (chain.links.length > 1 && chains.length === 1 && !isInOrder(chain, input)) {
      findings.push({
        id: "order",
        severity: "risk",
        title: "The certificates are in the wrong order",
        why: "A server must send its own certificate first, then each issuer after the one it signed. Some clients give up otherwise.",
      })
    }
    if (!chain.complete && !isCa(last)) {
      const namesake = last.issuer.id === last.subject.id
      findings.push({
        id: `issuer-${index}`,
        severity: "info",
        title: `The issuer of ${name} is not here: ${namesake ? "another certificate with the same name" : partyName(last.issuer)}`,
        why: "A server has to send that intermediate certificate too, or clients that do not already know it will refuse the connection.",
        evidence: last.extensions.issuerUrls[0],
      })
    }
  }
  return findings
}

const holds = (item: Decoded): item is Exclude<Decoded, { kind: "unreadable" }> =>
  item.kind !== "unreadable"

// does the key belong to the certificate, and did the certificate come from this request
export async function matchFindings(items: readonly Decoded[]): Promise<Finding[]> {
  const holders = await Promise.all(
    items.filter(holds).map(async (item) => ({
      item,
      key: item.kind === "private-key" ? await publicKeyOf(item) : item.key,
    }))
  )
  const all = holders.filter(({ item }) => item.kind === "certificate")
  const leaves = all.filter(({ item }) => !isCa(item as Certificate))
  const certificates = leaves.length > 0 ? leaves : all
  const requests = holders.filter(({ item }) => item.kind === "request")
  const targets = certificates.length > 0 ? certificates : requests
  const label = ({ item }: (typeof holders)[number]) =>
    item.kind === "certificate"
      ? `the certificate for ${displayName(item)}`
      : item.kind === "request"
        ? `the signing request for ${displayName(item)}`
        : item.kind === "private-key"
          ? "the private key"
          : "the public key"
  const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

  return holders.flatMap((holder, index): Finding[] => {
    if (targets.length === 0 || targets.includes(holder)) return []
    if (holder.item.kind === "certificate") return []
    const what = capital(label(holder))
    if (!holder.key) {
      const encrypted = holder.item.kind === "private-key" && holder.item.encrypted
      return [
        {
          id: `match-${index}`,
          severity: "unknown",
          title: `${what} could not be compared`,
          why: encrypted
            ? "It is locked with a passphrase. Unlock a copy, then paste that."
            : "This browser cannot work out the public half of this kind of key.",
          fix: encrypted ? "openssl pkey -in private.key -out unlocked.key" : undefined,
        },
      ]
    }
    const same = (others: typeof holders) =>
      others.filter((other) => other !== holder && other.key?.id === holder.key?.id)
    const signed = same(all)
    // a renewal pairs a new key with a new request, neither of which fits the old certificate
    const matches = signed.length > 0 || holder.item.kind === "request" ? signed : same(requests)
    if (matches.length > 0) {
      return [
        {
          id: `match-${index}`,
          severity: "ok",
          title: `${what} belongs to ${matches.map(label).join(" and ")}`,
        },
      ]
    }
    return [
      {
        id: `match-${index}`,
        severity: "broken",
        title: `${what} does not belong to ${targets.length === 1 ? label(targets[0]) : "any certificate here"}`,
        evidence: `${what}: ${holder.key.label}. ${targets.map((target) => `${capital(label(target))}: ${target.key?.label}`).join(". ")}`,
        why: "The public keys differ, so a server configured with this pair will not start.",
      },
    ]
  })
}
