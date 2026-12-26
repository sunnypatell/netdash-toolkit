import { Activity, BookOpen, Code, Network, Search, Server, type LucideIcon } from "lucide-react"
import { addressingTools } from "@/lib/registry/addressing"
import { designTools } from "@/lib/registry/design"
import { developerTools } from "@/lib/registry/developer"
import { investigateTools } from "@/lib/registry/investigate"
import { measureTools } from "@/lib/registry/measure"
import { referenceTools } from "@/lib/registry/reference"
import type { ToolCategory, ToolDefinition } from "@/lib/registry/types"

export type {
  ProjectItemType,
  ToolCategory,
  ToolDefinition,
  ToolRuntime,
} from "@/lib/registry/types"

// true when the tool never leaves the device
export function isOffline(tool: ToolDefinition): boolean {
  return tool.runtime?.offline !== false
}

export function offlineToolCount(): number {
  return tools.filter(isOffline).length
}

export interface CategoryDefinition {
  id: ToolCategory
  label: string
  icon: LucideIcon
  description: string
}

export const categories: CategoryDefinition[] = [
  {
    id: "investigate",
    label: "Investigate",
    icon: Search,
    description: "Who runs it, where it lives, and what it exposes",
  },
  {
    id: "measure",
    label: "Measure",
    icon: Activity,
    description: "Real probes, from this machine or cities worldwide",
  },
  {
    id: "addressing",
    label: "Addressing",
    icon: Network,
    description: "Subnets, prefixes, IPv6 and MAC arithmetic",
  },
  {
    id: "design",
    label: "Design and config",
    icon: Server,
    description: "Switch, router and radio config, cabling and capacity",
  },
  {
    id: "reference",
    label: "Reference",
    icon: BookOpen,
    description: "Registries and tables, searchable offline",
  },
  {
    id: "developer",
    label: "Developer",
    icon: Code,
    description: "Encoders, decoders and generators",
  },
]

// in the order the home page and the navigation show them
export const tools: ToolDefinition[] = [
  ...investigateTools,
  ...measureTools,
  ...addressingTools,
  ...designTools,
  ...referenceTools,
  ...developerTools,
]

// standalone nav items, not tools. everything renders from this registry; there is no other list.

export function getToolBySlug(slug: string): ToolDefinition | undefined {
  return tools.find((t) => t.slug === slug)
}

export function getToolsByCategory(category: ToolCategory): ToolDefinition[] {
  return tools.filter((t) => t.category === category)
}

export function getPopularTools(): ToolDefinition[] {
  return tools.filter((t) => t.popular)
}

export function categoryLabelOf(tool: ToolDefinition): string {
  return categories.find((c) => c.id === tool.category)?.label ?? tool.category
}

// ranked, not just filtered: results used to come back in registry declaration
// order, so searching "subnet" did not put Subnet Calculator first.
function matchScore(tool: ToolDefinition, q: string): number {
  const label = tool.label.toLowerCase()
  const title = tool.title.toLowerCase()

  if (tool.slug === q) return 100
  if (label === q || title === q) return 90
  if (tool.slug.startsWith(q)) return 80
  if (label.startsWith(q) || title.startsWith(q)) return 70
  if (label.includes(q) || title.includes(q)) return 60
  if (tool.keywords.some((k) => k === q)) return 50
  if (tool.keywords.some((k) => k.startsWith(q))) return 40
  if (tool.keywords.some((k) => k.includes(q))) return 30
  if (tool.description.toLowerCase().includes(q)) return 20
  if (q.length < FUZZY_MIN) return 0
  const { name, keyword } = wordsOf(tool)
  if (name.some((w) => withinOneEdit(q, w))) return 12
  if (keyword.some((w) => withinOneEdit(q, w))) return 10
  return 0
}

// below this a single edit reaches too many words to mean anything
const FUZZY_MIN = 4

const toolWords = new Map<string, { name: string[]; keyword: string[] }>()

const splitWords = (parts: string[]) => [
  ...new Set(
    parts
      .join(" ")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= FUZZY_MIN - 1)
  ),
]

// a near-miss on the tool's own name outranks one on a keyword it merely mentions
function wordsOf(tool: ToolDefinition) {
  let words = toolWords.get(tool.slug)
  if (!words) {
    words = {
      name: splitWords([tool.slug, tool.label, tool.title]),
      keyword: splitWords(tool.keywords),
    }
    toolWords.set(tool.slug, words)
  }
  return words
}

// optimal string alignment: a swapped pair counts once, so "subent" still reaches "subnet"
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
  }
  const [long, short] = a.length > b.length ? [a, b] : [b, a]
  return long.slice(i + 1) === short.slice(i)
}

// engineers type "dns lookup" or "tls cert": every word has to land, and the whole phrase outranks the parts
function queryScore(tool: ToolDefinition, q: string): number {
  const phrase = matchScore(tool, q)
  const words = q.split(/\s+/)
  if (words.length === 1) return phrase
  if (phrase > 0) return PHRASE_BONUS + phrase
  let total = 0
  for (const word of words) {
    const score = matchScore(tool, word)
    if (score === 0) return 0
    total += score
  }
  return total
}

// above any sum of per-word scores a realistic query can reach
const PHRASE_BONUS = 1000

export function searchTools(query: string): ToolDefinition[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ")
  if (!q) return []
  return tools
    .map((tool) => ({ tool, score: queryScore(tool, q) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.tool.label.localeCompare(b.tool.label))
    .map((r) => r.tool)
}

// first six of the same category put cable calculators under the subnet calculator; these are the
// tools an engineer reaches for next, across categories, with the category filling any gap
const RELATED: Record<string, string[]> = {
  "subnet-calculator": [
    "cidr-reference",
    "subnet-mask-converter",
    "vlsm-planner",
    "ip-enumerator",
    "ipv6-tools",
    "ip-converter",
  ],
  "vlsm-planner": ["subnet-calculator", "cidr-reference", "ip-enumerator", "conflict-checker"],
  "cidr-reference": ["subnet-calculator", "subnet-mask-converter", "vlsm-planner"],
  "subnet-mask-converter": ["subnet-calculator", "cidr-reference", "ip-converter"],
  "ipv6-tools": ["subnet-calculator", "ipv6-reference", "mac-formatter"],
  "ipv6-reference": ["ipv6-tools", "subnet-calculator"],
  "ip-converter": ["subnet-calculator", "subnet-mask-converter", "ip-enumerator"],
  "ip-enumerator": ["subnet-calculator", "conflict-checker", "ping-traceroute"],
  "conflict-checker": ["ip-enumerator", "oui-lookup", "mac-formatter"],
  "mac-formatter": ["oui-lookup", "ipv6-tools", "conflict-checker"],
  "oui-lookup": ["mac-formatter", "conflict-checker"],
  "vlan-manager": ["routing-tools", "acl-generator", "wireless-tools"],
  "routing-tools": ["acl-generator", "vlan-manager", "subnet-calculator", "cidr-reference"],
  "acl-generator": ["routing-tools", "port-reference", "protocol-reference", "vlan-manager"],
  "port-reference": ["port-scanner", "protocol-reference", "acl-generator"],
  "port-scanner": ["port-reference", "ping-traceroute", "ssl-checker"],
  "ping-traceroute": ["network-tester", "dns-tools", "port-scanner", "mtu-calculator"],
  "network-tester": ["ping-traceroute", "bandwidth-calculator", "mtu-calculator"],
  "dns-tools": ["whois-lookup", "email-diagnostics", "ssl-checker", "ping-traceroute"],
  "whois-lookup": ["dns-tools", "ssl-checker"],
  "ssl-checker": ["security-headers", "http-headers", "dns-tools", "timestamp-converter"],
  "security-headers": ["http-headers", "ssl-checker", "redirect-checker"],
  "http-headers": ["security-headers", "redirect-checker", "ssl-checker"],
  "redirect-checker": ["http-headers", "url-encoder", "ssl-checker"],
  "email-diagnostics": ["dns-tools", "whois-lookup"],
  "mtu-calculator": ["bandwidth-calculator", "ping-traceroute", "protocol-reference"],
  "bandwidth-calculator": ["data-unit-converter", "mtu-calculator", "uptime-calculator"],
  "data-unit-converter": ["bandwidth-calculator"],
  "uptime-calculator": ["bandwidth-calculator", "timestamp-converter"],
  "jwt-decoder": ["base64-encoder", "timestamp-converter", "json-formatter", "hash-generator"],
  "base64-encoder": ["url-encoder", "hash-generator", "jwt-decoder"],
  "url-encoder": ["base64-encoder", "redirect-checker"],
  "hash-generator": ["password-generator", "base64-encoder"],
  "password-generator": ["random-generator", "hash-generator", "wifi-qr"],
  "wifi-qr": ["password-generator", "wireless-tools"],
  "wireless-tools": ["wifi-qr", "cable-calculator"],
  "timestamp-converter": ["cron-parser", "jwt-decoder"],
  "cron-parser": ["timestamp-converter"],
  "regex-tester": ["json-formatter"],
  "json-formatter": ["jwt-decoder", "regex-tester"],
}

export const RELATED_MAX = 6

export function getRelatedTools(tool: ToolDefinition): ToolDefinition[] {
  const picked = (RELATED[tool.slug] ?? [])
    .map(getToolBySlug)
    .filter((t): t is ToolDefinition => Boolean(t))
  const seen = new Set([tool.slug, ...picked.map((t) => t.slug)])
  const fill = getToolsByCategory(tool.category).filter((t) => !seen.has(t.slug))
  return [...picked, ...fill].slice(0, RELATED_MAX)
}

export const relatedToolTable = RELATED
