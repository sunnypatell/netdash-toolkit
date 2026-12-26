import { registrableDomain } from "@/lib/net/rdap/registrable"
import { parseTarget, type Target } from "@/lib/net/target"

export const BULK_LIMIT = 20

// a bare number is an as number here, since no name or address is written that way
export function parseWhoisQuery(input: string): Target | null {
  const text = input.trim()
  return parseTarget(/^\d{1,10}$/.test(text) ? `AS${text}` : text)
}

export interface DomainList {
  domains: string[]
  // words that are not domain names
  skipped: string[]
  // names past the limit, left out of this run
  over: number
}

// one per line, or separated by commas, semicolons or spaces, in any mix of urls and names
export function parseDomainList(text: string, limit = BULK_LIMIT): DomainList {
  const domains = new Set<string>()
  const skipped: string[] = []
  for (const word of text.split(/[\s,;]+/).filter(Boolean)) {
    const target = parseTarget(word)
    if (target?.kind === "domain") domains.add(registrableDomain(target.host))
    else skipped.push(word)
  }
  const all = [...domains]
  return { domains: all.slice(0, limit), skipped, over: Math.max(0, all.length - limit) }
}
