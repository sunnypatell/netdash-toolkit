import { ipv4ToInt, isValidIPv4, isValidIPv6, parsePrefixText } from "@/lib/network-utils"
import { bareName, type Ask } from "./dns"
import { serviceOfInclude } from "./providers"

// rfc 7208 section 4.6.4
export const SPF_LOOKUP_LIMIT = 10
export const SPF_VOID_LIMIT = 2
// a hostile tree must not turn one check into hundreds of queries
const MAX_RECORDS = 40

export type SpfQualifier = "+" | "-" | "~" | "?"

export interface SpfTerm {
  raw: string
  qualifier: SpfQualifier
  name: string
  // domain, address or range, without the a and mx prefix lengths
  value?: string
  cidr?: string
  modifier: boolean
}

const MECHANISMS = new Set(["all", "include", "a", "mx", "ptr", "ip4", "ip6", "exists"])
const QUERYING = new Set(["include", "a", "mx", "ptr", "exists", "redirect"])
const MISSPELLED: Record<string, string> = {
  ipv4: "ip4",
  ipv6: "ip6",
  ip: "ip4",
  includes: "include",
  inlcude: "include",
  exist: "exists",
}

export const isSpf = (text: string) => /^v=spf1(?: |$)/i.test(text)
// meant as spf, but receivers will not read it as spf
export const looksLikeSpf = (text: string) => !isSpf(text) && /^\W*(?:v\s*=\s*)?spf1/i.test(text)

export function parseSpfTerm(raw: string): SpfTerm {
  const modifier = /^([a-z][a-z0-9_.-]*)=(.*)$/i.exec(raw)
  if (modifier) {
    const [, name, value] = modifier
    return { raw, qualifier: "+", name: name.toLowerCase(), value, modifier: true }
  }
  const signed = /^[+\-~?]/.test(raw)
  const qualifier = signed ? (raw[0] as SpfQualifier) : "+"
  const body = signed ? raw.slice(1) : raw
  const end = body.search(/[:/]/)
  const name = (end === -1 ? body : body.slice(0, end)).toLowerCase()
  let value = end !== -1 && body[end] === ":" ? body.slice(end + 1) : undefined
  let cidr = end !== -1 && body[end] === "/" ? body.slice(end) : undefined
  if ((name === "a" || name === "mx") && value?.includes("/")) {
    cidr = value.slice(value.indexOf("/"))
    value = value.slice(0, value.indexOf("/"))
  }
  return { raw, qualifier, name, value, cidr, modifier: false }
}

export const spfTerms = (record: string) => record.trim().split(/\s+/).slice(1).map(parseSpfTerm)

const hasMacro = (value: string | undefined) => value !== undefined && value.includes("%")
// a pasted url, a mailbox or list punctuation, which a domain never holds
const NOT_A_NAME = /[,;"'<>()@]|:\/\//

function rangeError(value: string | undefined, version: 4 | 6): boolean {
  const [address, prefix, extra] = (value ?? "").split("/")
  const valid = version === 4 ? isValidIPv4(address) : isValidIPv6(address)
  const length = prefix === undefined || parsePrefixText(prefix, version === 4 ? 32 : 128) !== null
  return !valid || !length || extra !== undefined
}

// what makes a receiver give up on the whole record
export function spfTermError(term: SpfTerm): string | null {
  const { raw, name, value } = term
  if (term.modifier) {
    return name === "redirect" && !value ? "redirect= needs a domain after it" : null
  }
  if (!MECHANISMS.has(name)) {
    if (isValidIPv4(raw.split("/")[0])) return `${raw} needs ip4: in front of it`
    if (isValidIPv6(raw.split("/")[0])) return `${raw} needs ip6: in front of it`
    const meant = MISSPELLED[name]
    return `${raw} is not an SPF term${meant ? `, write ${meant}:` : ""}`
  }
  if (name === "all" && (value !== undefined || term.cidr)) return `${raw} takes no value`
  if ((name === "include" || name === "exists") && !value) return `${name}: needs a domain after it`
  if (value === "") return `${raw} has nothing after the colon`
  if (value && !/^ip[46]$/.test(name) && !hasMacro(value) && NOT_A_NAME.test(value)) {
    return /[,;]/.test(value)
      ? `${raw} holds a comma or semicolon, and SPF separates terms with spaces`
      : `${raw} needs a plain domain after the colon`
  }
  if (name === "ip4" && rangeError(value, 4)) return `${raw} is not an IPv4 address or range`
  if (name === "ip6" && rangeError(value, 6)) return `${raw} is not an IPv6 address or range`
  if (
    term.cidr &&
    !/^(?:\/(?:\d|[12]\d|3[0-2]))?(?:\/\/(?:\d{1,2}|1[01]\d|12[0-8]))?$/.test(term.cidr)
  ) {
    return `${raw} has a prefix length that does not exist`
  }
  return null
}

const FAILS: Record<SpfQualifier, string> = {
  "+": "pass",
  "-": "fail",
  "~": "fail softly",
  "?": "get no verdict",
}

export function explainSpfTerm(term: SpfTerm): string {
  const { name, value, qualifier } = term
  const service = value ? serviceOfInclude(value.toLowerCase()) : null
  const who = () => {
    switch (name) {
      case "include":
        return service ? `${service} (${value})` : `every server the record of ${value} allows`
      case "a":
        return `the addresses of ${value ?? "this domain"}${term.cidr ? ` and their ${term.cidr} range` : ""}`
      case "mx":
        return `the mail servers of ${value ?? "this domain"}${term.cidr ? ` and their ${term.cidr} range` : ""}`
      case "ip4":
      case "ip6":
        return `${value}`
      case "ptr":
        return `servers whose reverse name ends in ${value ?? "this domain"}`
      case "exists":
        return `senders for which the name ${value} exists`
      default:
        return term.raw
    }
  }
  if (name === "all") {
    if (qualifier === "+") return "Every server on the internet may send as this domain."
    if (qualifier === "-") return "Mail from any other server fails."
    if (qualifier === "~") {
      return "Mail from any other server fails softly. DMARC treats that the same as a fail."
    }
    return "Other servers get no verdict, which stops nothing."
  }
  if (name === "redirect") return `Uses the record of ${value} instead when nothing here matches.`
  if (name === "exp") return `Takes the text shown to refused senders from ${value}.`
  if (term.modifier) return "Receivers do not know this word and skip it."
  if (!MECHANISMS.has(name)) return "Not a valid SPF term."
  const subject = who()
  if (qualifier === "+") return `Allows ${subject}.`
  return `Makes ${subject} ${FAILS[qualifier]}.`
}

export interface SpfLint {
  terms: SpfTerm[]
  // each one makes the record a permerror
  errors: string[]
  warnings: string[]
  all: SpfQualifier | null
  // only set when it takes effect, so not next to an all
  redirect: string | null
}

export function lintSpf(record: string): SpfLint {
  const terms = spfTerms(record)
  const errors = terms.flatMap((term) => spfTermError(term) ?? [])
  const warnings: string[] = []
  const allAt = terms.findIndex((term) => term.name === "all" && !term.modifier)
  const all = allAt === -1 ? null : terms[allAt].qualifier

  for (const name of ["redirect", "exp"]) {
    if (terms.filter((term) => term.modifier && term.name === name).length > 1) {
      errors.push(`${name}= appears more than once`)
    }
  }
  const late = terms.filter((term, at) => allAt !== -1 && at > allAt && !term.modifier)
  if (late.length > 0) {
    warnings.push(`${late.map((term) => term.raw).join(" ")} comes after all, so it is never read`)
  }
  const redirect = terms.find((term) => term.modifier && term.name === "redirect")?.value ?? null
  if (redirect && all) warnings.push("redirect= is ignored because the record also has an all term")
  for (const term of terms) {
    if (term.modifier && MECHANISMS.has(term.name)) {
      warnings.push(`${term.raw} is skipped: ${term.name} takes a colon, not an equals sign`)
    }
    if (term.name === "ptr") {
      warnings.push("ptr is slow and unreliable, and some receivers skip it")
    }
  }
  const seen = new Set<string>()
  for (const term of terms) {
    const key = term.raw.toLowerCase()
    if (seen.has(key)) warnings.push(`${term.raw} is listed twice`)
    seen.add(key)
  }
  if (!all && !redirect) {
    warnings.push("There is no all term at the end, so servers that are not listed get no verdict")
  }
  return { terms, errors, warnings, all, redirect: all ? null : redirect }
}

export interface SpfStep {
  term: SpfTerm
  // false for anything after all, and for a redirect an all term overrides
  used: boolean
  // this term plus everything its record needs
  lookups: number
  empty: boolean
  error: string | null
  note: string | null
  // the dns failure that kept this term from being checked
  failed: string | null
  addresses: string[]
  child?: SpfNode
}

export interface SpfNode {
  domain: string
  state: "ok" | "missing" | "multiple" | "loop" | "failed" | "stopped"
  record: string | null
  lookups: number
  steps: SpfStep[]
}

export interface SpfReport {
  root: SpfNode
  records: string[]
  // txt values that were meant as spf but are not read as such
  strays: string[]
  state: "none" | "failed" | "permerror" | "valid"
  lookups: number
  voids: number
  errors: string[]
  warnings: string[]
  // names that did not answer, so the counts are a minimum
  unanswered: string[]
  // what happens to servers nobody listed, with redirects followed
  all: SpfQualifier | null
  // the term that lets everyone in
  open: string | null
  ipv4Count: number
}

type Range = [first: number, last: number]

function toRange(address: string, cidr = 32): Range {
  const size = 2 ** (32 - cidr)
  const first = Math.floor(ipv4ToInt(address) / size) * size
  return [first, first + size - 1]
}

export function countAddresses(ranges: readonly Range[]): number {
  let total = 0
  let reached = -1
  for (const [first, last] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (last <= reached) continue
    total += last - Math.max(first, reached + 1) + 1
    reached = last
  }
  return total
}

export async function evaluateSpf(
  domain: string,
  ask: Ask,
  // evaluates this text instead of what the domain publishes
  draft?: string
): Promise<SpfReport> {
  let budget = MAX_RECORDS
  let records: string[] = []
  let strays: string[] = []

  const node = (
    name: string,
    state: SpfNode["state"],
    record: string | null = null,
    steps: SpfStep[] = []
  ): SpfNode => ({
    domain: name,
    state,
    record,
    steps,
    lookups: steps.reduce((sum, step) => sum + step.lookups, 0),
  })

  async function visit(name: string, above: string[]): Promise<SpfNode> {
    if (above.includes(name)) return node(name, "loop")
    if (budget-- <= 0) return node(name, "stopped")
    let found: string[]
    if (above.length === 0 && draft !== undefined) {
      found = [draft]
    } else {
      const answer = await ask(name, "TXT")
      if (!answer.ok) return node(name, "failed")
      found = answer.values.filter(isSpf)
      if (above.length === 0) strays = answer.values.filter(looksLikeSpf)
    }
    if (above.length === 0) records = found
    if (found.length === 0) return node(name, "missing")
    if (found.length > 1) return node(name, "multiple", found[0])

    const { terms } = lintSpf(found[0])
    const allAt = terms.findIndex((term) => term.name === "all" && !term.modifier)
    const steps = await Promise.all(
      terms.map((term, at) => {
        // only all ends the list of mechanisms; exp= still counts after it
        const used = allAt === -1 || (term.modifier ? term.name !== "redirect" : at <= allAt)
        return check(term, name, [...above, name], used)
      })
    )
    return node(name, "ok", found[0], steps)
  }

  async function check(
    term: SpfTerm,
    owner: string,
    path: string[],
    used: boolean
  ): Promise<SpfStep> {
    const step: SpfStep = {
      term,
      used,
      lookups: 0,
      empty: false,
      error: used ? spfTermError(term) : null,
      note: null,
      failed: null,
      addresses: [],
    }
    if (!used || step.error || !QUERYING.has(term.name)) return step
    if (term.modifier && term.name !== "redirect") return step
    step.lookups = 1
    const host = bareName(term.value ?? owner)
    if (hasMacro(term.value)) {
      step.note = "Depends on who is sending, so it cannot be followed here"
      return step
    }

    if (term.name === "include" || term.name === "redirect") {
      const child = await visit(host, path)
      step.child = child
      step.lookups += child.lookups
      if (child.state === "missing") step.error = `${host} has no SPF record`
      if (child.state === "multiple") step.error = `${host} has more than one SPF record`
      if (child.state === "loop") step.error = `${host} includes itself`
      if (child.state === "failed") step.failed = host
      if (child.state === "stopped") step.note = "Not followed, the tree is too large"
      return step
    }

    if (term.name === "ptr") return step

    let hosts = [host]
    if (term.name === "mx") {
      const servers = await ask(host, "MX")
      if (!servers.ok) return { ...step, failed: host }
      hosts = servers.values.map((value) => bareName(value.split(/\s+/)[1] ?? "")).filter(Boolean)
      if (hosts.length > 10) {
        step.error = `${host} has ${hosts.length} mail servers, and SPF gives up after 10`
        hosts = hosts.slice(0, 10)
      }
      if (hosts.length === 0) return { ...step, empty: true, note: `${host} has no MX record` }
    }
    const answers = await Promise.all(
      hosts.map(async (name) => {
        const v4 = await ask(name, "A")
        return v4.ok && v4.values.length === 0 && term.name !== "exists" ? ask(name, "AAAA") : v4
      })
    )
    if (answers.some((answer) => !answer.ok)) step.failed = host
    step.addresses = answers.flatMap((answer) => (answer.ok ? answer.values : []))
    if (step.addresses.length === 0 && !step.failed) {
      step.empty = true
      step.note = `${host} has no address`
    }
    return step
  }

  const root = await visit(bareName(domain), [])
  const errors: string[] = []
  const warnings: string[] = []
  const unanswered = new Set<string>()
  const ranges: Range[] = []
  let voids = 0

  const walk = (current: SpfNode, trail: string) => {
    if (current.record && current.state === "ok") {
      const lint = lintSpf(current.record)
      if (current === root) warnings.push(...lint.warnings)
      errors.push(...lint.errors.map((text) => `${text}${trail}`))
    }
    for (const step of current.steps) {
      const { term, child } = step
      if (!step.used) continue
      if (step.failed) unanswered.add(step.failed)
      if (step.empty) voids++
      if (step.error && !spfTermError(term)) errors.push(`${step.error}${trail}`)
      if (term.qualifier === "+" && !term.modifier) {
        if (term.name === "ip4" && term.value && !step.error) {
          const [address, prefix] = term.value.split("/")
          ranges.push(toRange(address, prefix === undefined ? 32 : Number(prefix)))
        }
        const prefix = Number(/^\/(\d+)/.exec(term.cidr ?? "")?.[1] ?? 32)
        for (const address of step.addresses) {
          if (term.name !== "exists" && isValidIPv4(address)) ranges.push(toRange(address, prefix))
        }
      }
      if (child) walk(child, ` (in ${child.domain})`)
    }
  }
  walk(root, "")

  if (root.state === "multiple") {
    errors.push(`${records.length} SPF records are published, and only one is allowed`)
  }
  if (root.lookups > SPF_LOOKUP_LIMIT) {
    errors.push(`SPF needs ${root.lookups} DNS lookups, and receivers stop at ${SPF_LOOKUP_LIMIT}`)
  }
  if (voids > SPF_VOID_LIMIT) {
    errors.push(`${voids} SPF lookups come back empty, and receivers stop after ${SPF_VOID_LIMIT}`)
  }

  return {
    root,
    records,
    strays,
    state:
      root.state === "missing"
        ? "none"
        : root.state === "failed"
          ? "failed"
          : errors.length > 0
            ? "permerror"
            : "valid",
    lookups: root.lookups,
    voids,
    errors: [...new Set(errors)],
    warnings,
    unanswered: [...unanswered],
    all: effectiveAll(root),
    open: openTerm(root),
    ipv4Count: countAddresses(ranges),
  }
}

function effectiveAll(node: SpfNode): SpfQualifier | null {
  for (const { term, used, child } of node.steps) {
    if (!used) continue
    if (term.name === "all" && !term.modifier) return term.qualifier
    if (term.name === "redirect" && child) return effectiveAll(child)
  }
  return null
}

function openTerm(node: SpfNode): string | null {
  for (const { term, used, child } of node.steps) {
    if (!used || term.modifier || term.qualifier !== "+") continue
    if (term.name === "all") return term.raw
    if (/^(?:ip4|ip6)$/.test(term.name) && /\/0$/.test(term.value ?? "")) return term.raw
    if (/^(?:a|mx)$/.test(term.name) && /^\/0(?:\/|$)/.test(term.cidr ?? "")) return term.raw
    if (term.name === "include" && child && openTerm(child)) return term.raw
  }
  const rest = node.steps.find((step) => step.used && step.term.name === "redirect")?.child
  return rest ? openTerm(rest) : null
}

// the record with everything a machine can safely correct corrected
export function repairSpf(report: SpfReport): string | null {
  const sources = report.records
  if (sources.length === 0) return null
  const kept: string[] = []
  let all: SpfQualifier | null = null
  const missing = new Set(
    report.root.steps
      .filter((step) => step.child?.state === "missing")
      .map((step) => step.term.raw.toLowerCase())
  )
  for (const source of sources) {
    let ended = false
    for (const found of spfTerms(source)) {
      const term = parseSpfTerm(found.raw.replace(/[,;]+$/, ""))
      if (ended && !term.modifier) continue
      if (term.name === "all" && !term.modifier) {
        if (all === null || term.qualifier === "~") all = term.qualifier
        ended = true
        continue
      }
      if (term.name === "ptr" || missing.has(found.raw.toLowerCase())) continue
      let { raw } = term
      if (term.modifier && MECHANISMS.has(term.name)) raw = `${term.name}:${term.value}`
      else if (!term.modifier && !MECHANISMS.has(term.name)) {
        const address = raw.split("/")[0]
        const meant = MISSPELLED[term.name]
        if (isValidIPv4(address)) raw = `ip4:${raw}`
        else if (isValidIPv6(address)) raw = `ip6:${raw}`
        else if (meant && term.value) raw = `${meant}:${term.value}`
        else continue
      }
      if (spfTermError(parseSpfTerm(raw))) continue
      if (!kept.some((entry) => entry.toLowerCase() === raw.toLowerCase())) kept.push(raw)
    }
  }
  const hasRedirect = kept.some((raw) => /^redirect=/i.test(raw))
  const ending = all === "-" || all === "~" ? `${all}all` : hasRedirect && !all ? null : "~all"
  const repaired = ["v=spf1", ...kept, ...(ending ? [ending] : [])].join(" ")
  const words = (text: string) => text.trim().split(/\s+/).sort().join(" ")
  return sources.length === 1 && words(repaired) === words(sources[0]) ? null : repaired
}
