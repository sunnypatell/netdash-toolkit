import suffixes from "./suffixes.json"

// the part of a host name someone registers: www.example.co.uk is example.co.uk

// the icann section of the public suffix list; the private one names hosting platforms, not registries
const ZONES: Partial<Record<string, string>> = suffixes.zones

const rulesByTld = new Map<string, Set<string>>()

function rulesFor(tld: string): Set<string> {
  let rules = rulesByTld.get(tld)
  if (!rules) {
    rules = new Set(ZONES[tld]?.split(" "))
    rulesByTld.set(tld, rules)
  }
  return rules
}

// how many labels at the end belong to a registry, by the list's own matching rules
function suffixLength(labels: readonly string[]): number {
  const rules = rulesFor(labels[labels.length - 1])
  let longest = 1
  for (let size = 2; size <= labels.length && rules.size > 0; size++) {
    const [first, ...rest] = labels.slice(-size, -1)
    if (rules.has(`!${[first, ...rest].join(".")}`)) return size - 1
    if (rules.has([first, ...rest].join(".")) || rules.has(["*", ...rest].join("."))) longest = size
  }
  return longest
}

export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, "").split(".")
  return labels.slice(-suffixLength(labels) - 1).join(".")
}
