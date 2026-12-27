import { ipv4ToInt, isValidIPv4, isValidIPv6, parsePrefixText } from "@/lib/network-utils"
import { bareName, type Ask } from "./dns"
import { serviceOfInclude } from "./providers"

// rfc 7208 section 4.6.4
export const SPF_LOOKUP_LIMIT = 10
export const SPF_VOID_LIMIT = 2
// a sender that covers more addresses than this covers strangers too
export const SPF_WIDE = 2 ** 24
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
  includ: "include",
  inlcude: "include",
  exist: "exists",
}

const meantBy = (name: string) => MISSPELLED[name] ?? name

const readsRecord = ({ name }: SpfTerm) => name === "include" || name === "redirect"

export const isSpf = (text: string) => /^v=spf1(?: |$)/i.test(text)
// meant as spf, but receivers will not read it as spf
export const looksLikeSpf = (text: string) => !isSpf(text) && /^\W*(?:v\s*=\s*)?spf1/i.test(text)

const signOf = (raw: string) => /^[+\-~?]/.exec(raw)?.[0] ?? ""

export function parseSpfTerm(raw: string): SpfTerm {
  const modifier = /^([a-z][a-z0-9_.-]*)=(.*)$/i.exec(raw)
  if (modifier) {
    const [, name, value] = modifier
    return { raw, qualifier: "+", name: name.toLowerCase(), value, modifier: true }
  }
  const sign = signOf(raw)
  const qualifier = (sign || "+") as SpfQualifier
  const body = raw.slice(sign.length)
  const end = body.search(/[:/]/)
  const name = (end === -1 ? body : body.slice(0, end)).toLowerCase()
  let value = end !== -1 && body[end] === ":" ? body.slice(end + 1) : undefined
  let cidr = end !== -1 && body[end] === "/" ? body.slice(end) : undefined
  if ((name === "a" || name === "mx") && value !== undefined) {
    const at = value.search(/(?:\/\d*)?(?:\/\/\d*)?$/)
    cidr = value.slice(at) || undefined
    value = value.slice(0, at)
  }
  return { raw, qualifier, name, value, cidr, modifier: false }
}

// receivers split a record at plain spaces only, and nothing else may end it
const ODD_SPACE = /[^\S ]|\p{Cf}/u
const wordsIn = (record: string) =>
  record
    .replace(/\p{Cf}/gu, "")
    .split(/\s+/)
    .filter(Boolean)
export const spfTerms = (record: string) => wordsIn(record).slice(1).map(parseSpfTerm)

const hasMacro = (value: string | undefined) => value !== undefined && value.includes("%")
// %{d} is the domain itself, so it is the same whoever sends
const OWN = /%\{d(\d*)(r?)\}/gi
const dependsOnSender = (value = "") => value.replace(OWN, "").includes("%")
const fillOwn = (value: string, owner: string) =>
  value.replace(OWN, (_, digits: string, reversed: string) => {
    const labels = owner.split(".")
    if (reversed) labels.reverse()
    return labels.slice(-Number(digits)).join(".")
  })
// a pasted url, a mailbox or list punctuation, which a domain never holds
const NOT_A_NAME = /[,;"'<>()@]|:\/\//
const MACRO = /%(?:[%_-]|\{[slodiphv](?:[1-9]\d*)?r?[.\-+,/_=]*\})/gi
// a space stands for a macro, since no term holds one
const plainOf = (value: string) => value.replace(MACRO, " ")
// rfc 7208 section 7.1: a name ends in a macro, or in a dot and a label that is not all digits
const NAME = /^[ -$&-~]*(?: |\.(?=[a-z0-9-]*[a-z-])[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.?)$/i

function rangeError(value: string | undefined, version: 4 | 6): boolean {
  const [address, prefix, extra] = (value ?? "").split("/")
  const valid =
    version === 4 ? isValidIPv4(address) : isValidIPv6(address) && !/[%[\]]/.test(address)
  const length =
    prefix === undefined ||
    (!/^0\d/.test(prefix) && parsePrefixText(prefix, version === 4 ? 32 : 128) !== null)
  return !valid || !length || extra !== undefined
}

// a url needs brackets around an ipv6 address, and spf does not take them
export const unbracket = (text: string) => text.replace(/^(ip6:)?\[([\da-f:.]+)\](?=\/|$)/i, "$1$2")

function asAddress(text: string): string | null {
  const plain = unbracket(text)
  return !rangeError(plain, 4) ? `ip4:${plain}` : !rangeError(plain, 6) ? `ip6:${plain}` : null
}

const afterName = ({ modifier }: SpfTerm) => (modifier ? "equals sign" : "colon")

function nameError(term: SpfTerm): string | null {
  const { raw, name, value = "", cidr = "" } = term
  const address = name === "exp" ? null : asAddress(value + cidr)
  if (address) {
    return `${raw} holds an address in place of a name, so write ${signOf(raw)}${address} instead`
  }
  const plain = plainOf(value)
  if (plain.includes("%")) return `${raw} holds a % that starts no macro`
  if (NAME.test(plain)) return null
  return (
    oddName(term) ??
    `${raw} needs a full domain after the ${afterName(term)}, such as mail.example.com`
  )
}

// the rfc lets a name hold these, so only a receiver that gets to the term finds nothing there
function oddName(term: SpfTerm): string | null {
  const { raw, name, value = "", modifier } = term
  if (modifier && name !== "redirect" && name !== "exp") return null
  if (hasMacro(value) || !NOT_A_NAME.test(value)) return null
  return /[,;]/.test(value)
    ? `${raw} holds a comma or semicolon, and SPF separates terms with spaces`
    : `${raw} needs a plain domain after the ${afterName(term)}`
}

export const spfTermError = (term: SpfTerm) => syntaxError(term) ?? oddName(term)

// what makes a receiver give up on the whole record
function syntaxError(term: SpfTerm): string | null {
  const { raw, name, value } = term
  const sign = signOf(raw)
  if (term.modifier) {
    if (name === "redirect" || name === "exp") {
      return value ? nameError(term) : `${name}= needs a domain after it`
    }
    return plainOf(value ?? "").includes("%") ? `${raw} holds a % that starts no macro` : null
  }
  if (!MECHANISMS.has(name)) {
    const address = asAddress(raw.slice(sign.length))
    if (address) return `${raw} needs ${address.slice(0, 4)} in front, so write ${sign}${address}`
    const meant = MISSPELLED[name]
      ? `${sign}${MISSPELLED[name]}:`
      : name === "redirect"
        ? "redirect="
        : ""
    return `${raw} is not an SPF term${meant && `, write ${meant}`}`
  }
  if (name === "all" && (value !== undefined || term.cidr)) return `${raw} takes no value`
  if ((name === "include" || name === "exists") && !value) return `${name}: needs a domain after it`
  if (value === "") return `${raw} has nothing after the colon`
  if ((name === "ip4" && rangeError(value, 4)) || (name === "ip6" && rangeError(value, 6))) {
    const address = asAddress(value ?? "")
    const advice = address ? `, so write ${sign}${address} instead` : ""
    return `${raw} is not an ${name === "ip4" ? "IPv4" : "IPv6"} address or range${advice}`
  }
  const wrongName = value && !/^ip[46]$/.test(name) ? nameError(term) : null
  if (wrongName) return wrongName
  if (name === "ptr" && term.cidr) return `${raw} takes no prefix length`
  if (
    term.cidr &&
    !/^(?:\/(?:\d|[12]\d|3[0-2]))?(?:\/\/(?:\d|[1-9]\d|1[01]\d|12[0-8]))?$/.test(term.cidr)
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

const OTHERS = "The main record decides about other servers."

// inside an include only a pass counts, so the endings there say nothing about anyone else
export function explainSpfTerm(term: SpfTerm, included = false): string {
  if (spfTermError(term)) return "Not a valid SPF term."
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
    if (included) return `Ends this list. ${OTHERS}`
    if (qualifier === "-") return "Mail from any other server fails."
    if (qualifier === "~") {
      return "Mail from any other server fails softly. DMARC treats that the same as a fail."
    }
    return "Other servers get no verdict, which stops nothing."
  }
  if (name === "redirect") return `Uses the record of ${value} instead when nothing here matches.`
  if (name === "exp") {
    return included
      ? "Not used here. Only the main record can name a text for refused senders."
      : `Takes the text shown to refused senders from ${value}.`
  }
  if (term.modifier) return "Receivers do not know this word and skip it."
  const subject = who()
  if (qualifier === "+") {
    return name === "exists" && !dependsOnSender(value)
      ? `Allows every server on the internet, as long as ${value} has an address.`
      : `Allows ${subject}.`
  }
  if (included) return `Leaves ${subject} out of this list. ${OTHERS}`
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

// a plus sign is what no sign means
const keyOf = (raw: string) => raw.toLowerCase().replace(/^\+/, "")

export function lintSpf(record: string): SpfLint {
  const terms = spfTerms(record)
  const errors = terms.flatMap((term) => syntaxError(term) ?? [])
  const odd = record.search(ODD_SPACE)
  if (odd !== -1) {
    const place = wordsIn(record.slice(0, odd)).at(-1)
    errors.push(
      `The SPF record has a tab, a line break or a special space after ${place}, and only normal spaces may stand there`
    )
  }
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
  if (redirect && all) {
    warnings.push(`redirect=${redirect} is ignored because the record also has an all term`)
  }
  for (const term of terms) {
    const odd = syntaxError(term) ? null : oddName(term)
    if (odd) warnings.push(odd)
    const meant = meantBy(term.name)
    if (term.modifier && MECHANISMS.has(meant)) {
      warnings.push(`${term.raw} is skipped: ${meant} takes a colon, not an equals sign`)
    }
    if (term.name === "ptr") {
      warnings.push("ptr is slow and unreliable, and some receivers skip it")
    }
  }
  const seen = new Set<string>()
  for (const term of terms) {
    const key = keyOf(term.raw)
    if (seen.has(key)) warnings.push(`${term.raw} is listed twice`)
    seen.add(key)
  }
  if (!all && !redirect) {
    warnings.push("There is no all term at the end, so servers that are not listed get no verdict")
  }
  return { terms, errors, warnings, all, redirect: all ? null : redirect }
}

export type Family = "IPv4" | "IPv6"
const FAMILIES: readonly Family[] = ["IPv4", "IPv6"]
const isOf = { IPv4: isValidIPv4, IPv6: isValidIPv6 }

export interface SpfStep {
  term: SpfTerm
  // false for anything after all, and for a redirect an all term overrides
  used: boolean
  // this term plus everything its record needs
  lookups: number
  // who this term cannot match, because its lookup came back empty for them
  lacks: readonly Family[]
  // its mail servers without an address of that kind
  without: Record<Family, string[]>
  // what it allows depends on the sender, or on a name that did not answer
  vague: boolean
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

// what receivers get out of the record, reading it as far as they do
export interface SpfReach {
  // the term or terms that let everyone in
  open: string | null
  // set when that is only everyone who sends over this one
  openOver: Family | null
  // whether any server passes; a name that did not answer or depends on the sender counts as one
  passes: boolean
  // the term where they give up, so nothing after it counts
  stop: string | null
  ipv4Count: number
  // some of the allowed servers are not in that count
  uncounted: boolean
}

// a term holds no spaces, so what joins them is easy to undo
const listed = (terms: readonly (string | null)[]) =>
  [...new Set(terms)].filter(Boolean).join(" and ") || null
export const openTerms = ({ open }: SpfReach) => open?.split(" and ") ?? []

// a term with a lookup that comes back empty
export interface SpfVoid {
  raw: string
  // which of its mail servers it is about, when there are more
  servers: string[]
  // the included record it stands in
  within: string | null
  // the one kind of sender it is empty for, where the others get past it
  over?: Family
}

export interface SpfReport extends SpfReach {
  root: SpfNode
  records: string[]
  // txt values that were meant as spf but are not read as such
  strays: string[]
  state: "none" | "failed" | "permerror" | "valid"
  lookups: number
  // a record that could not be read here may need more
  atLeast: boolean
  voids: number
  // empty lookups that can keep out listed servers of one kind, or of both when it is null
  starved: { family: Family | null; terms: SpfVoid[]; lookups: number } | null
  errors: string[]
  warnings: string[]
  // names that did not answer, so the counts are a minimum
  unanswered: string[]
  // what happens to servers nobody listed, with redirects followed
  all: SpfQualifier | null
  // the same if nothing made them give up
  unbroken: SpfReach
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
      lacks: [],
      without: { IPv4: [], IPv6: [] },
      vague: false,
      error: used ? syntaxError(term) : null,
      note: null,
      failed: null,
      addresses: [],
    }
    if (!used || step.error || !QUERYING.has(term.name)) return step
    if (term.modifier && term.name !== "redirect") return step
    step.lookups = 1
    const odd = oddName(term)
    if (odd) {
      // an include of nothing is an error, any other term just matches nobody
      return readsRecord(term) ? { ...step, error: odd } : { ...step, lacks: FAMILIES, note: odd }
    }
    const host = bareName(fillOwn(term.value ?? owner, owner))
    if (dependsOnSender(term.value)) {
      step.vague = true
      step.note = "Depends on who is sending, so it cannot be followed here"
      return step
    }

    if (readsRecord(term)) {
      const child = await visit(host, path)
      step.child = child
      step.lookups += child.lookups
      if (child.state === "missing") step.error = `${host} has no SPF record`
      if (child.state === "multiple") step.error = `${host} has more than one SPF record`
      if (child.state === "loop") step.error = `${host} includes itself`
      if (child.state === "failed") step.failed = host
      if (child.state === "stopped") step.note = "Not followed, the tree is too large"
      step.vague = ["failed", "stopped"].includes(child.state)
      return step
    }

    if (term.name === "ptr") return { ...step, vague: true }

    let hosts = [host]
    if (term.name === "mx") {
      const servers = await ask(host, "MX")
      if (!servers.ok) return { ...step, failed: host, vague: true }
      hosts = servers.values.map((value) => bareName(value.split(/\s+/)[1] ?? "")).filter(Boolean)
      if (hosts.length > 10) {
        step.error = `${host} has ${hosts.length} mail servers, and SPF gives up after 10`
        hosts = hosts.slice(0, 10)
      }
      if (hosts.length === 0) {
        // a null mx is an answer, so it is no empty lookup
        return servers.values.length === 0
          ? { ...step, lacks: FAMILIES, note: `${host} has no MX record` }
          : { ...step, note: `${host} takes no mail and names no mail server` }
      }
    }
    const answers = await Promise.all(
      hosts.map(async (name) => {
        const v4 = ask(name, "A")
        // exists asks for an ipv4 address, whoever sends
        return Promise.all([v4, term.name === "exists" ? v4 : ask(name, "AAAA")])
      })
    )
    const without = (at: number) =>
      hosts.filter((_, index) => {
        const answer = answers[index][at]
        return answer.ok && answer.values.length === 0
      })
    step.without = { IPv4: without(0), IPv6: without(1) }
    step.lacks = FAMILIES.filter((family) => step.without[family].length === hosts.length)
    step.addresses = [
      ...new Set(
        answers.flatMap((pair) => pair.flatMap((answer) => (answer.ok ? answer.values : [])))
      ),
    ]
    // a server that is known by its ipv4 address does not need the other answer
    if (answers.some(([v4, v6]) => !v4.ok || (v4.values.length === 0 && !v6.ok))) {
      step.failed = host
      step.vague = true
    } else if (step.addresses.length === 0) step.note = `${host} has no address`
    return step
  }

  const root = await visit(bareName(domain), [])
  const errors: string[] = []
  const warnings: string[] = []
  const unanswered = new Set<string>()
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
      if (isEmpty(step)) voids++
      if (step.error && !syntaxError(term)) errors.push(`${step.error}${trail}`)
      if (child) walk(child, ` (in ${child.domain})`)
    }
  }
  walk(root, "")

  if (root.state === "multiple") {
    errors.push(`${records.length} SPF records are published, and only one is allowed`)
  }
  const { lookups } = root
  const atLeast = root.steps.some(isMinimum)
  if (lookups > SPF_LOOKUP_LIMIT) {
    const needed = lookupCount({ lookups, atLeast })
    errors.push(`SPF needs ${needed} DNS lookups, and receivers stop at ${SPF_LOOKUP_LIMIT}`)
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
    lookups,
    atLeast,
    voids,
    starved: voids > SPF_VOID_LIMIT ? null : starvedIn(root),
    errors: [...new Set(errors)],
    warnings: warnings.filter((text) => !errors.includes(text)),
    unanswered: [...unanswered],
    all: effectiveAll(root),
    ...readAlong(root),
    unbroken: readAlong(root, false),
  }
}

// the record behind a macro, or behind a name without an answer, can need more
export const isMinimum = ({ term, used, vague, child }: SpfStep): boolean =>
  used && ((vague && readsRecord(term)) || (child?.steps.some(isMinimum) ?? false))

export const lookupCount = ({ lookups, atLeast }: Pick<SpfReport, "lookups" | "atLeast">) =>
  `${atLeast ? "at least " : ""}${lookups}`

function effectiveAll(node: SpfNode): SpfQualifier | null {
  for (const { term, used, child } of node.steps) {
    if (!used) continue
    if (term.name === "all" && !term.modifier) return term.qualifier
    if (term.name === "redirect" && child) return effectiveAll(child)
  }
  return null
}

const isMalformed = ({ record }: SpfNode) => record !== null && lintSpf(record).errors.length > 0

const isEmpty = ({ lacks }: SpfStep) => lacks.length === FAMILIES.length
const matchesNobody = ({ term, vague, addresses }: SpfStep) =>
  ["a", "mx", "exists"].includes(term.name) && !vague && addresses.length === 0

// every public ipv6 address starts with the bits of 2000::/3
function isAllIPv6(range: string): boolean {
  const [address, prefix = "128"] = range.split("/")
  const rest = 16 - Number(prefix)
  return rest >= 13 && parseInt(address.split(":")[0] || "0", 16) >> rest === 0x2000 >> rest
}

function isEveryone(
  { term, error, addresses }: Pick<SpfStep, "term" | "error" | "addresses">,
  family: Family
): boolean {
  const { name, value = "", cidr = "" } = term
  if (error !== null) return false
  if (name === "all") return true
  if (name === "exists") return addresses.length > 0 && !dependsOnSender(value)
  if (name === "ip4") return family === "IPv4" && /\/0$/.test(value)
  if (name === "ip6") return family === "IPv6" && isAllIPv6(value)
  const whole = family === "IPv4" ? /^\/0(?:\/|$)/ : /\/\/0$/
  return whole.test(cidr) && addresses.some(isOf[family])
}

// who gets in through a term whoever they are, as long as its name has an address
export const openTo = (term: SpfTerm): Family[] => {
  const step = { term, error: spfTermError(term), addresses: ["0.0.0.0", "::"] }
  return FAMILIES.filter((family) => isEveryone(step, family))
}

function rangesOf({ term, error, addresses }: SpfStep): Range[] {
  if (term.name === "exists") return []
  if (term.name === "ip4" && term.value && !error) {
    const [address, prefix] = term.value.split("/")
    return [toRange(address, prefix === undefined ? 32 : Number(prefix))]
  }
  const prefix = Number(/^\/(\d+)/.exec(term.cidr ?? "")?.[1] ?? 32)
  return addresses.filter(isValidIPv4).map((address) => toRange(address, prefix))
}

interface Reading {
  open: string | null
  stop: string | null
  passes: boolean
  ranges: Range[]
  uncounted: boolean
  // what allows a server of this kind for certain: addresses and ranges, not terms open to everyone
  listed: Set<string>
  // lookups that come back empty for this kind of sender, and the terms that make them
  voids: number
  lacking: SpfVoid[]
}

// lookups that come back empty for a server that a later term lists
const voidsOf = ({ term, lacks, without, vague, failed }: SpfStep, family: Family) =>
  term.name === "exists" && vague && failed === null
    ? 1
    : Math.max(without[family].length, lacks.includes(family) ? 1 : 0)

// the rfc counts an empty lookup per term, pyspf and Mail::SPF one per mail server
type VoidsPer = "term" | "server"

// what one kind of sender gets, read left to right; without a count, past what breaks the record
function readAs(family: Family, root: SpfNode, voidsPer: VoidsPer | null): Reading {
  const found: Reading = {
    open: null,
    stop: null,
    passes: false,
    ranges: [],
    uncounted: false,
    listed: new Set(),
    voids: 0,
    lacking: [],
  }
  // the ranges of each term of the record itself
  const spans = new Map<string, Range[]>()
  let from = ""
  let lookups = 0
  let broke = false

  // the term that ended the reading for everyone with a pass, or with an error
  const read = (node: SpfNode, counts: boolean): string | null => {
    const used = node.steps.filter((step) => step.used)
    // a redirect is followed last, wherever it stands
    const steps = [
      ...used.filter(({ term }) => !term.modifier),
      ...used.filter(({ term }) => term.modifier && term.name === "redirect"),
    ]
    for (const step of steps) {
      const { term, child, error } = step
      const { raw } = term
      if (node === root) from = raw
      const nested = child?.state === "ok" ? child : null
      const lacks = step.lacks.includes(family)
      if (QUERYING.has(term.name)) lookups++
      const voids = voidsPer === "term" ? Number(lacks) : voidsOf(step, family)
      if (voids > 0) {
        found.voids += voids
        const servers = step.without[family]
        found.lacking.push({
          raw,
          servers: term.name === "mx" && (!lacks || servers.length > 1) ? servers : [],
          within: node === root ? null : node.domain,
        })
      }
      const over = lookups > SPF_LOOKUP_LIMIT || found.voids > SPF_VOID_LIMIT
      if (voidsPer && (over || error !== null || (nested && isMalformed(nested)))) {
        broke = true
        return raw
      }
      const wins = term.qualifier === "+"
      if (nested) {
        if (read(nested, counts && wins) === null) continue
        return broke || wins ? raw : null
      }
      if (isEveryone(step, family)) {
        if (counts && wins) found.passes = true
        return wins ? raw : null
      }
      const other = term.name === (family === "IPv4" ? "ip6" : "ip4")
      if (!wins || !counts || lacks || other || matchesNobody(step)) continue
      found.passes = true
      if (step.vague) found.uncounted = true
      else if (/^ip[46]$/.test(term.name)) found.listed.add(term.value ?? raw)
      else {
        const own = step.addresses.filter(isOf[family])
        const [prefix = ""] =
          (family === "IPv4" ? /^\/\d+/ : /\/\/\d+$/).exec(term.cidr ?? "") ?? []
        // a range holds the address it is written with
        for (const address of own) found.listed.add(address).add(address + prefix)
      }
      if (family === "IPv6") continue
      const ranges = rangesOf(step)
      found.ranges.push(...ranges)
      spans.set(from, [...(spans.get(from) ?? []), ...ranges])
      if (countAddresses(found.ranges) === 2 ** 32) return raw
    }
    return null
  }
  const end = read(root, true)
  if (broke) found.stop = end
  else if (countAddresses(found.ranges) === 2 ** 32) {
    const wide = [...spans].filter(([, ranges]) => countAddresses(ranges) > SPF_WIDE)
    found.open = listed(wide.map(([raw]) => raw)) ?? end
  } else found.open = end
  return found
}

function readAlong(root: SpfNode, strict = true): SpfReach {
  // a syntax error voids the whole record, wherever it stands
  if (strict && (root.state !== "ok" || isMalformed(root))) {
    return { open: null, openOver: null, passes: false, stop: null, ipv4Count: 0, uncounted: false }
  }
  const [v4, v6] = FAMILIES.map((family) => readAs(family, root, strict ? "term" : null))
  return {
    open: listed([v4.open, v6.open]),
    openOver: v4.open && v6.open ? null : v4.open ? "IPv4" : v6.open ? "IPv6" : null,
    passes: v4.passes || v6.passes,
    // where only one kind of sender is stopped, `starved` says so
    stop: v6.stop !== null || v6.open !== null ? v4.stop : null,
    ipv4Count: countAddresses(v4.ranges),
    uncounted: v4.uncounted,
  }
}

// a name with only ipv4 addresses is an empty lookup for a sender on ipv6, and the reverse
function starvedIn(root: SpfNode): SpfReport["starved"] {
  if (root.state !== "ok" || isMalformed(root)) return null
  const [first, second] = FAMILIES.flatMap((family) => {
    const { voids, lacking, listed } = readAs(family, root, "server")
    const loses = voids > SPF_VOID_LIMIT && listed.size < readAs(family, root, null).listed.size
    return loses ? { family, terms: lacking, lookups: voids } : []
  })
  if (!first || !second) return first ?? null
  const keys = [first, second].map(
    ({ terms }) => new Set(terms.map((term) => JSON.stringify(term)))
  )
  const only = ({ family, terms }: typeof first, others: Set<string>) =>
    terms.map((term) => (others.has(JSON.stringify(term)) ? term : { ...term, over: family }))
  return {
    family: null,
    terms: [
      ...only(first, keys[1]),
      ...only(second, keys[0]).filter(({ over }) => over !== undefined),
    ],
    lookups: Math.min(first.lookups, second.lookups),
  }
}

// whether the second record costs a listed server the pass that the first gives it
const losesPass = (before: SpfNode, after: SpfNode) =>
  before.state === "ok" &&
  !isMalformed(before) &&
  FAMILIES.some((family) => {
    const names = readAs(family, after, null).listed
    return (["term", "server"] as const).some((per) => {
      const keeps = readAs(family, after, per).listed
      return [...readAs(family, before, per).listed].some(
        (entry) => names.has(entry) && !keeps.has(entry)
      )
    })
  })

export const sentOver = (family: Family | null) => (family ? ` that send over ${family}` : "")
export const starvedText = ({ family, lookups }: NonNullable<SpfReport["starved"]>) =>
  `${lookups} lookups come back empty${family ? ` for servers${sentOver(family)}` : ""}`

// the names that starve a record moved behind the terms that list the servers it loses
function sortStarved(spf: SpfReport): { value: string; last: string[] } | null {
  const { root, starved, state, atLeast, unanswered } = spf
  if (!starved || state !== "valid" || atLeast || unanswered.length > 0) return null
  const end = root.steps.findIndex(({ term }) => term.name === "all" && !term.modifier)
  const read = (end === -1 ? root.steps : root.steps.slice(0, end)).filter(
    ({ term }) => !term.modifier
  )
  // past a term that refuses somebody, the order decides who passes
  if (read.some(({ term }) => term.qualifier !== "+")) return null
  const last = read.filter((step) => {
    const alone = readAs(starved.family ?? "IPv4", { ...root, steps: [step] }, null)
    return alone.voids > 0 && !alone.passes
  })
  const steps = [
    ...read.filter((step) => !last.includes(step)),
    ...last,
    ...root.steps.filter((step) => !read.includes(step)),
  ]
  if (starvedIn({ ...root, steps }) !== null) return null
  const raws = (list: SpfStep[]) => list.map(({ term }) => term.raw)
  return { value: ["v=spf1", ...raws(steps)].join(" "), last: raws(last) }
}

// senders receivers never find: written with =, after all, in a list, or a redirect beside all
function skippedSenders({ root: { steps } }: SpfReport): string[] {
  // a redirect and an include read the same record
  const kind = ({ name }: SpfTerm) => (name === "redirect" ? "include" : name)
  const read = steps
    .filter(({ term, used }) => used && (!term.modifier || term.name === "redirect"))
    .map(({ term }) => term)
  const skipped = steps.filter(({ term, used }) => {
    // a ptr is better gone than corrected
    if (["all", "ptr"].includes(term.name) || term.qualifier === "-") return false
    const typo = term.modifier && term.name !== "redirect"
    const inList = !readsRecord(term) && !syntaxError(term) && oddName(term) !== null
    if (typo ? !MECHANISMS.has(meantBy(term.name)) : used && !inList) return false
    return !read.some(
      (other) => other !== term && kind(other) === kind(term) && other.value === term.value
    )
  })
  return [...new Set(skipped.map(({ term }) => term.raw))]
}

// unreadable, or a mechanism written with an equals sign, which receivers skip
const isMangled = (term: SpfTerm) =>
  spfTermError(term) !== null || (term.modifier && MECHANISMS.has(meantBy(term.name)))
const isBare = (word: string) =>
  asAddress(word) !== null || /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+\.?$/i.test(word)

// one word per term: a list split at its commas, and a name joined to the colon it was cut from
function wordsOf(raws: readonly string[]): string[] {
  const words: string[] = []
  for (const raw of raws) {
    const last = parseSpfTerm(words.at(-1) ?? "")
    const name = meantBy(last.name)
    const waits = (MECHANISMS.has(name) || name === "redirect") && isMangled(last)
    if (waits && !last.value && !last.cidr && isBare(raw)) {
      words[words.length - 1] = `${last.raw}${/[:=]$/.test(last.raw) ? "" : ":"}${raw}`
    } else if (isMangled(parseSpfTerm(raw))) {
      // a comma inside a macro belongs to it
      const [first, ...rest] = raw.replace(/^["'<(]+|["'>)]+$/g, "").split(/[,;]+(?![^{}]*\})/)
      const front = /^[^:=]*[:=]/.exec(first)?.[0] ?? ""
      words.push(...[first, ...rest.map((part) => (isBare(part) ? front + part : part))])
    } else words.push(raw)
  }
  return words.filter(Boolean)
}

// the spelling receivers read, where it is plain what was meant
function respell(word: string): string {
  const term = parseSpfTerm(word)
  if (!isMangled(term)) return word
  const sign = signOf(word)
  const body = word.slice(sign.length)
  const value = `${term.value ?? ""}${term.cidr ?? ""}`.replace(/^https?:\/\/([^/]+)\/?$/i, "$1")
  const address = asAddress(body) ?? (term.name === "exp" ? null : asAddress(value))
  if (address) return sign + address
  const name = meantBy(term.name)
  if (name === "redirect") return `redirect=${value}`
  if (MECHANISMS.has(name)) return `${sign}${name}:${value}`
  return serviceOfInclude(body.toLowerCase()) ? `${sign}include:${body}` : word
}

// receivers ignore a redirect beside an all term, and an include does the same job there
const asInclude = (raw: string) => raw.replace(/^redirect=/i, "include:")
const isSame = (a: string, b: string) => keyOf(asInclude(a)) === keyOf(asInclude(b))

// an ending, an explanation or no word at all, so nobody is lost without it
const isNoSender = (word: string) => /^(?:[^a-z0-9]*(?:al+)?[^a-z0-9]*|exp=.*)$/i.test(word)

// the record with everything a machine can safely correct corrected, and what it had to give up on
export function repairSpf(
  report: SpfReport,
  leaveOut: readonly string[] = []
): { value: string | null; unread: string[] } {
  const sources = report.records
  if (sources.length === 0) return { value: null, unread: [] }
  const kept: string[] = []
  const unread: string[] = []
  let all: SpfQualifier | null = null
  // a sender after all moves in front of it
  let moved = false
  const missing = new Set(
    report.root.steps
      .filter((step) => step.child?.state === "missing")
      .map((step) => step.term.raw.toLowerCase())
  )
  for (const source of sources) {
    let ended = false
    for (const word of wordsOf(spfTerms(source).map((term) => term.raw))) {
      // two records pasted as one hold the version twice
      if (isSpf(word)) continue
      const { modifier } = parseSpfTerm(word)
      const raw = respell(word)
      const term = parseSpfTerm(raw)
      if (term.name === "all" && !modifier) {
        if (!ended && (all === null || term.qualifier === "~")) all = term.qualifier
        ended = true
        continue
      }
      if (ended && !modifier) moved = true
      if (term.name === "ptr" || missing.has(word.toLowerCase())) continue
      if (spfTermError(term)) {
        if (!isNoSender(word)) unread.push(word)
        continue
      }
      if (leaveOut.some((entry) => isSame(entry, raw))) continue
      kept.push(raw)
    }
  }
  const hasRedirect = kept.some((raw) => /^redirect=/i.test(raw))
  const ending = all === "-" || all === "~" ? `${all}all` : hasRedirect && !all ? null : "~all"
  const senders = (ending ? kept.map(asInclude) : kept).filter(
    (raw, at, list) => list.findIndex((other) => keyOf(other) === keyOf(raw)) === at
  )
  const repaired = ["v=spf1", ...senders, ...(ending ? [ending] : [])].join(" ")
  const words = (text: string) => text.trim().split(/\s+/).sort().join(" ")
  const same =
    sources.length === 1 &&
    !moved &&
    !ODD_SPACE.test(sources[0]) &&
    words(repaired) === words(sources[0])
  return { value: same ? null : repaired, unread: [...new Set(unread)] }
}

export interface SpfFix {
  // null when it would not work either
  value: string | null
  // why there is none, or what it leaves broken
  problem: string | null
  // senders whose mail fails because receivers skip them, as published
  lost: string[]
  // skipped senders it brings back, as it spells them
  restored: string[]
  leftOut: { raw: string; reason: string }[]
  // names it moves to the end, so that their empty lookups keep nobody out
  last: string[]
  // terms it does without because nobody can tell what they mean
  unread: string[]
}

// the ptr terms receivers get to, whichever of the published records they stand in
function readPtrs(record: string): string[] {
  const terms = spfTerms(record).filter(({ modifier }) => !modifier)
  const end = terms.findIndex(({ name }) => name === "all")
  return (end === -1 ? terms : terms.slice(0, end))
    .filter((term) => term.name === "ptr" && !spfTermError(term))
    .map(({ raw }) => raw)
}

// why a term would do harm in the corrected record; one receivers read today keeps what it does
function flawOf(alone: SpfNode, isRead: boolean): string | null {
  const [step] = alone.steps
  const { child, error, note } = step
  const { open, openOver } = readAlong(alone, false)
  if (open) return `it lets everyone send${openOver ? ` over ${openOver}` : ""}`
  if (child && error) return error
  if (isRead) return null
  if (error || matchesNobody(step)) return error ?? note
  const broken = child && (isMalformed(child) || readAlong(child).stop !== null)
  return broken ? "its own record is broken" : null
}

// the corrected record, read the way receivers would before anyone publishes it
export async function correctSpf(
  domain: string,
  report: SpfReport,
  ask: Ask
): Promise<SpfFix | null> {
  const isUnsound = report.unbroken.open !== null || report.starved !== null
  const first = repairSpf(report).value ?? (isUnsound ? report.records[0] : null)
  if (first === null) return null
  const skipped = skippedSenders(report).flatMap((raw) =>
    wordsOf([raw]).map((word) => ({ raw, term: asInclude(respell(word)) }))
  )
  const draft = await evaluateSpf(domain, ask, first)
  const lost: string[] = []
  const flawed: string[] = []
  const leftOut: SpfFix["leftOut"] = report.root.steps
    .filter(({ used, child }) => used && child?.state === "missing")
    .map(({ term: { raw }, child }) => ({ raw, reason: `${child?.domain} has no SPF record` }))
  for (const raw of report.records.flatMap(readPtrs)) {
    leftOut.push({ raw, reason: "some receivers skip it, so list the servers it covers instead" })
  }
  for (const step of draft.root.steps) {
    const { raw } = step.term
    const alone: SpfNode = { ...draft.root, record: null, steps: [step] }
    const source = skipped.find(({ term }) => isSame(term, raw))
    if (source && readAlong(alone).passes) lost.push(source.raw)
    const reason =
      flawOf(alone, source === undefined) ??
      (openTerms(draft.unbroken).includes(raw)
        ? "with the others like it, it lets everyone send"
        : null)
    if (reason === null) continue
    flawed.push(raw)
    leftOut.push({ raw: source?.raw ?? raw, reason })
  }
  const { value: repaired, unread } = repairSpf(report, flawed)
  const final =
    repaired !== null && flawed.length > 0 ? await evaluateSpf(domain, ask, repaired) : draft
  const sorted = sortStarved(final)
  const value = sorted?.value ?? repaired
  if (value === null) return null
  const restored = final.root.steps
    .map(({ term }) => term.raw)
    .filter((raw) => skipped.some(({ term }) => isSame(term, raw)))
  const silent = final.unanswered.find((name) => !report.unanswered.includes(name))
  const fails = silent !== undefined || final.state === "permerror"
  // half a repair helps a broken record, as long as somebody passes and nothing new breaks it
  const harmful = fails && (restored.length > 0 || report.state === "valid" || !final.passes)
  const starves = final.starved !== null && !sorted && losesPass(report.root, final.root)
  let problem: string | null = null
  if (harmful && silent) {
    problem = `${silent} did not answer, so run the check again for a corrected record.`
  } else if (final.state === "permerror") {
    const advice = final.lookups > SPF_LOOKUP_LIMIT ? " Drop a service you no longer use." : ""
    problem = `${harmful ? "A corrected record would not work yet" : "This does not fix everything"}: ${final.errors[0]}.${advice}`
  } else if (final.starved && !sorted) {
    problem = `${starves ? "A corrected record would keep out servers that pass today" : "This does not fix everything"}: ${starvedText(final.starved)}, and receivers can stop after ${SPF_VOID_LIMIT}.`
    const names = final.starved.terms.map(({ raw }) => raw).filter((raw) => restored.includes(raw))
    if (starves) {
      problem += ` List the addresses behind ${names.join(" and ") || "these names"} instead of the ${names.length === 1 ? "name" : "names"}.`
    }
  }
  return {
    value: harmful || starves ? null : value,
    problem,
    lost: [...new Set(lost)],
    restored,
    leftOut,
    last: sorted?.last ?? [],
    unread,
  }
}
