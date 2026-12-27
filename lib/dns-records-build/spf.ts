import { SPF_SERVICES } from "@/lib/email/providers"
import {
  explainSpfTerm,
  isSpf,
  lintSpf,
  lookupCount,
  openTo,
  parseSpfTerm,
  SPF_LOOKUP_LIMIT,
  spfTermError,
  spfTerms,
  unbracket,
  type SpfQualifier,
  type SpfTerm,
} from "@/lib/email/spf"
import { isValidIPv4, isValidIPv6 } from "@/lib/network-utils"
import { isHostName, stripZonePrefix, type Draft, type Problem } from "./record"

export interface SpfState {
  terms: string[]
  all: SpfQualifier | "none"
  // mechanisms the record it came from had after its all term
  late?: string[]
}

export const SPF_START: SpfState = { terms: ["mx"], all: "~" }

export function readSpfState(values: readonly string[]): SpfState | null {
  const texts = values
    .map((value) => stripZonePrefix(value, "TXT").replace(/^"|"$/g, ""))
    .filter(isSpf)
  if (texts.length === 0) return null
  // two records are one too many, and the draft that replaces them keeps the senders of both
  const records = texts.map(spfTerms)
  const isAll = (term: SpfTerm) => term.name === "all" && !term.modifier
  // rfc 7208 5.1: the first all of a record always matches, so a second one is never read
  const endings = records.flatMap((terms) => terms.find(isAll)?.qualifier ?? [])
  const late = records.flatMap((terms) => {
    const end = terms.findIndex(isAll)
    const after = end === -1 ? [] : terms.slice(end + 1)
    return after.filter((term) => !isAll(term) && !term.modifier).map((term) => term.raw)
  })
  // two records pasted as one hold the version twice
  const senders = records.flat().filter((term) => !isAll(term) && !isSpf(term.raw))
  return {
    ...(late.length > 0 && { late }),
    terms: [...new Set(senders.map((term) => term.raw))],
    all: endings.includes("~") ? "~" : (endings[0] ?? "none"),
  }
}

// one box takes an address, a range, a host, a service name or a ready term
export function toSpfTerm(input: string): { term: string } | { error: string } {
  const text = unbracket(input.trim().replace(/[,;]+$/, ""))
  // before the addresses, because a:2001:db8::1 is one by the letter
  if (
    /^(?:[+\-~?]?(?:include|a|mx|ptr|ip4|ip6|exists)(?:[:/]\S*)?|(?:redirect|exp)=\S*)$/i.test(text)
  ) {
    return finish(text)
  }
  const bare = text.split("/")[0]
  if (isValidIPv4(bare)) return finish(`ip4:${text}`)
  if (isValidIPv6(bare)) return finish(`ip6:${text}`)
  const service = SPF_SERVICES.find((entry) => entry.name.toLowerCase() === text.toLowerCase())
  if (service) return { term: `include:${service.spf}` }
  if (isHostName(text)) return { term: `include:${text.toLowerCase()}` }
  return { error: "Enter an address, a range or a domain, such as 192.0.2.10 or sendgrid.net" }
}

const finish = (term: string) => {
  const error = spfTermError(parseSpfTerm(term))
  return error ? { error } : { term }
}

export const isLookup = (raw: string) => {
  const { name, modifier } = parseSpfTerm(raw)
  return modifier ? name === "redirect" : ["include", "a", "mx", "ptr", "exists"].includes(name)
}

export interface SpfDraft extends Draft {
  lookups: number
  // more can turn up in records that are not counted, or cannot be
  atLeast: boolean
  // includes whose own records have not been counted yet
  uncounted: string[]
}

const ENDINGS: Record<SpfState["all"], string> = {
  "~": "Mail from anywhere else is marked as suspicious.",
  "-": "Mail from anywhere else fails.",
  "?": "Mail from anywhere else gets no verdict, so this stops nothing.",
  "+": "Mail from anywhere else passes too, so this protects nothing.",
  none: "Mail from anywhere else gets no verdict, so this stops nothing.",
}

export function buildSpf(
  { terms, all, late = [] }: SpfState,
  domain: string,
  // lookups each include costs beyond itself, once counted
  nested: Readonly<Record<string, number>> = {},
  // counted includes that can cost more, depending on who sends
  partial: readonly string[] = []
): SpfDraft {
  const value = ["v=spf1", ...terms, ...(all === "none" ? [] : [`${all}all`])].join(" ")
  const lint = lintSpf(value)
  const errors = [
    ...new Set([...lint.errors, ...lint.terms.flatMap((term) => spfTermError(term) ?? [])]),
  ]
  const warnings = lint.warnings.filter((text) => !errors.includes(text))
  const problems: Problem[] = [
    ...errors.map((text) => ({ level: "error" as const, text })),
    ...warnings.map((text) => ({ level: "warning" as const, text })),
  ]
  const moved = late.filter((raw) => terms.includes(raw))
  if (moved.length > 0) {
    problems.push({
      level: "note",
      text: `The record you brought has ${moved.join(" ")} after its all term, where receivers stop reading. Here everything stands in front of it and counts`,
    })
  }
  // next to an all term nobody follows the redirect
  const costly = lint.terms.filter(
    (term) => isLookup(term.raw) && (term.name !== "redirect" || lint.redirect !== null)
  )
  const records = costly.flatMap((term) =>
    (term.name === "include" || term.name === "redirect") && term.value
      ? [term.value.toLowerCase()]
      : []
  )
  const followed = records.filter((name) => !name.includes("%"))
  const uncounted = [...new Set(followed.filter((name) => nested[name] === undefined))]
  const lookups = costly.length + followed.reduce((sum, name) => sum + (nested[name] ?? 0), 0)
  const atLeast =
    uncounted.length > 0 ||
    followed.length < records.length ||
    followed.some((name) => partial.includes(name))
  if (lookups > SPF_LOOKUP_LIMIT) {
    problems.push({
      level: "error",
      text: `This needs ${lookupCount({ lookups, atLeast })} DNS lookups. Receivers stop at ${SPF_LOOKUP_LIMIT}, so mail from the servers listed after that fails.`,
    })
  }
  if (all === "+") {
    problems.push({ level: "error", text: "+all lets every server on the internet send as you" })
  }
  const senders = lint.terms.filter(
    (term) => !term.modifier && term.name !== "all" && term.qualifier === "+" && !spfTermError(term)
  )
  for (const term of senders) {
    const open = openTo(term)
    if (open.length === 0) continue
    const servers = open.length === 1 ? `every server that sends over ${open[0]}` : "every server"
    const condition = term.name === "exists" ? `, as long as ${term.value} has an address` : ""
    problems.push({ level: "error", text: `${term.raw} lets ${servers} send as you${condition}` })
  }
  const list = senders.map((term) => explainSpfTerm(term).replace(/^Allows |\.$/g, ""))
  const who =
    list.length === 0
      ? `No server may send mail as ${domain}.`
      : `Mail as ${domain} may come from ${joinWords(list)}.`
  const summary = lint.redirect
    ? `${list.length === 0 ? "" : `${who} `}The record of ${lint.redirect} decides about ${list.length === 0 ? `all mail as ${domain}` : "everyone else"}.`
    : list.length === 0 && all === "-"
      ? who
      : `${who} ${ENDINGS[all]}`
  return {
    records: [{ name: domain, type: "TXT", value }],
    summary,
    // the form already lists every term with its meaning
    parts: [],
    problems,
    lookups,
    atLeast,
    uncounted,
  }
}

export function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join("")
  if (words.length > 4) return `${words.slice(0, 3).join(", ")} and ${words.length - 3} more`
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
}
