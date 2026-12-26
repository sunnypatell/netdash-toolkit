import { Activity, BookOpen, Code, Network, Search, Server, type LucideIcon } from "lucide-react"
import { addressingTools } from "@/lib/registry/addressing"
import { designTools } from "@/lib/registry/design"
import { developerTools } from "@/lib/registry/developer"
import { investigateTools } from "@/lib/registry/investigate"
import { measureTools } from "@/lib/registry/measure"
import { referenceTools } from "@/lib/registry/reference"
import type { ToolCategory, ToolDefinition } from "@/lib/registry/types"
import { rankTools } from "@/lib/tool-search"

export type {
  ProjectItemType,
  ToolCategory,
  ToolDefinition,
  ToolRuntime,
} from "@/lib/registry/types"

// nothing typed reaches anyone else; reading this machine's own tables still counts as offline
export function isOffline(tool: ToolDefinition): boolean {
  return tool.runtime?.offline !== false || !tool.runtime.thirdParty?.length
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

export function getToolBySlug(slug: string): ToolDefinition | undefined {
  return tools.find((t) => t.slug === slug)
}

export function getToolsByCategory(category: ToolCategory): ToolDefinition[] {
  return tools.filter((t) => t.category === category)
}

export function categoryLabelOf(tool: ToolDefinition): string {
  return categories.find((c) => c.id === tool.category)?.label ?? tool.category
}

export const searchTools = (query: string): ToolDefinition[] => rankTools(tools, query)

// where someone goes next, across categories
const RELATED: Record<string, string[]> = {
  lookup: [
    "whois-lookup",
    "dns-tools",
    "ping-traceroute",
    "blocklist-check",
    "port-scanner",
    "subdomain-finder",
  ],
  "dns-tools": [
    "dns-propagation",
    "lookup",
    "email-diagnostics",
    "whois-lookup",
    "ssl-checker",
    "dns-record-builder",
  ],
  "whois-lookup": ["lookup", "dns-tools", "lookalike-domains", "subdomain-finder", "ssl-checker"],
  "ssl-checker": [
    "certificate-decoder",
    "security-headers",
    "http-headers",
    "dns-tools",
    "dns-record-builder",
    "subdomain-finder",
  ],
  "email-diagnostics": [
    "dns-record-builder",
    "email-header-analyzer",
    "blocklist-check",
    "dns-tools",
    "lookalike-domains",
    "ssl-checker",
  ],
  "subdomain-finder": ["lookup", "ssl-checker", "dns-tools", "whois-lookup", "lookalike-domains"],
  "lookalike-domains": [
    "lookup",
    "whois-lookup",
    "blocklist-check",
    "subdomain-finder",
    "email-diagnostics",
  ],
  "blocklist-check": [
    "lookup",
    "email-diagnostics",
    "email-header-analyzer",
    "lookalike-domains",
    "ioc-extractor",
  ],
  "cve-lookup": ["port-scanner", "lookup", "ioc-extractor", "security-headers"],
  "ioc-extractor": [
    "lookup",
    "blocklist-check",
    "cve-lookup",
    "email-header-analyzer",
    "redirect-checker",
    "oui-lookup",
  ],
  "email-header-analyzer": [
    "email-diagnostics",
    "ioc-extractor",
    "lookup",
    "lookalike-domains",
    "blocklist-check",
  ],
  "ping-traceroute": ["network-tester", "lookup", "port-scanner", "mtu-calculator", "dns-tools"],
  "dns-propagation": [
    "dns-tools",
    "dns-record-builder",
    "whois-lookup",
    "ssl-checker",
    "ping-traceroute",
    "redirect-checker",
  ],
  "my-connection": [
    "lookup",
    "network-tester",
    "speed-test",
    "blocklist-check",
    "user-agent-parser",
    "ipv6-tools",
  ],
  "speed-test": [
    "my-connection",
    "network-tester",
    "ping-traceroute",
    "bandwidth-calculator",
    "wireless-tools",
  ],
  "port-scanner": [
    "port-reference",
    "cve-lookup",
    "my-connection",
    "lookup",
    "network-tester",
    "ssl-checker",
  ],
  "network-tester": [
    "ping-traceroute",
    "speed-test",
    "my-connection",
    "dns-tools",
    "dns-propagation",
    "ssl-checker",
  ],
  "http-headers": ["security-headers", "redirect-checker", "ssl-checker", "lookup"],
  "security-headers": ["http-headers", "ssl-checker", "redirect-checker", "email-diagnostics"],
  "redirect-checker": [
    "http-headers",
    "lookup",
    "url-encoder",
    "lookalike-domains",
    "security-headers",
  ],
  "subnet-calculator": [
    "cidr-reference",
    "subnet-mask-converter",
    "vlsm-planner",
    "cidr-workbench",
    "ip-enumerator",
    "ipv6-tools",
  ],
  "cidr-workbench": [
    "subnet-calculator",
    "vlsm-planner",
    "ip-enumerator",
    "acl-generator",
    "cidr-reference",
    "subnet-mask-converter",
  ],
  "vlsm-planner": [
    "subnet-calculator",
    "cidr-workbench",
    "vlan-manager",
    "cidr-reference",
    "ip-enumerator",
  ],
  "ip-converter": [
    "ipv6-tools",
    "subnet-calculator",
    "ip-enumerator",
    "subnet-mask-converter",
    "lookup",
  ],
  "ip-enumerator": [
    "cidr-workbench",
    "subnet-calculator",
    "ip-converter",
    "conflict-checker",
    "random-generator",
  ],
  "ipv6-tools": ["ipv6-reference", "subnet-calculator", "mac-formatter", "random-generator"],
  "conflict-checker": ["oui-lookup", "ip-enumerator", "mac-formatter"],
  "random-generator": ["mac-formatter", "oui-lookup", "ipv6-tools", "password-generator"],
  "mac-formatter": ["oui-lookup", "ipv6-tools", "conflict-checker"],
  "subnet-mask-converter": ["cidr-reference", "subnet-calculator", "acl-generator", "ip-converter"],
  "mtu-calculator": [
    "network-calculator",
    "ping-traceroute",
    "bandwidth-calculator",
    "packet-decoder",
  ],
  "bandwidth-calculator": [
    "data-unit-converter",
    "network-calculator",
    "speed-test",
    "uptime-calculator",
  ],
  "cable-calculator": ["wireless-tools", "bandwidth-calculator", "network-calculator"],
  "vlan-manager": ["vlsm-planner", "routing-tools", "acl-generator", "dhcp-options"],
  "routing-tools": ["acl-generator", "cidr-workbench", "vlan-manager", "reference-hub"],
  "acl-generator": [
    "port-reference",
    "subnet-mask-converter",
    "cidr-workbench",
    "routing-tools",
    "vlan-manager",
  ],
  "wireless-tools": ["wifi-qr", "speed-test", "cable-calculator", "dhcp-options"],
  "wifi-qr": ["password-generator", "wireless-tools", "speed-test"],
  "data-unit-converter": ["bandwidth-calculator", "speed-test", "network-calculator"],
  "uptime-calculator": ["network-tester", "timestamp-converter", "bandwidth-calculator"],
  "network-calculator": [
    "bandwidth-calculator",
    "mtu-calculator",
    "ping-traceroute",
    "speed-test",
    "subnet-calculator",
  ],
  "dhcp-options": ["vlan-manager", "wireless-tools", "packet-decoder", "oui-lookup"],
  "dns-record-builder": [
    "email-diagnostics",
    "dns-propagation",
    "dns-tools",
    "ssl-checker",
    "certificate-decoder",
  ],
  "reference-hub": [
    "protocol-reference",
    "port-reference",
    "cidr-reference",
    "ipv6-reference",
    "dns-tools",
    "packet-decoder",
  ],
  "oui-lookup": ["mac-formatter", "conflict-checker", "ipv6-tools", "random-generator"],
  "port-reference": ["port-scanner", "protocol-reference", "acl-generator", "reference-hub"],
  "cidr-reference": [
    "subnet-calculator",
    "subnet-mask-converter",
    "vlsm-planner",
    "cidr-workbench",
  ],
  "protocol-reference": [
    "packet-decoder",
    "reference-hub",
    "ping-traceroute",
    "mtu-calculator",
    "port-reference",
    "acl-generator",
  ],
  "ipv6-reference": ["ipv6-tools", "subnet-calculator", "reference-hub"],
  "user-agent-parser": ["my-connection", "http-headers", "ioc-extractor"],
  "hash-generator": [
    "ioc-extractor",
    "base64-encoder",
    "certificate-decoder",
    "password-generator",
  ],
  "password-generator": ["wifi-qr", "hash-generator", "random-generator"],
  "base64-encoder": ["url-encoder", "jwt-decoder", "certificate-decoder", "hash-generator"],
  "url-encoder": ["redirect-checker", "base64-encoder", "http-headers"],
  "json-formatter": ["jwt-decoder", "regex-tester", "base64-encoder"],
  "jwt-decoder": ["timestamp-converter", "base64-encoder", "json-formatter", "certificate-decoder"],
  "timestamp-converter": ["cron-parser", "jwt-decoder", "uptime-calculator"],
  "cron-parser": ["timestamp-converter", "uptime-calculator", "regex-tester"],
  "regex-tester": ["ioc-extractor", "json-formatter", "url-encoder"],
  "color-converter": ["lorem-generator", "random-generator"],
  "lorem-generator": ["random-generator", "password-generator", "color-converter"],
  "certificate-decoder": [
    "ssl-checker",
    "hash-generator",
    "jwt-decoder",
    "base64-encoder",
    "dns-record-builder",
  ],
  "packet-decoder": [
    "protocol-reference",
    "port-reference",
    "certificate-decoder",
    "oui-lookup",
    "dns-tools",
    "mtu-calculator",
  ],
}

export const RELATED_MAX = 6

export const getRelatedTools = (tool: ToolDefinition): ToolDefinition[] =>
  (RELATED[tool.slug] ?? []).map(getToolBySlug).filter((t): t is ToolDefinition => Boolean(t))

export const relatedToolTable = RELATED
