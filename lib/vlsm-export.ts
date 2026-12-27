import { safeName } from "@/lib/cidr-export"
import { formatCount, percentOf } from "@/lib/cidr-workbench"
import { toCsv } from "@/lib/csv"
import {
  bigIntToAddress,
  blockSize,
  formatBlock,
  lastAddress,
  widthOf,
  type Block,
} from "@/lib/net/cidr"
import { prefixToNetmask } from "@/lib/network-utils"
import { freeBlocks, type Plan, type PlannedSubnet } from "@/lib/vlsm-utils"

const text = (block: Block, value: bigint) => bigIntToAddress(value, block.version)
const lines = (rows: readonly string[]) => rows.join("\n") + "\n"

export const gatewayText = (subnet: PlannedSubnet): string =>
  subnet.gateway === null ? "" : text(subnet.block, subnet.gateway)

export const rangeText = ({ block, first, last }: PlannedSubnet): string =>
  first === last ? text(block, first) : `${text(block, first)} - ${text(block, last)}`

// a /31 or /32 has no broadcast address, and ipv6 has none at all
const broadcastText = ({ block }: PlannedSubnet): string =>
  block.version === 4 && block.prefix < 31 ? text(block, lastAddress(block)) : ""

export function planCsv(plan: Plan): string {
  return toCsv(
    [
      "Name",
      "Subnet",
      "First address",
      "Last address",
      "Gateway",
      "Broadcast",
      "Netmask",
      "Hosts asked",
      "Planned for",
      "Usable",
      "Spare",
      "Note",
    ],
    plan.subnets.map((subnet) => [
      subnet.name,
      formatBlock(subnet.block),
      text(subnet.block, subnet.first),
      text(subnet.block, subnet.last),
      gatewayText(subnet),
      broadcastText(subnet),
      subnet.block.version === 4 ? prefixToNetmask(subnet.block.prefix) : "",
      subnet.hosts,
      subnet.needed,
      subnet.usable,
      subnet.spare,
      subnet.note,
    ])
  )
}

export function planJson(plan: Plan) {
  return {
    parent: formatBlock(plan.parent),
    subnets: plan.subnets.map((subnet) => ({
      name: subnet.name,
      subnet: formatBlock(subnet.block),
      first: text(subnet.block, subnet.first),
      last: text(subnet.block, subnet.last),
      gateway: gatewayText(subnet) || null,
      hosts: subnet.hosts ?? null,
      usable: subnet.usable,
      note: subnet.note ?? null,
    })),
    free: plan.free.map(formatBlock),
  }
}

export function planMarkdown(plan: Plan): string {
  const { blocks, rest } = freeBlocks(plan)
  const free = [...blocks.map(formatBlock), ...(rest ? [`the rest of ${rest}`] : [])]
  const cell = (value: string) => value.replace(/[\\|]/g, "\\$&")
  const row = (cells: string[]) => `| ${cells.map(cell).join(" | ")} |`
  return lines([
    `## Subnets of ${formatBlock(plan.parent)}`,
    "",
    row(["Name", "Subnet", "Range", "Gateway", "Usable", "Note"]),
    row(["---", "---", "---", "---", "---:", "---"]),
    ...plan.subnets.map((subnet) =>
      row([
        subnet.name,
        formatBlock(subnet.block),
        rangeText(subnet),
        gatewayText(subnet),
        subnet.usable === null ? "" : formatCount(subnet.usable),
        subnet.note ?? "",
      ])
    ),
    "",
    plan.free.length === 0
      ? "Free: nothing left."
      : `Free: ${free.join(", ")} (${percentOf(blockSize(plan.parent) - plan.used, blockSize(plan.parent))}).`,
  ])
}

// config names are short and plain, and two subnets may share one
function uniqueNames(subnets: readonly PlannedSubnet[], clean: (name: string) => string): string[] {
  const names = subnets.map((subnet) => clean(subnet.name))
  // a number must not lead to a name that somebody typed
  const taken = new Set(names)
  return names.map((name, index) => {
    if (names.indexOf(name) === index) return name
    let count = 2
    while (taken.has(`${name}_${count}`)) count++
    taken.add(`${name}_${count}`)
    return `${name}_${count}`
  })
}

// a pasted ? opens the ios help instead of being typed
const describe = (name: string) => name.replace(/\?/g, "").slice(0, 200)

export function ciscoInterfaces(plan: Plan): string {
  const rows = ["! VLAN numbers are placeholders, change them to yours"]
  let vlan = 0
  for (const subnet of plan.subnets) {
    const { block } = subnet
    if (subnet.gateway === null) {
      rows.push(`! ${describe(subnet.name)}: ${formatBlock(block)} has no gateway address`)
      continue
    }
    vlan += 10
    const address = gatewayText(subnet)
    rows.push(
      `interface Vlan${vlan}`,
      ` description ${describe(subnet.name)}`,
      block.version === 4
        ? ` ip address ${address} ${prefixToNetmask(block.prefix)}`
        : ` ipv6 address ${address}/${block.prefix}`,
      " no shutdown",
      "!"
    )
  }
  return lines(rows)
}

export function ciscoDhcp(plan: Plan): string {
  const pools = plan.subnets.filter((subnet) => subnet.gateway !== null)
  const names = uniqueNames(pools, (name) => safeName(name, "POOL"))
  return lines([
    ...pools.map((subnet) => `ip dhcp excluded-address ${gatewayText(subnet)}`),
    ...pools.flatMap((subnet, index) => [
      "!",
      `ip dhcp pool ${names[index]}`,
      ` network ${text(subnet.block, subnet.block.base)} ${prefixToNetmask(subnet.block.prefix)}`,
      ` default-router ${gatewayText(subnet)}`,
    ]),
  ])
}

export function terraformMap(plan: Plan): string {
  // ${ and %{ open a template inside an hcl string
  const quote = (value: string) => JSON.stringify(value.replace(/([$%])\{/g, "$1$1{"))
  const names = uniqueNames(plan.subnets, (name) => name)
  return lines([
    "locals {",
    "  subnets = {",
    ...plan.subnets.map((subnet, i) => `    ${quote(names[i])} = "${formatBlock(subnet.block)}"`),
    "  }",
    "}",
  ])
}

export interface PlanSnippet {
  id: string
  label: string
  build: (plan: Plan) => string
  // null when the format has nothing to say about this plan
  blocked: (plan: Plan) => string | null
}

const needsGateway = (plan: Plan) =>
  plan.subnets.some((subnet) => subnet.gateway !== null)
    ? null
    : "None of these subnets has a gateway. Choose first or last above."

export const PLAN_SNIPPETS: readonly PlanSnippet[] = [
  { id: "markdown", label: "Markdown table", build: planMarkdown, blocked: () => null },
  {
    id: "svi",
    label: "Cisco VLAN interfaces",
    build: ciscoInterfaces,
    blocked: needsGateway,
  },
  {
    id: "dhcp",
    label: "Cisco DHCP pools",
    build: ciscoDhcp,
    blocked: (plan) =>
      widthOf(plan.parent.version) === 128
        ? "These pools are IPv4 only. Hosts in an IPv6 /64 usually address themselves."
        : needsGateway(plan),
  },
  { id: "terraform", label: "Terraform map", build: terraformMap, blocked: () => null },
]
