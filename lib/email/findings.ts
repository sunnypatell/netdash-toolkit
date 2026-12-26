import type { Finding, Severity } from "@/lib/findings"
import { SEVERITY_ORDER } from "@/lib/findings"
import { NetError, describeNetError } from "@/lib/net/request"
import type { DkimReport } from "./dkim"
import { LEGACY_TAGS, type DmarcReport, type Policy } from "./dmarc"
import { mxProviders } from "./mx"
import { SPF_SERVICES } from "./providers"
import type { EmailReport } from "./report"
import { repairSpf, SPF_LOOKUP_LIMIT, spfTerms, type SpfReport } from "./spf"
import { tagValue, writeTags, type Tag } from "./tags"
import { forgottenFast, policyAllows, policyUrl } from "./transport"

export interface RecordFix {
  kind: "spf" | "dmarc" | "tls-rpt"
  name: string
  type: "TXT"
  value: string
  // whose record it is, for the builder; unset when it belongs in someone else's dns
  domain?: string
  // what to do before publishing it
  note?: string
}

export interface EmailFinding extends Finding {
  record?: RecordFix
}

export const VERDICT_WORD = {
  yes: "Yes.",
  partly: "Partly.",
  no: "No.",
  unknown: "Could not tell.",
} as const

export interface Verdict {
  answer: "yes" | "partly" | "no" | "unknown"
  // the sentence after the answer
  reason: string
}

const LEAD: Record<Policy, string> = {
  none: "is delivered as usual",
  quarantine: "goes to spam",
  reject: "is refused",
}

// softest first
const POLICIES: readonly Policy[] = ["none", "quarantine", "reject"]
const softer = (policy: Policy, than: Policy) => POLICIES.indexOf(policy) < POLICIES.indexOf(than)

const count = (value: number) => value.toLocaleString("en-US")

// a sender that covers this many addresses covers strangers too
const isWide = ({ ipv4Count, open }: SpfReport) => !open && ipv4Count > 2 ** 24

// as their guidelines for senders said in december 2026
const EVERY_SENDER =
  "Gmail and Yahoo want SPF or DKIM from every sender, and both from anyone who sends in bulk."
const BULK_DMARC =
  "Gmail, Yahoo and Outlook.com require a working DMARC record from anyone who sends in bulk, and can put mail in spam or refuse it without one."

const isSender = ({ name, qualifier }: ReturnType<typeof spfTerms>[number]) =>
  name !== "all" && name !== "exp" && qualifier !== "-"

const namesSender = ({ records }: SpfReport) =>
  records.some((record) => spfTerms(record).some(isSender))

// nothing after all is read, and a redirect beside it is not either
const allowsSender = ({ records }: SpfReport) =>
  records.some((record) => {
    const terms = spfTerms(record)
    const end = terms.findIndex(({ name }) => name === "all")
    if (end < 0) return terms.some(isSender)
    return terms.slice(0, end).some((term) => isSender(term) && term.name !== "redirect")
  })

// too many lookups fail only the mail that is not matched before the limit
const isOnlyLong = ({ state, lookups, errors }: SpfReport) =>
  state === "permerror" && lookups > SPF_LOOKUP_LIMIT && errors.length === 1

// any sign of mail, and a lookup that failed counts as one, so no live domain is told to lock up
export function sendsMail({ mx, spf, dkim }: EmailReport): boolean {
  return (
    namesSender(spf) ||
    [mx.state, spf.state].includes("failed") ||
    mx.state === "ok" ||
    dkim.keys.some((key) => !key.revoked)
  )
}

// can somebody else put this domain in the from line and have it arrive
export function verdictOf(report: EmailReport): Verdict {
  const { domain, dmarc, spf, mx, outage } = report
  if (outage) {
    return {
      answer: "unknown",
      reason: `Public resolvers answer ${outage.status} for ${domain}, so none of its records can be read.`,
    }
  }
  if (spf.open && spf.state !== "permerror") {
    return {
      answer: "yes",
      reason: `SPF contains ${spf.open}, so every server passes as ${domain} and DMARC cannot catch it.`,
    }
  }
  if (dmarc.failed) {
    return { answer: "unknown", reason: "The DMARC lookup did not answer, so run it again." }
  }
  if (mx.state === "no-domain" && !dmarc.record) {
    return {
      answer: "yes",
      reason: `${domain} does not exist in DNS, and no parent domain tells receivers to refuse it.`,
    }
  }
  if (!dmarc.policy) {
    const loose =
      spf.state === "valid"
        ? " SPF alone checks a hidden address, not the From line people see."
        : ""
    return {
      answer: "yes",
      reason: `Nothing tells receivers to refuse mail that fakes ${domain}, because it has no working DMARC record.${loose}`,
    }
  }
  if (dmarc.policy === "none") {
    const cause =
      dmarc.record?.testing && dmarc.record[dmarc.tag] === "quarantine"
        ? "DMARC is in test mode"
        : "DMARC only watches (p=none)"
    return {
      answer: "yes",
      reason: `${cause}, so mail that fakes ${domain} is delivered as usual.`,
    }
  }
  if (dmarc.policy === "quarantine") {
    return {
      answer: "partly",
      reason: `Mail that fakes ${domain} is still accepted, but DMARC asks receivers to put it in spam.`,
    }
  }
  const { pct } = dmarc.record ?? {}
  if (typeof pct === "number" && pct < 100) {
    return {
      answer: "partly",
      reason: `The policy is reject, but pct=${pct} makes older receivers apply it to ${pct}% of mail.`,
    }
  }
  const gap = softerBelow(dmarc)
  if (gap) {
    return {
      answer: "partly",
      reason: `Mail that fakes ${domain} itself is refused, but mail that fakes ${gap.names} under it ${LEAD[gap.policy]}.`,
    }
  }
  if (isWide(spf) && spf.state !== "permerror") {
    return {
      answer: "partly",
      reason: `Most fakes are refused, but SPF lets ${count(spf.ipv4Count)} IPv4 addresses send as ${domain}, and strangers may hold some of them.`,
    }
  }
  return {
    answer: "no",
    reason: `Receivers that check DMARC refuse mail that only claims to be from ${domain}.`,
  }
}

function spfFault({ domain, spf }: EmailReport): string | null {
  if (spf.state === "none") return `${domain} has no SPF record`
  if (isOnlyLong(spf)) {
    return `the SPF record needs ${spf.lookups} DNS lookups and receivers stop at ${SPF_LOOKUP_LIMIT}, so the servers listed last fail`
  }
  if (spf.state === "permerror") return "the SPF record is broken"
  if (spf.open) return "the SPF record lets every server send"
  return allowsSender(spf) ? null : "the SPF record names no server that may send"
}

// mail is signed under one selector, so a sound key under another does not help it
function namedFault({ keys, named, absent, broken, wildcard }: DkimReport): string | null {
  const covered = wildcard !== null && !wildcard.revoked && wildcard.problems.length === 0
  const bad = (selector: string) =>
    (absent.includes(selector) && !covered) ||
    broken.some((entry) => entry.selector === selector) ||
    keys.some((key) => key.selector === selector && (key.revoked || key.problems.length > 0))
  const selector = named.find(bad)
  return selector === undefined
    ? null
    : `mail signed with the DKIM selector ${selector} fails, because there is no working key under it`
}

function dkimFault({ dkim }: EmailReport): string | null {
  const named = namedFault(dkim)
  if (named) return named
  const keys = [...dkim.keys, ...(dkim.wildcard ? [dkim.wildcard] : [])]
  if (keys.some((key) => !key.revoked && key.problems.length === 0)) return null
  if (keys.some((key) => key.problems.length > 0)) return "the DKIM key found is broken"
  return dkim.hidden === "no" || dkim.wildcard?.revoked ? "there is no DKIM key" : null
}

// whether the domain's own mail lands in spam because of what is published here
export function spamReason(report: EmailReport): string {
  const { domain, spf, dkim, dmarc } = report
  if (spf.state === "failed") {
    return "The SPF lookup did not answer, so run the check again to see whether the records are a reason."
  }
  if (spf.state === "valid" && (spf.all === "-" || spf.all === "~") && !sendsMail(report)) {
    return `The records say that ${domain} sends no mail, so receivers can put mail from it in spam or refuse it. If it does send mail, change them first.`
  }
  const unlisted = spfFault(report)
  const unsigned = dkimFault(report)
  if (unlisted && unsigned) {
    return `The records are a likely reason: ${unlisted}, and ${unsigned}. Gmail and Yahoo want at least one of the two in working order from every sender. Fix that first.`
  }
  if (unlisted) {
    return isOnlyLong(spf)
      ? `The records can be part of it: ${unlisted} unless DKIM vouches for their mail. Fix that first.`
      : `The records can be part of it: ${unlisted}, so only a DKIM signature can vouch for mail from ${domain}. Fix that first.`
  }
  // dns does not list selectors, so a stale key is no sign that the one in use is missing
  const named = namedFault(dkim) !== null
  if (unsigned && !named && dkim.keys.length > 0 && !dkim.wildcard) {
    const found =
      dkim.keys.length === 1
        ? `The only DKIM key found, under ${dkim.keys[0].selector}, is broken`
        : "The DKIM keys found are broken"
    return `SPF is in order. ${found}. Your mail may be signed with another one: look for s= in the DKIM-Signature header of a message, and check that selector here.`
  }
  if (unsigned) {
    return `The records can be part of it: ${unsigned}, so only SPF vouches for ${named ? "that mail" : `mail from ${domain}`}, and SPF stops working when mail is forwarded. Fix that first.`
  }
  if (!dkim.keys.some((key) => !key.revoked) && !dkim.wildcard) {
    return `SPF is in order, but DNS does not show whether mail from ${domain} is signed with DKIM. The headers of a message do.`
  }
  if (!dmarc.record && !dmarc.failed) {
    return `The records are unlikely to be the reason unless ${domain} sends in bulk: SPF and DKIM are in place, but Gmail, Yahoo and Outlook.com also want a working DMARC record from bulk senders.`
  }
  const outcome = {
    none: "",
    quarantine: ", and the DMARC policy asks receivers to put it in spam",
    reject: ", and the DMARC policy asks receivers to refuse it",
  }[dmarc.policy ?? "none"]
  return `The records are probably not the reason: SPF${dmarc.failed ? " and DKIM" : ", DKIM and DMARC"} are in place. Mail that SPF does not cover and DKIM does not sign still fails${outcome}.`
}

// which names under the domain are easier to fake than the domain itself
function softerBelow(dmarc: DmarcReport): { names: string; policy: Policy } | null {
  const { domain, organizationalDomain, subdomains, nonexistent } = dmarc
  // names under a subdomain answer to the organization's record, not to this one
  if (!dmarc.policy || organizationalDomain !== domain) return null
  const policy = POLICIES.find((entry) => entry === subdomains || entry === nonexistent)
  if (!policy || !softer(policy, dmarc.policy)) return null
  const names =
    subdomains === nonexistent
      ? "any name"
      : subdomains === policy
        ? "names that exist"
        : "made-up names"
  return { names, policy }
}

export interface Check {
  id: "mx" | "spf" | "dkim" | "dmarc" | "mta-sts" | "tls-rpt" | "dane" | "bimi"
  label: string
  severity: Severity
  text: string
}

const validPolicy = ({ mtaSts: { policy } }: EmailReport) =>
  policy?.state === "found" && policy.policy.problems.length === 0 ? policy.policy : null

// mail servers that senders refuse because the mta-sts policy does not name them
function leftOut(report: EmailReport): string[] {
  const policy = validPolicy(report)
  if (!policy || policy.mode === "none") return []
  return report.mx.hosts.map(({ host }) => host).filter((host) => !policyAllows(policy.mx, host))
}

// one line per mechanism, the whole picture at a glance
export function checksOf(report: EmailReport, findings: readonly EmailFinding[]): Check[] {
  const { mx, spf, dkim, dmarc, mtaSts, tlsReporting, dane, bimi } = report
  // a side note does not turn a working check into anything less
  const worst = (id: Check["id"], fallback: Severity): Severity =>
    SEVERITY_ORDER.filter((level) => level !== "info").find((level) =>
      findings.some((finding) => finding.id.startsWith(`${id}:`) && finding.severity === level)
    ) ?? fallback

  const providers = mxProviders(mx)
  const dead = mx.hosts.filter(({ state }) => state !== "ok" && state !== "failed").length
  const mxNote =
    dead > 0
      ? `${dead < mx.hosts.length ? dead : mx.hosts.length > 1 ? "all" : "it is"} broken`
      : providers.join(" and ")
  const mxText = {
    ok: [plural(mx.hosts.length, "server"), mxNote].filter(Boolean).join(", "),
    none: "No record",
    null: "Takes no mail, on purpose",
    failed: "No answer",
    "no-domain": "The domain does not exist",
  }[mx.state]

  const spfText = {
    none: "Not set up",
    failed: "No answer",
    permerror: "Broken, receivers ignore it",
    valid: `${spf.unanswered.length > 0 ? "At least " : ""}${spf.lookups} of ${SPF_LOOKUP_LIMIT} lookups, ${spf.all ? `${spf.all}all` : "no all"}`,
  }[spf.state]

  const live = dkim.keys.filter((key) => !key.revoked)
  const dkimText =
    live.length > 0
      ? `${plural(live.length, "key")}: ${live
          .slice(0, 3)
          .map((key) => key.selector)
          .join(", ")}${live.length > 3 ? " and more" : ""}`
      : dkim.wildcard?.revoked
        ? "Every key is revoked, on purpose"
        : dkim.hidden === "no"
          ? "Not set up"
          : "No key under a known name"

  const dmarcText = dmarc.failed
    ? "No answer"
    : dmarc.record
      ? `${dmarc.policy}${dmarc.policyDomain === report.domain ? "" : `, from ${dmarc.policyDomain}`}`
      : "Not set up"

  const stsMode = validPolicy(report)?.mode ?? null
  const skipped = leftOut(report).length
  const stsText = {
    none: "Not set up",
    failed: "No answer",
    invalid: "Broken",
    found:
      mtaSts.policy?.state === "pending"
        ? "Reading the policy"
        : stsMode
          ? `${stsMode}${skipped > 0 ? `, but not for ${plural(skipped, "server")}` : ""}`
          : mtaSts.policy?.state === "failed"
            ? "Policy could not be read"
            : "Broken",
  }[mtaSts.state]

  const daneText = dane.some((host) => host.state === "active")
    ? dane.every((host) => host.state === "active")
      ? "On every mail server"
      : "On some mail servers"
    : dane.some((host) => host.state === "unsigned" || host.state === "unusable")
      ? "Published, but without effect"
      : dane.some((host) => host.state === "failed")
        ? "No answer"
        : "Not set up"

  return [
    { id: "dmarc", label: "DMARC", severity: worst("dmarc", "ok"), text: dmarcText },
    { id: "spf", label: "SPF", severity: worst("spf", "ok"), text: spfText },
    {
      id: "dkim",
      label: "DKIM",
      severity: worst("dkim", live.length > 0 || dkim.wildcard ? "ok" : "info"),
      text: dkimText,
    },
    {
      id: "mx",
      label: "MX",
      severity: worst("mx", mx.state === "none" ? "info" : "ok"),
      text: mxText,
    },
    {
      id: "mta-sts",
      label: "MTA-STS",
      severity: worst("mta-sts", stsMode && stsMode !== "none" ? "ok" : "info"),
      text: stsText,
    },
    {
      id: "tls-rpt",
      label: "TLS reports",
      severity: worst("tls-rpt", tlsReporting.state === "none" ? "info" : "ok"),
      text: { none: "Not set up", failed: "No answer", invalid: "Broken", found: "On" }[
        tlsReporting.state
      ],
    },
    {
      id: "dane",
      label: "DANE",
      severity: worst("dane", dane.some((host) => host.state === "active") ? "ok" : "info"),
      text: daneText,
    },
    {
      id: "bimi",
      label: "BIMI",
      severity: worst("bimi", bimi.state === "found" && bimi.logo ? "ok" : "info"),
      // an empty l= says on purpose that there is no logo
      text: {
        none: "Not set up",
        failed: "No answer",
        invalid: "Broken",
        found: bimi.logo ? "Logo published" : "Says there is no logo",
      }[bimi.state],
    },
  ]
}

const plural = (total: number, noun: string) => `${total} ${noun}${total === 1 ? "" : "s"}`

function setTag(tags: Tag[], name: string, value: string): Tag[] {
  const at = tags.findIndex((tag) => tag.name === name)
  if (at !== -1) return tags.map((tag, index) => (index === at ? { name, value } : tag))
  // v and p lead every record
  const end = name === "p" ? 1 : tags.length
  return [...tags.slice(0, end), { name, value }, ...tags.slice(end)]
}

// the suggested mailbox is made up, so say what has to be there
function mailboxNote({ domain, mx }: EmailReport, mailbox: string): string {
  const [, host] = mailbox.split("@")
  return host === domain && ["none", "null"].includes(mx.state)
    ? `${domain} takes no mail, so put in an address you read somewhere else.`
    : `Create ${mailbox} first, or put in an address you already read.`
}

// one corrected record with every dmarc finding taken into account
function dmarcFix(report: EmailReport): RecordFix {
  const { domain, dmarc } = report
  const own = dmarc.policyDomain ?? domain
  const base = { kind: "dmarc" as const, name: `_dmarc.${own}`, type: "TXT" as const, domain: own }
  const mailbox = `dmarc@${own}`
  const note = mailboxNote(report, mailbox)
  // a parent that hands its policy down may send mail even when this name does not
  const silent = own === domain && !sendsMail(report)
  if (!dmarc.record) {
    return silent
      ? { ...base, value: "v=DMARC1; p=reject" }
      : { ...base, value: `v=DMARC1; p=none; rua=mailto:${mailbox}`, note }
  }
  const { record, tag } = dmarc
  const written = (name: string): Policy | null => {
    const value = tagValue(record.tags, name)?.toLowerCase()
    return POLICIES.find((policy) => policy === value) ?? null
  }
  const step = (policy: Policy): Policy => {
    if (silent) return "reject"
    // without reports nobody would notice what a stricter policy breaks
    if (record.testing || (policy === "none" && record.rua.length === 0)) return policy
    return policy === "none" ? "quarantine" : "reject"
  }
  const main = record.p ?? "none"
  const p = tag === "p" ? step(main) : main
  // a softer policy for the names below moves up with the main one, a step at a time
  const raised = (name: "sp" | "np", next: (policy: Policy) => Policy): Policy | null => {
    const policy = written(name)
    return policy && (tag === name || softer(policy, p)) ? next(policy) : policy
  }
  const sp = raised("sp", step)
  // no real mail comes from a made-up name, so refusing it needs no waiting
  const np = raised("np", () => "reject")
  const seen = new Set<string>(["t", ...LEGACY_TAGS])
  let tags = record.tags.flatMap(({ name, value }): Tag[] => {
    if (seen.has(name)) return []
    seen.add(name)
    // sp only needs saying when it differs from p
    if (name === "sp") return sp && (sp !== p || sp === written(name)) ? [{ name, value: sp }] : []
    if (name === "np") return np ? [{ name, value: np }] : []
    if (name !== "rua" && name !== "ruf") return [{ name, value }]
    const addresses = value
      .split(",")
      .map((part) => part.trim())
      .map((part) => (/^[^\s:@]+@[^\s@]+$/.test(part) ? `mailto:${part}` : part))
    return [{ name, value: addresses.join(",") }]
  })
  tags = setTag(tags, "p", p)
  const unread = !silent && record.rua.length === 0 && !tagValue(tags, "rua")?.includes("@")
  if (unread) tags = setTag(tags, "rua", `mailto:${mailbox}`)
  return { ...base, value: writeTags(tags), note: unread ? note : undefined }
}

function spfFindings(report: EmailReport): EmailFinding[] {
  const { domain, spf, mx, dmarc } = report
  const findings: EmailFinding[] = []
  const add = (finding: EmailFinding) => findings.push({ ...finding, id: `spf:${finding.id}` })
  const record = (value: string | null): RecordFix | undefined =>
    value ? { kind: "spf", name: domain, type: "TXT", value, domain } : undefined
  const evidence = spf.records.join("\n") || undefined

  if (spf.state === "failed") {
    add({
      id: "failed",
      severity: "unknown",
      title: "The SPF record could not be read",
      why: "The lookup did not answer, which says nothing about whether a record exists.",
    })
    return findings
  }
  if (spf.state === "none") {
    const services = SPF_SERVICES.filter((service) => mxProviders(mx).includes(service.name))
    const active = sendsMail(report)
    const senders = services.map((service) => `include:${service.spf}`)
    const value = active
      ? ["v=spf1", ...(senders.length > 0 ? senders : ["mx"]), "~all"].join(" ")
      : "v=spf1 -all"
    add({
      id: "none",
      severity: active ? "risk" : "improve",
      title:
        spf.strays.length > 0
          ? "There is text meant as SPF, but receivers do not read it as SPF"
          : `${domain} has no SPF record`,
      evidence: spf.strays[0],
      why: active
        ? `Receivers cannot tell your servers from anyone else's, so your own mail can land in spam. ${EVERY_SENDER} This start covers the mail servers found in DNS: add every other service that sends for you.`
        : "Nothing in DNS shows that this domain handles mail. If that is right, say that nobody may send as it.",
      record: record(value),
    })
    return findings
  }

  const repaired = record(repairSpf(spf))
  const dropped = spf.root.steps.filter((step) => step.child?.state === "missing")
  const left = spf.lookups - dropped.reduce((sum, step) => sum + step.lookups, 0)
  const stillOver =
    left > SPF_LOOKUP_LIMIT
      ? ` This corrected record still needs ${left} lookups, so drop some services as well.`
      : ""
  if (spf.open) {
    add({
      id: "open",
      severity: "broken",
      title: `SPF lets everyone send as ${domain}`,
      evidence: spf.open,
      why: "A forged message from any server passes SPF, and with it DMARC. End the record with ~all or -all.",
      record: repaired,
    })
  }
  spf.errors.forEach((error, at) => {
    const tooMany = error.startsWith("SPF needs")
    add({
      id: `error-${at}`,
      severity: "broken",
      title: error.includes("SPF") ? error : `SPF error: ${error}`,
      evidence: tooMany ? costliest(report) : at === 0 ? evidence : undefined,
      why: tooMany
        ? "Senders found before the limit still pass. Mail from the ones after it fails, and can land in spam. Drop services you no longer use, or give one its own subdomain."
        : `Receivers treat the whole record as broken, so mail from your own servers stops passing SPF and can land in spam.${stillOver}`,
      record: tooMany ? undefined : repaired,
    })
  })
  for (const name of spf.unanswered) {
    add({
      id: `unanswered-${name}`,
      severity: "unknown",
      title: `${name}, which the SPF record depends on, did not answer`,
      why: "The lookup count and the list of allowed servers are a minimum.",
    })
  }
  spf.warnings.forEach((warning, at) =>
    add({ id: `warning-${at}`, severity: "improve", title: `SPF: ${warning}`, record: repaired })
  )
  if (spf.all === "?") {
    const guarded = dmarc.policy === "quarantine" || dmarc.policy === "reject"
    add({
      id: "neutral",
      severity: guarded ? "info" : "risk",
      title: "SPF ends in ?all, which gives no verdict on servers that are not listed",
      why: guarded
        ? "The DMARC policy treats no verdict as a fail, so it still works. Ending in ~all says it clearly."
        : undefined,
      record: guarded ? undefined : repaired,
    })
  }
  if (spf.all === "~" && !dmarc.record) {
    add({
      id: "soft",
      severity: "info",
      title: "SPF ends in ~all, which on its own rarely stops anything",
      why: "It is the right choice next to a DMARC policy, so add that instead of switching to -all.",
    })
  }
  if (spf.lookups > SPF_LOOKUP_LIMIT - 2 && spf.lookups <= SPF_LOOKUP_LIMIT) {
    add({
      id: "near-limit",
      severity: "improve",
      title: `SPF uses ${spf.lookups} of ${SPF_LOOKUP_LIMIT} DNS lookups`,
      evidence: costliest(report),
      why: "One more service, or a change at one of these, can break the whole record.",
    })
  }
  if (isWide(spf)) {
    add({
      id: "wide",
      severity: "risk",
      title: `SPF allows ${count(spf.ipv4Count)} IPv4 addresses`,
      why: "That is far more than any sender needs, so strangers can hold some of them.",
    })
  }
  return findings
}

const costliest = ({ spf }: EmailReport) =>
  spf.root.steps
    .filter((step) => step.lookups > 0)
    .sort((a, b) => b.lookups - a.lookups)
    .map((step) => `${step.term.raw} ${step.lookups}`)
    .join(", ")

function dmarcFindings(report: EmailReport): EmailFinding[] {
  const { domain, dmarc, consent } = report
  const silent = !sendsMail(report)
  const quiet =
    "Nothing in DNS shows that this domain handles mail. If that is right, receivers can refuse everything that claims to come from it."
  const findings: EmailFinding[] = []
  const add = (finding: EmailFinding) => findings.push({ ...finding, id: `dmarc:${finding.id}` })
  const record = dmarcFix(report)
  if (dmarc.failed) {
    add({
      id: "failed",
      severity: "unknown",
      title: "The DMARC record could not be read",
      why: "A lookup did not answer, which says nothing about whether a record exists.",
    })
    return findings
  }
  const double = dmarc.steps.find((step) => step.state === "multiple")
  if (double) {
    add({
      id: "multiple",
      severity: "broken",
      title: `_dmarc.${double.domain} has more than one DMARC record, so receivers ignore them all`,
      why: `Keep one and delete the others. ${BULK_DMARC}`,
    })
  }
  const unusable = dmarc.steps.find((step) => step.state === "unusable")
  if (unusable?.record) {
    add({
      id: "unusable",
      severity: "broken",
      title: `The DMARC record at _dmarc.${unusable.domain} is broken, so receivers ignore it`,
      evidence: unusable.record.raw,
      why: `${unusable.record.problems.join(". ")}. ${BULK_DMARC}`,
      record: unusable.domain === domain ? record : undefined,
    })
  }
  const { record: active } = dmarc
  if (!active) {
    const stray = dmarc.steps.find((step) => step.strays.length > 0)
    if (!double && !unusable) {
      add({
        id: "none",
        severity: "broken",
        title: stray
          ? "There is text meant as DMARC, but it does not start with v=DMARC1"
          : `${domain} has no DMARC record`,
        evidence: stray?.strays[0],
        why: silent
          ? quiet
          : `${BULK_DMARC} Start with p=none to get reports on who sends as you. Once your own mail passes, move to quarantine, then reject.`,
        record,
      })
    }
    return findings
  }

  if (dmarc.policy === "none" && !active.testing) {
    add({
      id: "monitor",
      severity: "risk",
      title: `The policy is none, so forged mail is delivered`,
      evidence: active.raw,
      why:
        silent && dmarc.policyDomain === domain
          ? quiet
          : active.rua.length > 0
            ? "Once the reports show that your own mail passes, ask receivers to act."
            : "Nobody receives reports either. Turn those on first, then move to quarantine and reject.",
      record,
    })
  }
  if (dmarc.policy === "quarantine" && !active.testing) {
    add({
      id: "quarantine",
      severity: "improve",
      title: "The policy is quarantine, so forged mail lands in spam instead of being refused",
      evidence: active.raw,
      why: silent
        ? undefined
        : "Your own mail lands there too when neither SPF nor DKIM passes for it. Check that in the reports first, because reject has it refused.",
      record,
    })
  }
  if (active.testing) {
    add({
      id: "testing",
      severity: "risk",
      title: "t=y marks the policy as a test, so receivers act one step softer",
      evidence: active.raw,
      record,
    })
  }
  const gap = softerBelow(dmarc)
  if (gap && !active.testing) {
    add({
      id: "subdomains",
      severity: gap.policy === "none" ? "risk" : "improve",
      title: `Mail that fakes ${gap.names} under ${domain} ${LEAD[gap.policy]}`,
      evidence: active.raw,
      why: "Attackers use names such as invoices or hr under a domain people trust. Raise sp and np together with the main policy.",
      record,
    })
  }
  if (active.rua.length === 0 && !silent) {
    add({
      id: "no-reports",
      severity: "improve",
      title: "No address receives DMARC reports",
      evidence: active.raw,
      why: "Reports are the only way to see who sends as this domain, including your own forgotten services.",
      record,
    })
  }
  if (active.legacy.length > 0) {
    const sampled = active.pct !== null && active.pct < 100
    add({
      id: "legacy",
      severity: sampled ? "risk" : "info",
      title: sampled
        ? `pct=${active.pct} is no longer part of DMARC, and receivers read it differently`
        : `${active.legacy.join(", ")} ${active.legacy.length === 1 ? "is" : "are"} no longer part of DMARC`,
      why: sampled
        ? "Current receivers apply the policy to all mail, older ones only to that share. Use t=y to test instead."
        : "Current receivers skip it. It does no harm, but it can go.",
      record: sampled ? record : undefined,
    })
  }
  active.problems.forEach((problem, at) =>
    add({ id: `problem-${at}`, severity: "risk", title: problem, evidence: active.raw, record })
  )
  for (const entry of consent) {
    if (entry.state === "missing") {
      add({
        id: `consent-${entry.host}`,
        severity: "risk",
        title: `${entry.host} has not agreed to receive reports for ${dmarc.policyDomain}`,
        why: "Reports to another organization are dropped until that domain publishes this record. It goes in their DNS, not yours.",
        record: { kind: "dmarc", name: entry.name, type: "TXT", value: "v=DMARC1" },
      })
    }
  }
  return findings
}

function dkimFindings(report: EmailReport): EmailFinding[] {
  const { domain, dkim } = report
  const findings: EmailFinding[] = []
  const add = (finding: EmailFinding) => findings.push({ ...finding, id: `dkim:${finding.id}` })
  for (const key of dkim.keys) {
    for (const [at, problem] of key.problems.entries()) {
      add({
        id: `${key.selector}-problem-${at}`,
        severity: "broken",
        title: `DKIM key ${key.selector}: ${problem}`,
        evidence: key.record,
        why: "Mail signed with it counts as unsigned, and can land in spam.",
      })
    }
    if (key.testing) {
      add({
        id: `${key.selector}-testing`,
        severity: "improve",
        title: `DKIM key ${key.selector} is marked as testing with t=y`,
        why: "Receivers may treat signed mail as if it were unsigned. Remove the flag once signing works.",
      })
    }
  }
  const short = dkim.keys.filter(
    ({ type, bits }) => type === "rsa" && bits !== null && bits >= 1024 && bits < 2048
  )
  if (short.length > 0) {
    const [first] = short
    add({
      id: "short",
      severity: "improve",
      title:
        short.length === 1
          ? `DKIM key ${first.selector} has ${first.bits} bits`
          : `${short.length} DKIM keys are shorter than 2048 bits`,
      evidence:
        short.length === 1
          ? undefined
          : short.map(({ selector, bits }) => `${selector} ${bits}`).join(", "),
      why: "Signatures still pass, but 2048 bits is the size to use now. Create a new key under a new selector, then retire the old one.",
    })
  }
  for (const entry of dkim.broken) {
    add({
      id: `${entry.selector}-dangling`,
      severity: "risk",
      title: `DKIM selector ${entry.selector} points at a name with no key`,
      evidence: `${entry.selector}._domainkey.${domain} CNAME ${entry.alias}`,
      why: "Mail signed with it fails DKIM and can land in spam. If you left that provider, delete the record.",
    })
  }
  for (const selector of dkim.absent) {
    add({
      id: `${selector}-absent`,
      severity: "risk",
      title: `There is no DKIM key under the selector ${selector}`,
      why: `Nothing is published at ${selector}._domainkey.${domain}. Check the s= value in a DKIM-Signature header.`,
    })
  }
  const live = dkim.keys.some((key) => !key.revoked)
  if (!live && !dkim.wildcard && sendsMail(report)) {
    if (dkim.hidden === "no") {
      add({
        id: "none",
        severity: "risk",
        title: `${domain} has no DKIM keys`,
        why: "Unsigned mail lands in spam more easily, and Gmail, Yahoo and Outlook.com require DKIM from anyone who sends in bulk. It also fails DMARC once it is forwarded, because forwarding breaks SPF. Turn DKIM on at your mail provider, it gives you the record.",
      })
    } else {
      add({
        id: "hidden",
        severity: "unknown",
        title:
          dkim.hidden === "yes"
            ? "DKIM keys exist, but under a selector that is not in the list"
            : "No DKIM key was found under the usual selectors",
        why: "DNS cannot list selectors. Open a message from this domain, copy the s= value of its DKIM-Signature header, and enter it as the selector. If there is no such header, the mail is unsigned and lands in spam more easily: turn DKIM on at your mail provider.",
      })
    }
  }
  if (dkim.unanswered.length > 0) {
    add({
      id: "unanswered",
      severity: "unknown",
      title: `${dkim.unanswered.length} of ${dkim.tried} DKIM selectors did not answer`,
      evidence: dkim.unanswered.slice(0, 12).join(", "),
      why: "A key may exist under one of them.",
    })
  }
  return findings
}

function mxFindings({ mx }: EmailReport): EmailFinding[] {
  const findings: EmailFinding[] = []
  const add = (finding: EmailFinding) => findings.push({ ...finding, id: `mx:${finding.id}` })
  if (mx.state === "failed") {
    add({ id: "failed", severity: "unknown", title: "The MX records could not be read" })
  }
  if (mx.state === "none") {
    add(
      mx.fallback.length > 0
        ? {
            id: "none",
            severity: "improve",
            title: "There is no MX record, so mail goes to the web server",
            evidence: mx.fallback.join(", "),
            why: "Senders fall back to the domain's own address. If the domain takes no mail, publish an MX record with preference 0 and a single dot.",
          }
        : { id: "none", severity: "info", title: "The domain takes no mail" }
    )
  }
  if (mx.mixedNull) {
    add({
      id: "mixed",
      severity: "broken",
      title: "A null MX sits next to real mail servers",
      why: "One says the domain takes no mail, the others say it does. Delete one or the other.",
    })
  }
  for (const host of mx.hosts) {
    const id = `${host.preference}-${host.host}`
    if (host.state === "missing" || host.state === "no-address") {
      add({
        id,
        severity: "broken",
        title: `Mail server ${host.host} ${host.state === "missing" ? "does not exist" : "has no address"}`,
        evidence: host.alias ? `${host.host} CNAME ${host.alias}` : undefined,
        why:
          host.state === "missing"
            ? "Mail sent there waits or bounces. If the name can be registered by anyone, a stranger could receive your mail."
            : "Mail sent there waits or bounces.",
      })
    }
    if (host.state === "literal") {
      add({
        id,
        severity: "broken",
        title: `MX points at the address ${host.host} instead of a name`,
        why: "Mail servers have to be host names. Give the server an A record and point MX at that.",
      })
    }
    if (host.state === "private") {
      add({
        id,
        severity: "broken",
        title: `Mail server ${host.host} has no public address`,
        evidence: host.addresses.join(", "),
        why: "Nobody on the internet can deliver to it.",
      })
    }
    if (host.state === "failed") {
      add({ id, severity: "unknown", title: `The address of ${host.host} could not be read` })
    }
    if (host.alias && host.addresses.length > 0) {
      add({
        id: `${id}-alias`,
        severity: "improve",
        title: `Mail server ${host.host} is a CNAME`,
        evidence: `${host.host} CNAME ${host.alias}`,
        why: "MX has to name a server directly (RFC 2181), and some senders refuse this.",
      })
    }
  }
  return findings
}

function transportFindings(report: EmailReport): EmailFinding[] {
  const { domain, mx, mtaSts, tlsReporting, dane, bimi, dmarc } = report
  const findings: EmailFinding[] = []
  const receives = mx.state === "ok"

  if (mtaSts.state === "failed") {
    findings.push({
      id: "mta-sts:failed",
      severity: "unknown",
      title: "The MTA-STS record could not be read",
    })
  }
  if (mtaSts.state === "invalid" && mtaSts.record) {
    findings.push({
      id: "mta-sts:invalid",
      severity: "risk",
      title: `MTA-STS is broken: ${mtaSts.problem}`,
      evidence: mtaSts.record,
    })
  }
  const daneActive = dane.length > 0 && dane.every((host) => host.state === "active")
  if (mtaSts.state === "none" && receives && !daneActive) {
    findings.push({
      id: "mta-sts:none",
      severity: "improve",
      title: "Nothing forces mail to this domain to travel encrypted",
      why: "MTA-STS tells senders to insist on TLS. It takes a DNS record and a small file, and the record builder writes both.",
      href: `/tools/dns-record-builder/?type=mta-sts&domain=${encodeURIComponent(domain)}`,
    })
  }
  const { policy } = mtaSts
  if (policy?.state === "failed") {
    const { error } = policy
    const { title, detail } = describeNetError(error)
    const reason = error instanceof NetError ? `${title}. ${detail}` : `${detail}.`
    findings.push({
      id: "mta-sts:unread",
      severity: "unknown",
      title: "The MTA-STS policy file could not be read",
      why: `${reason} You can open ${policyUrl(domain)} yourself.`,
    })
  }
  if (policy?.state === "broken") {
    findings.push({
      id: "mta-sts:file",
      severity: "broken",
      title: "The MTA-STS record is there, but its policy file does not work",
      evidence: policyUrl(domain),
      why: `${policy.reason}. Senders ignore MTA-STS until the file loads.`,
    })
  }
  if (policy?.state === "found") {
    const { problems } = policy.policy
    if (problems.length > 0) {
      findings.push({
        id: "mta-sts:problems",
        severity: "broken",
        title: "The MTA-STS policy file is not valid, so senders ignore it",
        evidence: policy.text.trim().replace(/\s+/g, " ").slice(0, 160) || "The file is empty",
        why: `${problems.join(". ")}.`,
      })
    }
  }
  const valid = validPolicy(report)
  if (valid && forgottenFast(valid)) {
    findings.push({
      id: "mta-sts:short",
      severity: "improve",
      title: "Senders forget the MTA-STS policy within a day",
      evidence: `max_age: ${valid.maxAge}`,
      why: "A policy that is forgotten protects nobody. Use a week or more.",
    })
  }
  const uncovered = leftOut(report)
  if (valid && uncovered.length > 0) {
    const enforced = valid.mode === "enforce"
    findings.push({
      id: "mta-sts:mx",
      severity: enforced ? "broken" : "risk",
      title: `The MTA-STS policy leaves out ${uncovered.join(", ")}`,
      evidence: `mx: ${valid.mx.join(", ")}`,
      why: enforced
        ? "Senders that follow the policy refuse to deliver to a server it does not list."
        : "Senders would refuse to deliver to a server it does not list once the mode is enforce.",
    })
  }
  if (valid?.mode === "testing") {
    findings.push({
      id: "mta-sts:testing",
      severity: "improve",
      title: "MTA-STS is in testing mode, so nothing is enforced",
      why: "If the TLS reports show no failures, change the file to mode: enforce and give the record a new id.",
    })
  }

  if (tlsReporting.state === "failed") {
    findings.push({
      id: "tls-rpt:failed",
      severity: "unknown",
      title: "The TLS report record could not be read",
    })
  }
  if (tlsReporting.state === "invalid") {
    findings.push({
      id: "tls-rpt:invalid",
      severity: "risk",
      title: tlsReporting.problem ?? "The TLS report record is broken",
      evidence: tlsReporting.record ?? undefined,
    })
  }
  if (tlsReporting.state === "none" && (mtaSts.state === "found" || daneActive)) {
    findings.push({
      id: "tls-rpt:none",
      severity: "improve",
      title: "Nobody is told when mail cannot be delivered over TLS",
      why: `${
        daneActive || valid?.mode === "enforce"
          ? "Encryption is enforced, so a certificate problem stops mail silently."
          : "Reports are how you learn that a server fails the check, before you enforce it."
      } This record asks senders for one a day.`,
      record: {
        kind: "tls-rpt",
        name: `_smtp._tls.${domain}`,
        type: "TXT",
        value: `v=TLSRPTv1; rua=mailto:tls-reports@${domain}`,
        domain,
        note: mailboxNote(report, `tls-reports@${domain}`),
      },
    })
  }
  const idle = [
    ["unsigned", "are not signed with DNSSEC", "Without DNSSEC, senders have to ignore them."],
    [
      "unusable",
      "have no usage of 2 or 3",
      "Mail servers skip usage 0 and 1 (RFC 7672), so nothing is checked.",
    ],
  ] as const
  for (const [state, fault, why] of idle) {
    const hosts = dane.filter((entry) => entry.state === state).map((entry) => entry.host)
    if (hosts.length === 0) continue
    findings.push({
      id: `dane:${state}`,
      severity: "improve",
      title: `The TLSA records of ${hosts.length === 1 ? hosts[0] : `${hosts.length} mail servers`} ${fault}`,
      evidence: hosts.length > 1 ? hosts.join(", ") : undefined,
      why,
    })
  }
  if (dane.some((host) => host.state === "active") && !mx.signed) {
    findings.push({
      id: "dane:unsigned-domain",
      severity: "improve",
      title: `The mail servers use DANE, but ${domain} is not signed with DNSSEC`,
      why: "Someone who can forge DNS answers can point MX at another server, so sign the domain too.",
    })
  }
  if (bimi.state === "failed") {
    findings.push({
      id: "bimi:failed",
      severity: "unknown",
      title: "The BIMI record could not be read",
    })
  }
  bimi.problems.forEach((problem, at) =>
    findings.push({
      id: `bimi:problem-${at}`,
      severity: "risk",
      title: problem,
      evidence: bimi.record ?? undefined,
    })
  )
  if (bimi.record && bimi.logo && (dmarc.policy === null || dmarc.policy === "none")) {
    findings.push({
      id: "bimi:policy",
      severity: "improve",
      title: "The BIMI logo is not shown until DMARC is at quarantine or reject",
    })
  }
  if (bimi.record && bimi.logo && !bimi.certificate) {
    findings.push({
      id: "bimi:certificate",
      severity: "info",
      title: "The BIMI logo has no certificate, so Gmail and Apple Mail do not show it",
    })
  }
  return findings
}

export function findingsOf(report: EmailReport): EmailFinding[] {
  if (report.outage) {
    return [
      {
        id: "mx:outage",
        severity: "broken",
        title: `The DNS of ${report.domain} is broken, and resolvers answer ${report.outage.status}`,
        evidence: report.outage.detail,
        why: "Mail to it cannot be delivered while this lasts. Wrong DNSSEC signatures and dead name servers are the usual causes.",
      },
    ]
  }
  if (report.mx.state === "no-domain") {
    return [
      {
        id: "mx:no-domain",
        severity: "broken",
        title: `${report.domain} does not exist in DNS`,
        why: "Check the spelling. If you expected it to exist, look at its registration.",
      },
    ]
  }
  const found = [
    ...dmarcFindings(report),
    ...spfFindings(report),
    ...dkimFindings(report),
    ...mxFindings(report),
    ...transportFindings(report),
  ].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity))
  // one corrected record covers every finding about it, so it is offered once
  const offered = new Set<string>()
  return found.map((finding) => {
    if (!finding.record) return finding
    const { name, value } = finding.record
    if (!offered.has(name)) {
      offered.add(name)
      return finding
    }
    const repeat = found.find((entry) => entry.record?.name === name)?.record?.value === value
    return repeat ? { ...finding, record: undefined } : finding
  })
}

// every record that was read, the way a zone file would show it
export function zoneText(report: EmailReport): string {
  const { domain, mx, spf, dkim, dmarc, mtaSts, tlsReporting, dane, bimi } = report
  const txt = (name: string, value: string) => `${name}. TXT "${value}"`
  const lines = [
    ...mx.hosts.map((host) => `${domain}. MX ${host.preference} ${host.host}.`),
    ...(mx.state === "null" ? [`${domain}. MX 0 .`] : []),
    ...spf.records.map((record) => txt(domain, record)),
    ...dmarc.steps.flatMap((step) =>
      step.record ? [txt(`_dmarc.${step.domain}`, step.record.raw)] : []
    ),
    ...dkim.keys.map((key) => txt(`${key.selector}._domainkey.${domain}`, key.record)),
    ...(dkim.wildcard ? [txt(`*._domainkey.${domain}`, dkim.wildcard.record)] : []),
    ...(mtaSts.record ? [txt(`_mta-sts.${domain}`, mtaSts.record)] : []),
    ...(tlsReporting.record ? [txt(`_smtp._tls.${domain}`, tlsReporting.record)] : []),
    ...dane.flatMap((host) =>
      host.records.map((record) => `_25._tcp.${host.host}. TLSA ${record}`)
    ),
    ...(bimi.record ? [txt(`default._bimi.${bimi.domain}`, bimi.record)] : []),
  ]
  return lines.join("\n")
}
