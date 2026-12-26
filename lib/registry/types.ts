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
  // a dated copy of a result. many tools save one and none loads it back
  | "report"
  | "other"

// a test derives this from the source, so it cannot drift from what a tool really does
export interface ToolRuntime {
  // false when the tool performs network i/o of any kind
  offline: boolean
  // hosts that receive user input, so the ui can say so before a request
  thirdParty?: string[]
  // capabilities that only exist in the desktop build, named honestly
  desktopOnly?: string[]
  // the disclosure says "sends what you enter when you run it". these are for tools where that is
  // not the truth: asked on opening the page or a link, or something else is what goes out
  starts?: "open" | "link"
  sends?: string
  // replaces the sentence in the desktop app, where the tool asks less of others
  onDesktop?: string
  // one of the desktop extras reaches the host someone names in it
  desktopTarget?: boolean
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
  // set only when the component actually renders SaveToProject or SaveReport; the registry
  // must not promise persistence the tool doesn't implement
  projectItemType?: ProjectItemType
  keywords: string[] // drives search
  // omitted means fully offline; declare it whenever the tool leaves the device
  runtime?: ToolRuntime
  // what stays on the page because it can be private, so a copied link must not promise it
  notInLink?: string
}
