import type { Finding } from "@/lib/findings"
import { formatDelay } from "@/lib/mail-delay"
import type { AuthLine, MailReport } from "@/lib/email-headers"
import {
  brandIn,
  imitationOf,
  isFreeMail,
  isPublicName,
  orgDomain,
  sameOrg,
} from "@/lib/mail-names"
import { unicodeHost } from "@/lib/punycode"

export interface Verdict {
  state: "confirmed" | "failed" | "unconfirmed" | "unknown"
  sentence: string
  // what the answer does and does not prove
  note: string
}

const passed = (line: AuthLine) => line.result === "pass" && line.aligned === true

const list = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`

export function readVerdict(report: MailReport): Verdict {
  const { auth } = report
  const domain = report.from[0]?.domain
  if (!domain) {
    return {
      state: "unknown",
      sentence: "There is no usable From address, so there is no sender to check.",
      note: "Paste the full headers, including the From line.",
    }
  }
  const forDomain = auth.dmarc.domain === null || orgDomain(auth.dmarc.domain) === orgDomain(domain)
  const dmarcPassed = forDomain && /^(?:bestguess)?pass$/.test(auth.dmarc.result ?? "")
  const proof = [
    passed(auth.spf) && "SPF",
    auth.dkim.some(passed) && "DKIM",
    forDomain && auth.dmarc.result === "pass" && "DMARC",
  ].filter((name): name is string => Boolean(name))

  if (!isPublicName(domain)) {
    return {
      state: "unconfirmed",
      sentence: `Nothing proves who sent this: ${domain} is not a name that can exist on the public internet.`,
      note: "SPF, DKIM and DMARC have nothing to check. Mail from inside a network can look like this too.",
    }
  }
  const spfFailed = auth.spf.aligned === true && /^(?:hard)?fail$/.test(auth.spf.result ?? "")
  if (auth.dmarc.result === "fail" || (spfFailed && !dmarcPassed && proof.length === 0)) {
    const what =
      auth.dmarc.result === "fail"
        ? `the message failed DMARC for ${domain}`
        : `${domain} does not allow this server to send for it, and no other check passed`
    return {
      state: "failed",
      sentence: `The sender does not check out: ${what}, so anyone could have written that From address.`,
      note: auth.arc
        ? `It came through ${list(auth.arc.sealers)}, and relays can break these checks for honest mail.`
        : "Forwarding can break these checks for honest mail. Confirm with the sender some other way.",
    }
  }
  const senders = [...new Set(report.from.map((box) => box.domain ?? box.address))]
  if (senders.length > 1) {
    return {
      state: "unconfirmed",
      sentence: `From names ${senders.length} senders, ${list(senders.slice(0, 3))}${senders.length > 3 ? " among them" : ""}, and the checks can only speak for one of them.`,
      note: "Honest mail names one. Mail programs may show either, so trust neither.",
    }
  }
  if (dmarcPassed || proof.length > 0) {
    return {
      state: "confirmed",
      sentence: `The sender checks out as ${domain}: ${list(proof.length ? proof : ["SPF or DKIM"])} passed for it.`,
      note: isFreeMail(domain)
        ? `Anyone can open a ${domain} mailbox, so this says little about who is writing.`
        : "That proves the domain, not the person writing or what they want.",
    }
  }
  if ([auth.spf, ...auth.dkim, auth.dmarc].some((line) => line.result !== null)) {
    const reasons = [
      auth.dmarc.result === "pass" && `DMARC passed only for ${auth.dmarc.domain}`,
      spfReason(auth.spf),
      dkimReason(auth.dkim[0]),
    ].filter((reason): reason is string => Boolean(reason))
    return {
      state: "unconfirmed",
      sentence: `Nothing proves this came from ${domain}: ${list(reasons.length ? reasons : ["SPF and DKIM were not recorded"])}.`,
      note: "The From address could be real or made up. These headers cannot settle it.",
    }
  }
  return {
    state: "unknown",
    sentence: `Cannot tell whether ${domain} sent this: there is no check result from the receiving mail system.`,
    note:
      auth.reports.length === 0
        ? "Copy the headers from the mailbox the message arrived in, not from a sent copy or a forward."
        : report.route.hops.length === 0
          ? "Without the Received lines, nothing shows who wrote the results in these headers. Paste all of them."
          : "The results in these headers were written by the sending side, so they prove nothing.",
  }
}

function spfReason({ result, domain, aligned }: AuthLine): string | null {
  if (result === "pass") return `SPF passed only for ${domain ?? "another name"}`
  if (result === "none") return "there is no SPF record"
  if (result === "neutral") return "SPF makes no claim"
  if (result === "temperror") return "SPF could not be checked"
  if (result === "permerror") return "the SPF record cannot be read"
  if (result === null) return null
  if (!/^(?:hard|soft)?fail$/.test(result)) return "SPF gave no clear answer"
  const what = result === "softfail" ? "SPF soft failed" : "SPF failed"
  return aligned === false && domain ? `${what} for ${domain}` : what
}

function dkimReason({ result, domain }: AuthLine): string | null {
  if (result === "pass") return `the message is signed only by ${domain ?? "another name"}`
  if (result === "none") return "the message is not signed"
  if (result === null) return null
  if (/^(?:hard)?fail$/.test(result)) return "DKIM failed"
  if (result === "policy") return "the receiver does not accept the DKIM signature"
  return "the DKIM signature could not be checked"
}

// ---- what filters on the way concluded

export interface FilterNote {
  label: string
  value: string
  meaning: string
  // worth a warning rather than a line in a table
  bad: boolean
}

const FILTER_RESULT: Record<string, string> = {
  BLK: "blocked by the reader's own block list",
  NSPM: "not spam",
  SFE: "let through by the reader's own safe list",
  SKA: "let through by an allow list in the policy",
  SKB: "matched a block list in the policy",
  SKI: "not filtered: an allowed IP address or internal mail",
  SKN: "marked as not spam before filtering",
  SKQ: "released from quarantine",
  SKS: "marked as spam before filtering",
  SPM: "spam",
}

const CATEGORY: Record<string, string> = {
  AMP: "malware",
  BIMP: "brand impersonation",
  BULK: "bulk mail",
  DIMP: "domain impersonation",
  FTBP: "blocked attachment type",
  GIMP: "impersonation of a usual contact",
  HPHSH: "phishing, high confidence",
  HPHISH: "phishing, high confidence",
  HSPM: "spam, high confidence",
  INTOS: "phishing from inside the organisation",
  MALW: "malware",
  NONE: "nothing found",
  OSPM: "outbound spam",
  PHSH: "phishing",
  SAP: "malicious attachment",
  SPM: "spam",
  SPOOF: "spoofed sender",
  UIMP: "impersonation of a protected person",
}

function spamLevel(level: number): string {
  if (level < 0) return "filtering skipped by a safe sender or a rule"
  if (level < 5) return "not spam"
  return level < 7 ? "spam" : "spam, high confidence"
}

function compositeReason(code: string): string {
  if (code === "000")
    return "failed, and the domain asks for such mail to be quarantined or rejected"
  if (code === "001") return "failed, though the domain publishes no usable policy"
  if (code === "002") return "a rule forbids this sender and domain together"
  if (code === "010") return "failure of a domain your organisation owns"
  if (code.startsWith("1")) return "passed"
  if (code.startsWith("2")) return "passed on weaker evidence"
  if (code.startsWith("3")) return "not checked"
  if (code.startsWith("4") || code.startsWith("9")) return "check bypassed"
  if (code === "501" || code === "502") return "a valid bounce message, so DMARC was not enforced"
  if (code === "601") return "implicit failure of a domain your organisation owns"
  if (code.startsWith("6")) return "failed on weaker evidence"
  if (code.startsWith("7")) return "passed on the history of this sending system"
  return "reason not documented"
}

export function readFilters(report: MailReport): FilterNote[] {
  const { fields } = report.headers
  const value = (name: string) =>
    fields.find((field) => field.name.toLowerCase() === name.toLowerCase())?.value
  const notes: FilterNote[] = []
  const add = (label: string, text: string, meaning: string, bad = false) =>
    notes.push({ label, value: text, meaning, bad })

  const microsoft = value("X-Forefront-Antispam-Report") ?? ""
  const tag = (name: string) =>
    new RegExp(`(?:^|;)\\s*${name}:([^;]*)`, "i").exec(microsoft)?.[1].trim() || undefined
  const level = tag("SCL") ?? value("X-MS-Exchange-Organization-SCL")
  if (level && /^-?\d+$/.test(level)) {
    add("Microsoft spam level", level, spamLevel(Number(level)), Number(level) >= 5)
  }
  const result = tag("SFV")
  if (result) {
    const bad = ["SPM", "SKS", "SKB", "BLK"].includes(result)
    add("Microsoft filter result", result, FILTER_RESULT[result] ?? "code not documented", bad)
  }
  const category = tag("CAT")
  if (category) {
    const bad = !["NONE", "BULK"].includes(category)
    add("Microsoft category", category, CATEGORY[category] ?? "code not documented", bad)
  }
  const bulk = /BCL:(\d)/i.exec(value("X-Microsoft-Antispam") ?? "")?.[1]
  if (bulk && bulk !== "0") {
    const level = Number(bulk)
    const meaning =
      level < 4
        ? "bulk sender, few complaints"
        : level < 8
          ? "bulk sender, some complaints"
          : "bulk sender, many complaints"
    add("Microsoft bulk level", bulk, meaning, level >= 8)
  }
  const composite = report.auth.reports
    .filter((item) => item.trusted)
    .flatMap((item) => item.results)
    .find((item) => item.method === "compauth")
  if (composite) {
    const code = composite.props.reason ?? composite.reason ?? ""
    const text = `${composite.result}${code ? ` (${code})` : ""}`
    add(
      "Microsoft combined check",
      text,
      code ? compositeReason(code) : "",
      composite.result === "fail"
    )
  }
  const country = tag("CTRY")
  if (country) add("Country of the sending address", country, "as located by Microsoft")

  const status = value("X-Spam-Status")
  const score =
    /score=(-?[\d.]+)/i.exec(status ?? "")?.[1] ??
    /^-?[\d.]+/.exec(value("X-Spam-Score") ?? "")?.[0]
  if (status || score) {
    const needed = /required=(-?[\d.]+)/i.exec(status ?? "")?.[1]
    const spam = /^\s*yes/i.test(status ?? "")
    const meaning = status
      ? `${spam ? "spam" : "not spam"}${needed ? `, the limit was ${needed}` : ""}`
      : "higher means more like spam, and the limit was not recorded"
    add("SpamAssassin style score", score ?? (spam ? "Yes" : "No"), meaning, spam)
  }
  return notes
}

// ---- signals

const DAY = 86_400_000
const ONCE = ["From", "To", "Subject", "Date", "Message-ID", "Reply-To"]

const checkFinding = (line: AuthLine, id: string): Finding | null => {
  const source = line.server ?? undefined
  const about = line.domain ? ` for ${line.domain}` : ""
  const base = { id, why: line.detail, source }
  switch (line.result) {
    case null:
      return null
    case "pass":
      return line.method !== "DMARC" && line.aligned === false
        ? { ...base, severity: "info", title: `${line.method} passed${about}, not for From` }
        : { ...base, severity: "ok", title: `${line.method} passed${about}` }
    case "bestguesspass":
      return { ...base, severity: "ok", title: `Would pass DMARC${about}, which has no policy` }
    case "fail":
    case "hardfail":
      return { ...base, severity: "broken", title: `${line.method} failed${about}` }
    case "softfail":
      return { ...base, severity: "risk", title: `SPF soft fail${about}` }
    case "none":
    case "neutral":
      return { ...base, severity: "info", title: `${line.method} proves nothing${about}` }
    default:
      return { ...base, severity: "unknown", title: `${line.method}: ${line.result}${about}` }
  }
}

export function readSignals(report: MailReport): Finding[] {
  const { auth, headers } = report
  const findings: Finding[] = []
  const from = report.from[0]
  const domain = from?.domain ?? null
  const confirmed = readVerdict(report).state === "confirmed"
  const add = (finding: Finding | null) => {
    if (finding) findings.push(finding)
  }

  const checks = [auth.spf, ...auth.dkim.slice(0, 6), auth.dmarc]
  checks.forEach((line, index) => add(checkFinding(line, `check-${index}`)))
  if (checks.every((line) => line.result === null)) {
    add({
      id: "no-checks",
      severity: "unknown",
      title: "No SPF, DKIM or DMARC result from the receiving side",
      why: "This tool reads what your mail system recorded. It does not ask DNS or check signatures itself.",
    })
  }
  const ignored = auth.reports.filter((item) => !item.trusted)
  if (ignored.length > 0) {
    add({
      id: "ignored-results",
      severity: "info",
      title: `${ignored.length === 1 ? "One set" : `${ignored.length} sets`} of check results ignored`,
      evidence: ignored.map((item) => item.server ?? item.field).join(", "),
      why:
        report.route.hops.length === 0
          ? "Without the Received lines, nothing shows whether your mail system or the sender wrote them."
          : "They sit below the line where your mail system took over, so the sending side could have written them.",
    })
  }

  if (report.from.length > 1) {
    add({
      id: "many-from",
      severity: "risk",
      title: "From lists more than one address",
      evidence: report.from.map((box) => box.address).join(", "),
      why: "Mail programs show only one of them, and checks may have looked at the other.",
    })
  }
  if (!from) add({ id: "no-from", severity: "broken", title: "There is no From header" })
  for (const name of ONCE) {
    const count = headers.fields.filter((f) => f.name.toLowerCase() === name.toLowerCase()).length
    if (count > 1) {
      add({
        id: `twice-${name}`,
        severity: "risk",
        title: `${name} appears ${count} times`,
        why: "A message may carry it once. Two copies let a filter read one and the reader see the other.",
      })
    }
  }

  if (from && domain) {
    addNameSignals(report, domain, add)
    for (const reply of report.replyTo) {
      if (!reply.domain || sameOrg(reply.domain, domain)) continue
      const free = isFreeMail(reply.domain)
      add({
        id: `reply-${reply.address}`,
        severity: free || !confirmed ? "risk" : "info",
        title: `Replies go to ${reply.domain}, not ${domain}`,
        evidence: reply.address,
        why: free
          ? "A company address that sends replies to a free mailbox is a common fraud pattern."
          : "Normal for ticket systems and newsletters. Check the address before answering with anything private.",
      })
    }
    const bounce = report.returnPath?.domain
    if (bounce && orgDomain(bounce) !== orgDomain(domain) && auth.spf.domain !== bounce) {
      add({
        id: "return-path",
        severity: confirmed ? "info" : "risk",
        title: `Bounces go to ${bounce}, not ${domain}`,
        evidence: report.returnPath!.address,
        why: "Services that send for others do this. On its own it proves nothing either way.",
      })
    }
  }

  if (!report.messageId) {
    add({
      id: "no-message-id",
      severity: "risk",
      title: "There is no Message-ID",
      why: "Nearly every mail program adds one. Scripts that send spam often do not.",
    })
  }
  addDateSignals(report, add)
  addRouteSignals(report, add)

  auth.signatures.forEach((signature, index) => {
    const at = { evidence: `d=${signature.domain}; s=${signature.selector ?? ""}` }
    if (!signature.signsFrom) {
      add({
        ...at,
        id: `dkim-from-${index}`,
        severity: "risk",
        title: "A DKIM signature does not cover From",
      })
    }
    if (signature.partial) {
      add({
        ...at,
        id: `dkim-length-${index}`,
        severity: "risk",
        title: "A DKIM signature covers only the start of the body",
        why: "Text can be added below the signed part and the signature still passes.",
      })
    }
    if (signature.algorithm === "rsa-sha1") {
      add({
        ...at,
        id: `dkim-sha1-${index}`,
        severity: "info",
        title: "A DKIM signature uses SHA-1",
        why: "RFC 8301 retired it, and receivers may ignore the signature.",
      })
    }
  })

  const flagged = readFilters(report).filter((item) => item.bad)
  const main = flagged.find((item) => item.label === "Microsoft category") ?? flagged[0]
  if (main) {
    add({
      id: "filter",
      severity: "risk",
      title: `The receiving filter flagged it: ${main.meaning}`,
      evidence: flagged.map((item) => `${item.label}: ${item.value}`).join(", "),
    })
  }
  if (headers.repaired > 0) {
    add({
      id: "repaired",
      severity: "info",
      title: `${headers.repaired} ${headers.repaired === 1 ? "line" : "lines"} had lost the indent and joined the field above`,
      why: "Copying from some programs drops it. Compare with the original if something looks odd.",
    })
  }
  return findings
}

type Add = (finding: Finding | null) => void

function addNameSignals(report: MailReport, domain: string, add: Add) {
  const from = report.from[0]
  const shown = /[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/.exec(from.name)
  const site =
    shown?.[1] ?? /\b((?:[\w-]+\.)+(?:com|net|org|gov|co|io|bank|info|biz))\b/i.exec(from.name)?.[1]
  if (site && !sameOrg(site, domain)) {
    add({
      id: "display-name",
      severity: "risk",
      title: `The name shows ${site}, but the address is at ${domain}`,
      evidence: `${from.name} <${from.address}>`,
      why: "Many mail programs show only the name, so the reader never sees the real address.",
    })
  }
  const brand = site ? null : brandIn(from.name, domain)
  if (brand) {
    add({
      id: "display-brand",
      severity: "risk",
      title: `The name mentions ${brand}, but the address is at ${domain}`,
      evidence: `${from.name} <${from.address}>`,
      why: "Anyone can write any name. The part after the @ says who runs the mailbox.",
    })
  }
  const imitation = imitationOf(domain, report.recipients)
  if (imitation) {
    add({
      id: "imitation",
      severity: "risk",
      title: `${unicodeHost(domain)} resembles ${imitation.of}`,
      evidence: domain,
      why: `Compared by eye: ${imitation.how}. It is a separate domain with a separate owner.`,
    })
  }
  const readable = unicodeHost(domain)
  if (readable !== domain) {
    const latin = /[a-z]/i.test(readable.split(".").slice(0, -1).join(""))
    const other = /[^\x00-\u024f]/.test(readable)
    add({
      id: "punycode",
      severity: latin && other ? "risk" : "info",
      title:
        latin && other
          ? `${readable} mixes letters from different alphabets`
          : `The domain is written as ${readable}`,
      evidence: domain,
      why: "Letters from another alphabet can look the same as Latin ones.",
    })
  }
}

function addDateSignals(report: MailReport, add: Add) {
  const { date, route } = report
  if (!date) {
    add({
      id: "no-date",
      severity: "risk",
      title: report.dateText ? "The Date header cannot be read" : "There is no Date header",
      evidence: report.dateText ?? undefined,
    })
    return
  }
  const first = route.hops.find((hop) => hop.date)?.date
  if (!first) return
  const gap = first.time - date.time
  if (Math.abs(gap) > DAY) {
    add({
      id: "date-gap",
      severity: "risk",
      title: `Date is ${formatDelay(Math.abs(gap))} ${gap > 0 ? "before" : "after"} the first server saw the message`,
      evidence: report.dateText ?? undefined,
      why: "The sender's own computer writes Date, and nothing checks it.",
    })
  }
}

function addRouteSignals(report: MailReport, add: Add) {
  const { route } = report
  const { hops } = route
  if (hops.length === 0) {
    add({
      id: "no-route",
      severity: "unknown",
      title: "There are no Received lines, so the route is unknown",
      why: "Mail that was delivered always has them. A sent copy or a draft does not.",
    })
    return
  }
  const handoff = hops[route.handoff]
  if (handoff && !handoff.tls) {
    add({
      id: "handoff-tls",
      severity: "info",
      title: "No TLS was recorded when the message reached your mail system",
      evidence: handoff.protocol ?? undefined,
      why: "It may have crossed the internet unencrypted, though some servers do not write it down.",
    })
  }
  const skewed = hops.flatMap((hop, index) => (hop.delay !== null && hop.delay < 0 ? [index] : []))
  if (skewed.length > 0) {
    const worst = Math.min(...skewed.map((index) => hops[index].delay!))
    add({
      id: "skew",
      severity: "info",
      title: `Clock skew: hop ${list(skewed.map((index) => String(index + 1)))} ${skewed.length === 1 ? "is" : "are"} stamped before the hop it came from`,
      evidence: `up to ${formatDelay(-worst)} early`,
      why: "The message did not travel back in time: one of the two clocks is wrong, so nearby delays are off by as much.",
    })
  }
  const unproven = hops.filter((hop) => hop.trust === "unproven").length
  if (unproven > 0) {
    add({
      id: "unproven",
      severity: "info",
      title: `${unproven} Received ${unproven === 1 ? "line" : "lines"} cannot be tied to the next hop`,
      why: "Internal relays look like this, and so do invented routes.",
    })
  }
}
