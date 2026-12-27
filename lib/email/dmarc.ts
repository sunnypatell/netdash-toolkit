import type { Ask } from "./dns"
import {
  hasSpecial,
  readReportAddresses,
  readTags,
  spoiledTags,
  tagValue,
  trim,
  withoutSpecial,
  type ReportAddress,
  type Tag,
} from "./tags"

export type Policy = "none" | "quarantine" | "reject"
export type PolicyTag = "p" | "sp" | "np"

const POLICIES: readonly string[] = ["none", "quarantine", "reject"]
// tags rfc 9989 dropped; receivers that follow it skip them
export const LEGACY_TAGS = ["pct", "rf", "ri"] as const

// what the tags with a short list of values may hold
const CHOICES: Record<string, readonly string[] | undefined> = {
  t: ["y", "n"],
  psd: ["y", "n", "u"],
  adkim: ["r", "s"],
  aspf: ["r", "s"],
}
export const isBadChoice = ({ name, value }: Tag) =>
  CHOICES[name]?.includes(value.toLowerCase()) === false

export const isDmarc = (text: string) =>
  /^[vV][ \t\r\n]*=[ \t\r\n]*DMARC1[ \t\r\n]*(?:;|$)/.test(text)
export const looksLikeDmarc = (text: string) => !isDmarc(text) && /dmarc1/i.test(text)

export interface DmarcRecord {
  raw: string
  tags: Tag[]
  p: Policy | null
  sp: Policy | null
  np: Policy | null
  // testing: receivers are asked to act one step softer
  testing: boolean
  psd: "y" | "n" | "u"
  adkim: "r" | "s"
  aspf: "r" | "s"
  rua: ReportAddress[]
  ruf: ReportAddress[]
  // the old sampling rate, still honoured by receivers that follow rfc 7489
  pct: number | null
  legacy: string[]
  problems: string[]
  // false when a receiver has to act as if there were no record
  usable: boolean
}

const dmarcTags = (text: string): Tag[] =>
  readTags(text).map(({ name, value }) => ({ name: name.toLowerCase(), value }))

// an address behind a semicolon, where only a comma keeps it in the list
const isCutOff = (part: string) => /^[^=]*(?:@|https:)/i.test(part)

// the tags as they were meant, with every comma and semicolon in its place
export function meantTags(raw: string): Tag[] {
  const parts: string[] = []
  for (const part of withoutSpecial(raw).replace(/\s+/g, " ").split(";")) {
    const last = parts.at(-1) ?? ""
    if (isCutOff(part) && /^\s*ru[af]\s*=/i.test(last)) parts[parts.length - 1] = `${last},${part}`
    else parts.push(part)
  }
  return dmarcTags(parts.join(";").replace(/[\s,]+(?=[a-z]+\s*=)/gi, ";"))
}

// the working addresses of a list, with its commas and each mailto: put right
export function meantAddresses(lists: readonly string[]): string {
  const uris = lists
    .join(",")
    .split(",")
    .flatMap((entry) => {
      const words = trim(entry)
        .replace(/(mailto:)\s+/gi, "$1")
        .split(/\s+/)
      const meant = words.map((word) =>
        /^https:/i.test(word) || !word.includes("@")
          ? word
          : `mailto:${word.replace(/^(?:mailto:|[/<])+|[/>"]+$/gi, "")}`
      )
      // a word that is no address can be the first half of the next one
      return meant.every((word) => readReportAddresses(word).addresses.length > 0) ? meant : []
    })
  return [...new Set(uris)].join(",")
}

function missingSemicolon(value: string): string | null {
  const next = /[\s,]([a-z]+)\s*=/i.exec(value)?.[1]
  return next ? `needs a semicolon before ${next}=` : null
}

function addressFault(text: string): string {
  if (/(?:@|https:)\S*\s+\S*(?:@|https:)/i.test(text)) return "needs a comma between the addresses"
  if (!text.includes("@")) return "is not a mailbox or an https address"
  if (/\s/.test(text) || hasSpecial(text)) return "holds a space, and an address has none"
  return /^mailto:/i.test(text)
    ? "is not a plain mail address after mailto:"
    : "needs mailto: in front of the address"
}

export function readDmarc(raw: string): DmarcRecord {
  const tags = dmarcTags(raw)
  const problems: string[] = []
  const policy = (name: PolicyTag): Policy | null => {
    const value = tagValue(tags, name)?.toLowerCase()
    if (value === undefined) return null
    if (POLICIES.includes(value)) return value as Policy
    if (!hasSpecial(value)) {
      const fault = missingSemicolon(value) ?? "is not a policy, use none, quarantine or reject"
      problems.push(`${name}=${value} ${fault}`)
    }
    return null
  }
  const choice = <T extends string>(name: string, fallback: T): T => {
    const value = tagValue(tags, name)?.toLowerCase()
    if (value === undefined || !isBadChoice({ name, value })) return (value as T) ?? fallback
    if (!hasSpecial(value)) {
      const fault = missingSemicolon(value) ?? `is not valid, use ${CHOICES[name]?.join(" or ")}`
      problems.push(`${name}=${value} ${fault}`)
    }
    return fallback
  }
  const reports = (name: "rua" | "ruf") => {
    const value = tagValue(tags, name) ?? ""
    const { addresses, invalid } = readReportAddresses(value)
    const fault = invalid.length > 0 ? missingSemicolon(value) : null
    if (fault) problems.push(`${name}=${value} ${fault}`)
    else problems.push(...invalid.map((uri) => `${name}=${uri} ${addressFault(uri)}`))
    return addresses
  }

  const p = policy("p")
  const sp = policy("sp")
  const np = policy("np")
  const rua = reports("rua")
  const badPolicy = p === null || hasBadPolicy(tags)
  // the addresses have a sentence of their own
  problems.push(...spoiledTags(tags.filter(({ name }) => name !== "rua" && name !== "ruf")))
  if (!tags.some(({ name }) => withoutSpecial(name) === "p"))
    problems.unshift("The p tag, which sets the policy, is missing")
  const pct = tagValue(tags, "pct")
  const seen = new Set<string>()
  for (const { name } of tags) {
    if (seen.has(name)) problems.push(`${name} appears more than once`)
    seen.add(name)
  }
  const ruf = reports("ruf")
  for (const part of raw.split(";").filter(isCutOff)) {
    problems.push(`${trim(part)} is not read, because addresses go into rua= with commas between`)
  }

  return {
    raw,
    tags,
    // section 4.10.1: a bad policy with a working report address counts as p=none
    p: badPolicy ? "none" : p,
    sp: badPolicy ? null : sp,
    np: badPolicy ? null : np,
    testing: choice<"y" | "n">("t", "n") === "y",
    psd: choice<"y" | "n" | "u">("psd", "u"),
    adkim: choice<"r" | "s">("adkim", "r"),
    aspf: choice<"r" | "s">("aspf", "r"),
    rua,
    ruf,
    pct: pct !== undefined && /^\d{1,3}$/.test(pct) ? Math.min(100, Number(pct)) : null,
    legacy: LEGACY_TAGS.filter((name) => seen.has(name)),
    problems,
    usable: !badPolicy || rua.length > 0,
  }
}

const hasBadPolicy = (tags: readonly Tag[]) =>
  ["p", "sp", "np"].some((name) => {
    const value = tagValue(tags, name)
    return value !== undefined && !POLICIES.includes(value.toLowerCase())
  })

const SOFTER: Record<Policy, Policy> = {
  reject: "quarantine",
  quarantine: "none",
  none: "none",
}

export const applied = (policy: Policy, testing: boolean): Policy =>
  testing ? SOFTER[policy] : policy

export interface DmarcStep {
  // the domain asked about; the record lives at _dmarc. under it
  domain: string
  state: "found" | "none" | "multiple" | "unusable" | "failed"
  record: DmarcRecord | null
  // txt values that were meant as dmarc but do not count
  strays: string[]
}

export interface DmarcReport {
  domain: string
  steps: DmarcStep[]
  record: DmarcRecord | null
  // where the applied record was found
  policyDomain: string | null
  organizationalDomain: string
  tag: PolicyTag
  // what receivers are asked to do for the domain, for names under it, and for names that do not exist
  policy: Policy | null
  subdomains: Policy | null
  nonexistent: Policy | null
  // a lookup that matters did not answer
  failed: boolean
}

// section 4.10: the name itself, then its parents, at most eight queries
export function treeWalk(domain: string): string[] {
  const labels = domain.split(".")
  const targets = [domain]
  let rest = labels.length > 8 ? labels.slice(-7) : labels.slice(1)
  while (rest.length > 0) {
    targets.push(rest.join("."))
    rest = rest.slice(1)
  }
  return targets
}

export async function discoverDmarc(domain: string, ask: Ask): Promise<DmarcReport> {
  const steps = await Promise.all(
    treeWalk(domain).map(async (target): Promise<DmarcStep> => {
      const step = { domain: target, record: null, strays: [] }
      const answer = await ask(`_dmarc.${target}`, "TXT")
      if (!answer.ok) return { ...step, state: "failed" }
      const strays = answer.values.filter(looksLikeDmarc)
      const records = answer.values.filter(isDmarc).map(readDmarc)
      if (records.length === 0) return { ...step, strays, state: "none" }
      if (records.length > 1) return { ...step, strays, state: "multiple" }
      const [record] = records
      return { ...step, strays, record, state: record.usable ? "found" : "unusable" }
    })
  )

  // the walk ends at the first record that says whether it is a public suffix
  const end = steps.findIndex(({ state, record }) => state === "found" && record?.psd !== "u")
  const walked = end === -1 ? steps : steps.slice(0, end + 1)
  const found = walked.filter((step) => step.state === "found")
  const last = found.at(-1)

  let organizationalDomain = domain
  if (last?.record?.psd === "y" && last.domain !== domain) {
    const size = last.domain.split(".").length + 1
    organizationalDomain = domain.split(".").slice(-size).join(".")
  } else if (last) {
    organizationalDomain = last.domain
  }

  const own = walked[0].state === "found" ? walked[0] : undefined
  const parent = found.find((step) => step.domain === organizationalDomain) ?? last
  // section 4.10.1: a broken record at the name itself ends dmarc there, whatever sits above it
  const source = own ?? (walked[0].state === "unusable" ? null : parent) ?? null
  const record = source?.record ?? null
  let tag: PolicyTag = "p"
  let exists = true
  if (record && !own) {
    const answer = await ask(domain, "A")
    exists = !answer.ok || answer.exists
    const wanted: PolicyTag[] = exists ? ["sp", "p"] : ["np", "sp", "p"]
    tag = wanted.find((name) => record[name] !== null) ?? "p"
  }
  const soften = (policy: Policy | null, from = record) =>
    from && policy ? applied(policy, from.testing) : null
  // names below skip a record in the middle and use the one of the organization
  const above = parent?.record ?? null
  const under = above?.sp ?? above?.p ?? null

  return {
    domain,
    steps: walked,
    record,
    policyDomain: source?.domain ?? null,
    organizationalDomain,
    tag,
    policy: soften(record?.[tag] ?? null),
    subdomains: soften(under, above),
    nonexistent: soften(above?.np ?? under, above),
    failed:
      own || walked[0].state === "unusable"
        ? false
        : walked.some((step) => step.state === "failed"),
  }
}

const POLICY_MEANING: Record<Policy, string> = {
  none: "deliver it as usual and only report it",
  quarantine: "treat it as suspicious, which usually means the spam folder",
  reject: "refuse it",
}

const FAILURE_REPORTS: Record<string, string> = {
  "0": "when both SPF and DKIM fail",
  "1": "when either SPF or DKIM fails",
  d: "when a DKIM signature does not verify",
  s: "when SPF fails",
}

export function explainDmarcTag({ name, value }: Tag): string {
  const lower = value.toLowerCase()
  const policy = POLICIES.includes(lower) ? POLICY_MEANING[lower as Policy] : null
  const receivers = () => {
    const { addresses } = readReportAddresses(value)
    return addresses.map((entry) => entry.address).join(" and ") || value
  }
  switch (name) {
    case "v":
      return "Marks this text as a DMARC record. It has to come first."
    case "p":
      return policy ? `Mail that fails: ${policy}.` : "Not a policy receivers know."
    case "sp":
      return policy
        ? `The same for names under the domain: ${policy}.`
        : "Not a policy receivers know."
    case "np":
      return policy
        ? `The same for names under the domain that do not exist: ${policy}.`
        : "Not a policy receivers know."
    case "t":
      return lower === "y"
        ? "Testing: receivers are asked to act one step softer than the policy says."
        : "Not testing: the policy applies as written."
    case "psd":
      return lower === "y"
        ? "This is a public suffix, a domain others register names under."
        : lower === "n"
          ? "This domain is the top of its organization, so receivers stop looking further up."
          : "Receivers work out the top of the organization themselves."
    case "adkim":
    case "aspf": {
      const proof = name === "adkim" ? "The DKIM domain" : "The SPF domain"
      return lower === "s"
        ? `${proof} must be exactly the domain in the From address.`
        : `${proof} may be any name in the same organization as the From address.`
    }
    case "rua":
      return `Daily summaries of who sends as this domain go to ${receivers()}.`
    case "ruf":
      return `Copies of failing messages go to ${receivers()}. Few receivers send them.`
    case "fo":
      return `Failure copies are wanted ${value
        .split(":")
        .map((part) => FAILURE_REPORTS[part.trim()] ?? `for "${part}"`)
        .join(", and ")}.`
    case "pct":
      return "Removed from the standard in 2026. Receivers that follow it apply the policy to all mail."
    case "rf":
    case "ri":
      return "Removed from the standard in 2026 and ignored."
    default:
      return "Receivers do not know this tag and skip it."
  }
}
