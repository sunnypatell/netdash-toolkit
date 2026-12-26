import { parseTarget } from "@/lib/net/target"

export interface EmailTarget {
  domain: string
  selector: string | null
}

// a domain from whatever holds one: an address, a url, or the name of a record under it
export function readEmailTarget(input: string): EmailTarget | null {
  const mailbox = /[^\s<>@"']+@([^\s<>@"',;]+)/.exec(input)
  const target = parseTarget(mailbox ? mailbox[1] : input)
  if (target?.kind !== "domain") return null
  const labels = target.host.split(".")
  const underscored = labels.findLastIndex((label) => label.startsWith("_"))
  const key = labels.indexOf("_domainkey")
  const domain = labels
    .slice(underscored + 1)
    .join(".")
    .replace(/^www\.(?=[^.]+\.)/, "")
  if (!domain.includes(".")) return null
  return { domain, selector: key > 0 ? labels.slice(0, key).join(".") : null }
}

// "google, s1" or whole record names pasted from a header
export function readSelectors(input: string): { selectors: string[]; invalid: string[] } {
  const selectors: string[] = []
  const invalid: string[] = []
  for (const part of input.toLowerCase().split(/[\s,;]+/)) {
    const name = part
      .replace(/^s=/, "")
      .replace(/\._domainkey\b.*$/, "")
      .replace(/\.$/, "")
    if (!name) continue
    if (/^(?!-)[a-z0-9_-]{1,63}(?:\.[a-z0-9_-]{1,63})*$/.test(name)) selectors.push(name)
    else invalid.push(part)
  }
  return { selectors: [...new Set(selectors)], invalid }
}
