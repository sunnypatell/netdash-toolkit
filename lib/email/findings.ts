import type { Finding, Severity } from "@/lib/findings"
import { SEVERITY_ORDER } from "@/lib/findings"
import { NetError, describeNetError } from "@/lib/net/request"
import { keyUnder, noKeyReason, type DkimKey, type DkimReport } from "./dkim"
import {
  LEGACY_TAGS,
  isBadChoice,
  isDmarc,
  meantAddresses,
  meantTags,
  type DmarcReport,
  type Policy,
} from "./dmarc"
import { mxProviders } from "./mx"
import { SPF_SERVICES } from "./providers"
import type { EmailReport } from "./report"
import {
  SPF_LOOKUP_LIMIT,
  SPF_VOID_LIMIT,
  SPF_WIDE,
  isMinimum,
  isSpf,
  lookupCount,
  openTerms,
  sentOver,
  spfTerms,
  starvedText,
  type SpfReach,
  type SpfReport,
} from "./spf"
import { tagValue, withoutSpecial, writeTags, type Tag } from "./tags"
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

const isWide = ({ ipv4Count, open }: SpfReach) => !open && ipv4Count > SPF_WIDE

// who gets in when the record is open to one kind of address only
const over = ({ openOver }: SpfReach) => (openOver ? ` over ${openOver}` : "")

// as their guidelines for senders said in december 2026
const EVERY_SENDER =
  "Gmail and Yahoo want SPF or DKIM from every sender, and both from anyone who sends in bulk."
const BULK_DMARC =
  "Gmail, Yahoo and Outlook.com require a working DMARC record from anyone who sends in bulk, and can put mail in spam or refuse it without one."

const isSender = ({ name, qualifier }: ReturnType<typeof spfTerms>[number]) =>
  name !== "all" && name !== "exp" && qualifier !== "-"

const namesSender = (records: readonly string[]) =>
  records.some((record) => spfTerms(record).some(isSender))

// too many lookups fail only the mail that is not matched before the limit
const isOnlyLong = ({ state, lookups, errors }: SpfReport) =>
  state === "permerror" && lookups > SPF_LOOKUP_LIMIT && errors.length === 1

// the term where receivers give up, when servers listed before it still pass
const brokenAt = ({ passes, stop }: SpfReach) => (passes ? stop : null)

// senders receivers skip, unless another term lets everyone in anyway
const lostSenders = ({ spf, spfFix }: EmailReport) =>
  spf.open === null || spf.openOver === "IPv6" ? (spfFix?.lost ?? []) : []

// every key in use, the wildcard among them
const liveKeys = ({ keys, wildcard }: DkimReport): DkimKey[] =>
  [...keys, ...(wildcard ? [wildcard] : [])].filter((key) => !key.revoked)

const isSound = ({ revoked, problems, others }: DkimKey) =>
  !revoked && problems.length === 0 && others.length === 0
// a good key with other text beside it, so receivers can miss it
const isCrowded = ({ problems, others }: DkimKey) => problems.length === 0 && others.length > 0

// a selector the visitor named, so the key that matters was not read
const unreadSelector = ({ named, unanswered }: DkimReport) =>
  named.find((selector) => unanswered.includes(selector))

// any sign of mail, and a lookup that failed counts as one, so no live domain is told to lock up
export function sendsMail({ mx, spf, dkim }: EmailReport): boolean {
  // a domain that says twice that it is silent has only left the selector behind
  const closed =
    mx.state === "null" && spf.state === "valid" && spf.all === "-" && dkim.unanswered.length === 0
  return (
    namesSender(spf.records) ||
    // text that is not read as spf still says that somebody meant to send
    spf.strays.some((text) => !/spf1\W*all\W*$/i.test(text)) ||
    [mx.state, spf.state].includes("failed") ||
    mx.state === "ok" ||
    liveKeys(dkim).length > 0 ||
    (!closed && (dkim.broken.length > 0 || dkim.hidden === "yes")) ||
    unreadSelector(dkim) !== undefined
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
  if (spf.open) {
    return {
      answer: "yes",
      reason: `SPF contains ${spf.open}, so every server${spf.openOver ? ` that sends${over(spf)}` : ""} passes as ${domain} and DMARC cannot catch it.`,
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
  if (isWide(spf)) {
    return {
      answer: "partly",
      reason: `Receivers that check DMARC refuse fakes, except from the ${count(spf.ipv4Count)} IPv4 addresses that SPF lets send as ${domain}. Strangers can hold some of them.`,
    }
  }
  return {
    answer: "no",
    reason: `Receivers that check DMARC refuse mail that only claims to be from ${domain}.`,
  }
}

interface Fault {
  text: string
  // only some of the servers fail, the others still pass
  partial?: boolean
}

function spfFault(report: EmailReport): Fault | null {
  const { domain, spf } = report
  if (spf.state === "none") return { text: `${domain} has no SPF record` }
  if (spf.open) return { text: `the SPF record lets every server send${over(spf)}` }
  const stop = brokenAt(spf)
  if (stop !== null) {
    const text = isOnlyLong(spf)
      ? `the SPF record needs ${lookupCount(spf)} DNS lookups and receivers stop at ${SPF_LOOKUP_LIMIT}, so the servers listed last fail`
      : `receivers give up on the SPF record at ${stop}, so servers not listed before that fail`
    return { text, partial: true }
  }
  if (spf.state === "permerror") return { text: "the SPF record is broken" }
  if (!spf.passes) return { text: "the SPF record names no server that may send" }
  const skipped = lostSenders(report).join(" and ")
  if (skipped) {
    return {
      text: `receivers skip ${skipped} in the SPF record, so those servers fail`,
      partial: true,
    }
  }
  if (!spf.starved) return null
  return {
    text: `${starvedText(spf.starved)}, so servers that the SPF record lists after them can fail`,
    partial: true,
  }
}

// mail is signed under one selector, so a sound key under another does not help it
function namedFault(dkim: DkimReport): string | null {
  const selector = dkim.named.find((entry) => {
    if (dkim.unanswered.includes(entry)) return false
    const key = keyUnder(dkim, entry)
    return !key || !isSound(key)
  })
  if (selector === undefined) return null
  const key = keyUnder(dkim, selector)
  return key && !key.revoked && isCrowded(key)
    ? `mail signed with the DKIM selector ${selector} can fail, because there is more than one record under it`
    : `mail signed with the DKIM selector ${selector} fails, because there is no working key under it`
}

function dkimFault({ dkim }: EmailReport): string | null {
  const named = namedFault(dkim)
  if (named) return named
  if (dkim.hidden === "no") return "there is no DKIM key"
  const live = liveKeys(dkim)
  if (live.length === 0 || live.some(isSound) || unreadSelector(dkim) !== undefined) return null
  return `${live.length === 1 ? "the DKIM key" : "the DKIM keys"} found ${faultOf(live)}`
}

const faultOf = (keys: readonly DkimKey[]) =>
  keys.length > 1
    ? "are broken"
    : isCrowded(keys[0])
      ? "shares its name with another record, and receivers expect one"
      : "is broken"

// the selectors under which mail fails, whatever the others hold
function weakSelectors(dkim: DkimReport): string {
  const names = (entries: readonly { selector: string }[]) =>
    entries
      .map(({ selector }) =>
        selector === "*"
          ? "a DKIM selector that only the wildcard covers"
          : `the DKIM selector ${selector}`
      )
      .join(" or ")
  const live = liveKeys(dkim)
  const dead = [...dkim.broken, ...live.filter(({ problems }) => problems.length > 0)]
  const crowded = live.filter(isCrowded)
  return [
    dead.length > 0
      ? ` Mail signed with ${names(dead)} fails, because there is no working key under it.`
      : "",
    crowded.length > 0
      ? ` Mail signed with ${names(crowded)} can fail, because there is more than one record under it.`
      : "",
  ].join("")
}

// whether the domain's own mail lands in spam because of what is published here
export function spamReason(report: EmailReport): string {
  const { domain, spf, dkim, dmarc } = report
  const unread = (what: string) =>
    `${what} did not answer, so run the check again to see whether the records are a reason.`
  if (spf.state === "failed") return unread("The SPF lookup")
  const unlisted = spfFault(report)
  const unsigned = dkimFault(report)
  if (!sendsMail(report)) {
    if (spf.state === "valid" && (spf.all === "-" || spf.all === "~")) {
      return `The records say that ${domain} sends no mail, so receivers can put mail from it in spam or refuse it. If it does send mail, change them first.`
    }
    const missing = [unlisted?.text, unsigned].filter(Boolean).join(", and ")
    return `Nothing in DNS shows that ${domain} sends mail: ${missing}. If it does send mail, that is a likely reason, so fix it first.`
  }
  if (unlisted && unsigned) {
    return `The records are a likely reason: ${unlisted.text}, and ${unsigned}. Gmail and Yahoo want at least one of the two in working order from every sender. Fix that first.`
  }
  if (unlisted) {
    return unlisted.partial
      ? `The records can be part of it: ${unlisted.text} unless DKIM vouches for their mail. Fix that first.`
      : `The records can be part of it: ${unlisted.text}, so only a DKIM signature can vouch for mail from ${domain}. Fix that first.`
  }
  // dns does not list selectors, so a stale key is no sign that the one in use is missing
  const named = namedFault(dkim) !== null
  const live = liveKeys(dkim)
  const stale = !named && live.length > 0 && !live.some(({ selector }) => selector === "*")
  if (unsigned && !stale) {
    return `The records can be part of it: ${unsigned}, so only SPF vouches for ${named ? "that mail" : `mail from ${domain}`}, and SPF stops working when mail is forwarded. Fix that first.`
  }
  const selector = unreadSelector(dkim)
  if (selector !== undefined) return unread(`The lookup of the DKIM selector ${selector}`)
  if (live.length === 0 && dkim.unanswered.length > 0) {
    return unread(`${dkim.unanswered.length} of ${dkim.tried} DKIM selectors`)
  }
  if (spf.unanswered.length > 0) {
    return unread(`${spf.unanswered[0]}, which the SPF record depends on,`)
  }
  if (unsigned) {
    const found =
      live.length === 1
        ? `The only DKIM key found, under ${live[0].selector}, ${faultOf(live)}`
        : `The DKIM keys found ${faultOf(live)}`
    return `SPF is in order. ${found}. Your mail may be signed with another one: look for s= in the DKIM-Signature header of a message, and check that selector here.`
  }
  const except = weakSelectors(dkim)
  if (live.length === 0) {
    return `SPF is in order, but DNS does not show whether mail from ${domain} is signed with DKIM. The headers of a message do.${except}`
  }
  if (!dmarc.record && !dmarc.failed) {
    return `The records are unlikely to be the reason unless ${domain} sends in bulk: SPF and DKIM are in place, but Gmail, Yahoo and Outlook.com also want a working DMARC record from bulk senders.${except}`
  }
  const outcome = {
    none: "",
    quarantine: ", and the DMARC policy asks receivers to put it in spam",
    reject: ", and the DMARC policy asks receivers to refuse it",
  }[dmarc.policy ?? "none"]
  return `The records are probably not the reason: SPF${dmarc.failed ? " and DKIM" : ", DKIM and DMARC"} are in place.${except} Mail that SPF does not cover and DKIM does not sign still fails${outcome}.`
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

  const stop = brokenAt(spf)
  const lookups = `${spf.atLeast ? "At least " : ""}${spf.lookups} of ${SPF_LOOKUP_LIMIT} lookups`
  const spfText = spf.open
    ? `Lets every server send${over(spf)}`
    : {
        none: "Not set up",
        failed: "No answer",
        permerror:
          stop === null
            ? "Broken, receivers ignore it"
            : isOnlyLong(spf)
              ? `${lookups}, the last servers fail`
              : `Works only up to ${stop}`,
        valid: `${lookups}, ${spf.all ? `${spf.all}all` : "no all"}`,
      }[spf.state]

  const live = dkim.keys.filter((key) => !key.revoked)
  const some = (entries: readonly { selector: string }[]) =>
    `${entries
      .slice(0, 3)
      .map(({ selector }) => selector)
      .join(", ")}${entries.length > 3 ? " and more" : ""}`
  const dkimText =
    live.length > 0
      ? `${plural(live.length, live.some(isCrowded) ? "selector" : "key")}: ${some(live)}`
      : dkim.wildcard && !dkim.wildcard.revoked
        ? "One key for every selector"
        : dkim.wildcard && !sendsMail(report)
          ? "Every key is revoked, on purpose"
          : dkim.hidden === "no"
            ? "Not set up"
            : dkim.unanswered.length === dkim.tried
              ? "No answer"
              : dkim.broken.length > 0
                ? `No working key: ${some(dkim.broken)}`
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
    ? `${domain} ${mx.state === "null" ? "takes no mail" : "has no mail server in DNS"}, so put in an address you read somewhere else.`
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
  const addressesOf = (tags: readonly Tag[], name: string) =>
    meantAddresses(tags.filter((tag) => tag.name === name).map((tag) => tag.value))
  if (!dmarc.record) {
    if (silent) return { ...base, value: "v=DMARC1; p=reject" }
    // a broken record still says who should get the reports
    const [{ record: broken, strays }] = dmarc.steps
    const rua = addressesOf(meantTags(broken?.raw ?? strays[0] ?? ""), "rua")
    return rua
      ? { ...base, value: `v=DMARC1; p=none; rua=${rua}` }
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
  const meant = meantTags(record.raw)
  let tags = meant.flatMap(({ name, value }): Tag[] => {
    // receivers use the default for a value they do not know
    if (seen.has(name) || isBadChoice({ name, value })) return []
    seen.add(name)
    // sp only needs saying when it differs from p
    if (name === "sp") return sp && (sp !== p || sp === written(name)) ? [{ name, value: sp }] : []
    if (name === "np") return np ? [{ name, value: np }] : []
    if (name !== "rua" && name !== "ruf") return [{ name, value }]
    const addresses = addressesOf(meant, name)
    return addresses ? [{ name, value: addresses }] : []
  })
  tags = setTag(tags, "p", p)
  const unread = !silent && tagValue(tags, "rua") === undefined
  if (unread) tags = setTag(tags, "rua", `mailto:${mailbox}`)
  return { ...base, value: writeTags(tags), note: unread ? note : undefined }
}

// the terms a warning says receivers do not read
const unreadTerms = (warning: string) =>
  /^(.+?) (?:comes after all|is skipped|is ignored|holds a comma|needs a plain)/
    .exec(warning)?.[1]
    .toLowerCase()
    .split(" ") ?? []

function spfFindings(report: EmailReport): EmailFinding[] {
  const { domain, spf, spfFix, mx, dmarc } = report
  const findings: EmailFinding[] = []
  const add = (finding: EmailFinding) => findings.push({ ...finding, id: `spf:${finding.id}` })
  const record = (value: string | null, note?: string): RecordFix | undefined =>
    value ? { kind: "spf", name: domain, type: "TXT", value, domain, note } : undefined
  const active = sendsMail(report)
  const services = SPF_SERVICES.filter((service) => mxProviders(mx).includes(service.name))
  const senders = services.map((service) => `include:${service.spf}`)
  // without mail servers in dns nobody knows who sends
  const start =
    mx.state === "ok"
      ? ["v=spf1", ...(senders.length > 0 ? senders : ["mx"]), "~all"].join(" ")
      : null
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
    const [stray] = spf.strays
    const fault =
      stray && isSpf(withoutSpecial(stray).replace(/\s+/g, " "))
        ? "it has an extra or special space next to v=spf1"
        : "receivers do not read it as SPF"
    add({
      id: "none",
      severity: active ? "risk" : "improve",
      title: stray ? `There is text meant as SPF, but ${fault}` : `${domain} has no SPF record`,
      evidence: stray,
      why: active
        ? `Receivers cannot tell your servers from anyone else's, so your own mail can land in spam. ${EVERY_SENDER} ${start ? "This start covers the mail servers found in DNS: add every other service that sends for you." : "Publish one that names every service that sends for you."}`
        : "Nothing in DNS shows that this domain handles mail. If that is right, say that nobody may send as it.",
      record: record(active ? start : "v=spf1 -all"),
    })
    return findings
  }

  const lost = lostSenders(report)
  const {
    value = null,
    problem = null,
    restored = [],
    leftOut = [],
    last = [],
    unread = [],
  } = spfFix ?? {}
  // a record that names nobody would fail the domain's own mail
  const empty = active && value !== null && !namesSender([value])
  const notes = leftOut.map(({ raw, reason }) => `${raw} is left out, because ${reason}.`)
  if (unread.length > 0) {
    const [are, them, they] = unread.length > 1 ? ["are", "them", "they"] : ["is", "it", "it"]
    notes.push(
      `${unread.join(" and ")} ${are} left out, because receivers cannot read ${them}. If ${they} still ${unread.length > 1 ? "send" : "sends"} for you, add ${them} back in the right form.`
    )
  }
  if (empty) {
    notes.unshift(
      "First add every other service that sends for you. This covers only the mail servers found in DNS."
    )
  } else if (restored.length > 0) {
    notes.push(`Leave out ${restored.join(" or ")} if it no longer sends for you.`)
  }
  const late = last.join(", ").replace(/, ([^,]*)$/, " and $1")
  if (late && !empty) {
    notes.push(
      `This puts ${late} last, so that receivers find your other servers before they give up.`
    )
  }
  if (problem) notes.push(problem)
  const repaired = record(empty ? start : value, notes.join(" ") || undefined)
  const { open, stop, unbroken } = spf
  if (unbroken.open) {
    // the ending is fine when another term is what lets everyone in
    const ending = spf.all === "-" || spf.all === "~" ? null : "end the record with ~all or -all"
    const wide = openTerms(unbroken).filter((raw) => !/^\+?all$/i.test(raw))
    const advice = [wide.length > 0 ? `remove ${wide.join(" and ")}` : null, ending]
      .filter(Boolean)
      .join(" and ")
    add({
      id: "open",
      severity: open ? "broken" : "risk",
      title: open
        ? `SPF lets everyone send as ${domain}${over(spf)}`
        : `SPF would let everyone send as ${domain}${over(unbroken)} once it works again`,
      evidence: unbroken.open,
      why: `A forged message from any server${unbroken.openOver ? ` that sends${over(unbroken)}` : ""} ${open ? "passes" : "would pass"} SPF, and with it DMARC. To stop that, ${advice}.`,
      record: repaired,
    })
  }
  if (active && spf.state === "valid" && lost.length === 0 && !spf.passes) {
    const silent = spf.all === "-" || spf.all === "~" ? "leave it as it is" : "publish v=spf1 -all"
    add({
      id: "nobody",
      severity: "risk",
      title: `SPF names no server that may send as ${domain}`,
      evidence,
      why: `Mail from ${domain} does not pass SPF and can land in spam. Add every service that sends for you. If the domain sends no mail, ${silent}.`,
      record: repaired,
    })
  }
  const effect = open
    ? `Receivers do not get that far${spf.openOver ? ` for mail sent${over(spf)}` : ""}, because ${open} already lets everyone in.`
    : brokenAt(spf)
      ? `Receivers give up on the record at ${stop}. Servers found before that still pass. Mail from the others does not pass SPF and can land in spam.`
      : "Receivers treat the whole record as broken, so mail from your own servers stops passing SPF and can land in spam."
  spf.errors.forEach((error, at) => {
    const tooMany = error.startsWith("SPF needs")
    add({
      id: `error-${at}`,
      severity: open ? "risk" : "broken",
      title: error.includes("SPF") ? error : `SPF error: ${error}`,
      evidence: tooMany ? costliest(report) : at === 0 ? evidence : undefined,
      why: tooMany
        ? `${effect} Drop services you no longer use, or give one its own subdomain.`
        : effect,
      record: tooMany ? undefined : repaired,
    })
  })
  for (const name of spf.unanswered) {
    add({
      id: `unanswered-${name}`,
      severity: "unknown",
      title: `${name}, which the SPF record depends on, did not answer`,
      why: `The ${spf.atLeast ? "lookup count and the list of allowed servers are" : "list of allowed servers is"} a minimum.`,
    })
  }
  if (spf.starved) {
    const { family, terms } = spf.starved
    const each = terms.some(({ servers }) => servers.length > 0)
      ? ", and some count every mail server on its own"
      : ""
    const advice = late
      ? `Move ${late} to the end of the record, or list the addresses of their servers instead.`
      : "List the addresses of their servers instead, or drop the names you do not need."
    add({
      id: "starved",
      severity: "risk",
      title: `SPF can fail for your servers${sentOver(family)}`,
      evidence: terms
        .map(({ raw, servers, within, over }) => {
          const about = [
            ...servers,
            ...(within ? [`in ${within}`] : []),
            ...(over ? [`over ${over}`] : []),
          ].join(", ")
          return about ? `${raw} (${about})` : raw
        })
        .join(", "),
      why: `For ${family ? `a server that sends over ${family}` : "a server that they do not name"}, these lookups come back empty. Receivers should give up after ${SPF_VOID_LIMIT} of those${each}, so servers listed after them can fail. ${advice}`,
      record: repaired,
    })
  }
  spf.warnings.forEach((warning, at) => {
    const terms = unreadTerms(warning)
    const isLost = lost.some((raw) => terms.includes(raw.toLowerCase()))
    const why = isLost ? ["Mail from there does not pass SPF and can land in spam."] : []
    if (terms.length > 0 && !repaired) {
      why.push(
        ...leftOut
          .filter(({ raw }) => terms.includes(raw.toLowerCase()))
          .map(({ raw, reason }) => `Correcting ${raw} would not help: ${reason}.`),
        ...(problem ? [problem] : [])
      )
    }
    add({
      id: `warning-${at}`,
      severity: isLost ? "risk" : "improve",
      title: `SPF: ${warning}`,
      why: why.join(" ") || undefined,
      record: repaired,
    })
  })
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
      title: `SPF uses ${lookupCount(spf)} of ${SPF_LOOKUP_LIMIT} DNS lookups`,
      evidence: costliest(report),
      why: `Receivers stop at ${SPF_LOOKUP_LIMIT}. If you add another service, or one of these grows, mail from the servers listed last can fail.`,
    })
  }
  if (isWide(unbroken)) {
    add({
      id: "wide",
      severity: "risk",
      title: `SPF ${isWide(spf) ? "allows" : "would allow"} ${count(unbroken.ipv4Count)} IPv4 addresses`,
      why: "That is far more than any sender needs, so strangers can hold some of them.",
    })
  }
  return findings
}

const costliest = ({ spf }: EmailReport) =>
  spf.root.steps
    .filter((step) => step.lookups > 0)
    .sort((a, b) => b.lookups - a.lookups)
    .map((step) => `${step.term.raw} ${step.lookups}${isMinimum(step) ? " or more" : ""}`)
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
    const stray = dmarc.steps.find((step) => step.strays.length > 0)?.strays[0]
    const fault =
      stray && isDmarc(withoutSpecial(stray))
        ? "it has an extra or special space next to v=DMARC1"
        : "it does not start with v=DMARC1 and a semicolon"
    if (!double && !unusable) {
      add({
        id: "none",
        severity: "broken",
        title: stray
          ? `There is text meant as DMARC, but ${fault}`
          : `${domain} has no DMARC record`,
        evidence: stray,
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
  const live = liveKeys(dkim)
  const nameOf = ({ selector }: DkimKey) =>
    selector === "*" ? "Wildcard DKIM key" : `DKIM key ${selector}`
  for (const key of live) {
    for (const [at, problem] of key.problems.entries()) {
      add({
        id: `${key.selector}-problem-${at}`,
        severity: "broken",
        title: `${nameOf(key)}: ${problem}`,
        evidence: key.record,
        why: "Mail signed with it counts as unsigned, and can land in spam.",
      })
    }
    if (key.testing) {
      add({
        id: `${key.selector}-testing`,
        severity: "improve",
        title: `${nameOf(key)} is marked as testing with t=y`,
        why: "Receivers may treat signed mail as if it were unsigned. Remove the flag once signing works.",
      })
    }
  }
  const short = live.filter(
    ({ type, bits }) => type === "rsa" && bits !== null && bits >= 1024 && bits < 2048
  )
  if (short.length > 0) {
    const [first] = short
    add({
      id: "short",
      severity: "improve",
      title:
        short.length === 1
          ? `${nameOf(first)} has ${first.bits} bits`
          : `${short.length} DKIM keys are shorter than 2048 bits`,
      evidence:
        short.length === 1
          ? undefined
          : short.map(({ selector, bits }) => `${selector} ${bits}`).join(", "),
      why: "Signatures still pass, but 2048 bits is the size to use now. Create a new key under a new selector, then retire the old one.",
    })
  }
  for (const { selector, record, others } of live.filter(({ others }) => others.length > 0)) {
    add({
      id: `${selector}-crowded`,
      severity: "risk",
      title: `${selector === "*" ? "The wildcard for DKIM selectors" : `DKIM selector ${selector}`} has ${others.length + 1} records, and only one is allowed`,
      evidence: [record, ...others].join("\n"),
      why: "Receivers can read the wrong one or none at all, so mail signed with it can fail DKIM and land in spam. Keep only the record with the key that your mail server signs with.",
    })
  }
  for (const { selector, alias, texts } of dkim.broken) {
    if (texts.length > 0) {
      add({
        id: `${selector}-unreadable`,
        severity: "risk",
        title: `The record under the DKIM selector ${selector} is not a DKIM key`,
        evidence: texts.join("\n"),
        why: `${noKeyReason(texts[0])}. Mail signed with it fails DKIM and can land in spam. Copy the record again from your mail provider, or delete it if you no longer use it.`,
      })
      continue
    }
    add({
      id: `${selector}-dangling`,
      severity: "risk",
      title: `DKIM selector ${selector} points at a name with no key`,
      evidence: `${selector}._domainkey.${domain} CNAME ${alias}`,
      why: "Mail signed with it fails DKIM and can land in spam. If you left that provider, delete the record.",
    })
  }
  for (const { selector, alias, beside } of dkim.spare) {
    add({
      id: `${selector}-spare`,
      severity: "info",
      title: `DKIM selector ${selector} holds no key at the moment`,
      evidence: `${selector}._domainkey.${domain} CNAME ${alias}`,
      why: `The same provider holds a key for you under ${beside}, so this one is probably the spare for the next key change, as with Microsoft 365. Keep the record.`,
    })
  }
  for (const selector of dkim.absent) {
    add({
      id: `${selector}-absent`,
      severity: "risk",
      title: `There is no DKIM key under the selector ${selector}`,
      why: `No key is published at ${selector}._domainkey.${domain}. Check the s= value in a DKIM-Signature header.`,
    })
  }
  for (const selector of dkim.named) {
    const key = keyUnder(dkim, selector)
    if (!key?.revoked) continue
    add({
      id: `${selector}-revoked`,
      severity: "risk",
      title: `The DKIM key under the selector ${selector} is revoked`,
      evidence: key.record,
      why: "Its p= is empty, so mail signed with it fails DKIM and can land in spam. Sign with a selector that has a key.",
    })
  }
  if (live.length === 0 && sendsMail(report)) {
    if (dkim.hidden === "no") {
      add({
        id: "none",
        severity: "risk",
        title: `${domain} has no DKIM keys`,
        why: "Unsigned mail lands in spam more easily, and Gmail, Yahoo and Outlook.com require DKIM from anyone who sends in bulk. It also fails DMARC once it is forwarded, because forwarding breaks SPF. Turn DKIM on at your mail provider, it gives you the record.",
      })
    } else if (dkim.unanswered.length < dkim.tried) {
      add({
        id: "hidden",
        severity: "unknown",
        title:
          dkim.hidden === "yes" && dkim.unanswered.length === 0
            ? `There are names under _domainkey.${domain}, but none of the usual selectors holds a key`
            : "No DKIM key was found under the usual selectors",
        why: "DNS cannot list selectors. Open a message from this domain, copy the s= value of its DKIM-Signature header, and enter it as the selector. If there is no such header, the mail is unsigned and lands in spam more easily: turn DKIM on at your mail provider.",
      })
    }
  }
  // no name exists under _domainkey, so none of them holds a key either
  if (dkim.unanswered.length > 0 && dkim.hidden !== "no") {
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

function mxFindings({ domain, mx }: EmailReport): EmailFinding[] {
  const findings: EmailFinding[] = []
  const add = (finding: EmailFinding) => findings.push({ ...finding, id: `mx:${finding.id}` })
  if (mx.state === "failed") {
    add({ id: "failed", severity: "unknown", title: "The MX records could not be read" })
  }
  if (mx.state === "none" && mx.fallback === null) {
    add({
      id: "none",
      severity: "unknown",
      title: "There is no MX record, and the address of the domain could not be read",
      why: `Senders fall back to the address of ${domain}, so it may still take mail.`,
    })
  } else if (mx.state === "none") {
    add(
      mx.fallback?.length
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
    ...[...dkim.keys, ...(dkim.wildcard ? [dkim.wildcard] : [])].flatMap(
      ({ selector, record, others }) =>
        [record, ...others].map((text) => txt(`${selector}._domainkey.${domain}`, text))
    ),
    ...[...dkim.broken, ...dkim.spare.map((entry) => ({ ...entry, texts: [] }))].flatMap(
      ({ selector, alias, texts }) => {
        const name = `${selector}._domainkey.${domain}`
        return texts.length > 0
          ? texts.map((text) => txt(name, text))
          : [`${name}. CNAME ${alias}.`]
      }
    ),
    ...(mtaSts.record ? [txt(`_mta-sts.${domain}`, mtaSts.record)] : []),
    ...(tlsReporting.record ? [txt(`_smtp._tls.${domain}`, tlsReporting.record)] : []),
    ...dane.flatMap((host) =>
      host.records.map((record) => `_25._tcp.${host.host}. TLSA ${record}`)
    ),
    ...(bimi.record ? [txt(`default._bimi.${bimi.domain}`, bimi.record)] : []),
  ]
  return lines.join("\n")
}
