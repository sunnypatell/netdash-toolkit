import type { LucideIcon } from "lucide-react"

export type ToolCategory =
  "investigate" | "measure" | "addressing" | "design" | "reference" | "developer"

export type ProjectItemType =
  | "subnet"
  | "vlsm"
  | "vlan"
  | "acl"
  | "dns"
  | "route"
  | "routing"
  | "mtu"
  | "ipv6"
  | "conflict"
  | "oui"
  | "port-scan"
  | "wireless"
  | "cable"
  | "wifi-qr"
  | "ip-converter"
  | "ip-range"
  | "random-gen"
  | "bandwidth"
  | "ssl-check"
  | "whois"
  | "email-diag"
  | "other"

// a test derives this from the source, so it cannot drift from what a tool really does
export interface ToolRuntime {
  // false when the tool performs network i/o of any kind
  offline: boolean
  // hosts that receive user input, so the ui can say so before a request
  thirdParty?: string[]
  // capabilities that only exist in the desktop build, named honestly
  desktopOnly?: string[]
}

export interface ToolDefinition {
  slug: string // url segment under /tools/, and the only tool id anywhere
  label: string // sidebar label
  title: string // full title for dashboard/about
  description: string
  icon: LucideIcon
  category: ToolCategory
  features: string[]
  popular?: boolean
  // set only when the component actually renders SaveToProject; the registry
  // must not promise persistence the tool doesn't implement
  projectItemType?: ProjectItemType
  keywords: string[] // drives search
  // omitted means fully offline; declare it whenever the tool leaves the device
  runtime?: ToolRuntime
}
