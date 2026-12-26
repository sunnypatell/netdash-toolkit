import { toCsv } from "@/lib/csv"
import type { DownloadMime } from "@/lib/download"
import {
  bigIntToAddress,
  blockSize,
  formatBlock,
  halvesOf,
  lastAddress,
  type Block,
} from "@/lib/net/cidr"
import { intToIpv4, prefixToMaskInt, prefixToNetmask } from "@/lib/network-utils"

export type RuleAction = "allow" | "deny"

export interface ExportOptions {
  name: string
  action: RuleAction
  // one port or a range, tcp
  port: string
}

export interface PrefixExport {
  id: string
  label: string
  uses: ReadonlyArray<keyof ExportOptions>
  extension: string
  mime: DownloadMime
  build: (blocks: readonly Block[], options: ExportOptions) => string
  note?: (blocks: readonly Block[], options: ExportOptions) => string | null
}

const v4 = (blocks: readonly Block[]) => blocks.filter((block) => block.version === 4)
const v6 = (blocks: readonly Block[]) => blocks.filter((block) => block.version === 6)
const lines = (rows: readonly string[]) => rows.join("\n") + "\n"

// letters, digits, dash and underscore, starting with a letter: what all of these accept
export function safeName(name: string, fallback = "PREFIXES"): string {
  const clean = name.trim().replace(/[^A-Za-z0-9_-]+/g, "_")
  if (!/[A-Za-z0-9]/.test(clean)) return fallback
  return /^[A-Za-z]/.test(clean) ? clean : `L_${clean}`
}

export function parsePort(text: string): { from: number; to: number } | null {
  const match = /^\s*(\d{1,5})(?:\s*-\s*(\d{1,5}))?\s*$/.exec(text)
  if (!match) return null
  const from = Number(match[1])
  const to = Number(match[2] ?? match[1])
  return from <= to && to <= 65535 ? { from, to } : null
}

function wildcardTerm(block: Block): string {
  const base = bigIntToAddress(block.base, 4)
  if (block.prefix === 0) return "any"
  if (block.prefix === 32) return `host ${base}`
  return `${base} ${intToIpv4(~prefixToMaskInt(block.prefix) >>> 0)}`
}

// ipset cannot store a /0, so it goes in as its two halves
const withoutZero = (blocks: readonly Block[]) =>
  blocks.flatMap((block) => (block.prefix === 0 ? halvesOf(block)! : [block]))

// converting or splitting a list that repeats itself repeats prefixes, which aws refuses
const distinct = (blocks: readonly Block[]) => [
  ...new Map(blocks.map((block) => [formatBlock(block), block])).values(),
]

const IPSET_DEFAULT_MAX = 65_536
const AWS_RULE_QUOTA = 60

export const PREFIX_EXPORTS: readonly PrefixExport[] = [
  {
    id: "plain",
    label: "Plain list",
    uses: [],
    extension: "txt",
    mime: "text/plain",
    build: (blocks) => lines(blocks.map(formatBlock)),
  },
  {
    id: "csv",
    label: "CSV",
    uses: [],
    extension: "csv",
    mime: "text/csv",
    build: (blocks) =>
      toCsv(
        ["Prefix", "First address", "Last address", "Addresses", "Netmask"],
        blocks.map((block) => [
          formatBlock(block),
          bigIntToAddress(block.base, block.version),
          bigIntToAddress(lastAddress(block), block.version),
          blockSize(block).toString(),
          block.version === 4 ? prefixToNetmask(block.prefix) : "",
        ])
      ),
  },
  {
    id: "prefix-list",
    label: "Cisco prefix-list",
    uses: ["name", "action"],
    extension: "txt",
    mime: "text/plain",
    build: (blocks, { name, action }) => {
      const list = safeName(name)
      const verb = action === "allow" ? "permit" : "deny"
      const family = (command: string, members: readonly Block[], rest: string) => {
        if (members.length === 0) return []
        const rows = members.map((block) => `${verb} ${formatBlock(block)}`)
        // an unmatched route is denied, so a deny list has to let the rest through
        if (action === "deny") rows.push(`permit ${rest}`)
        return rows.map(
          (row, index) => `${command} prefix-list ${list} seq ${(index + 1) * 5} ${row}`
        )
      }
      return lines([
        ...family("ip", v4(blocks), "0.0.0.0/0 le 32"),
        ...family("ipv6", v6(blocks), "::/0 le 128"),
      ])
    },
    note: () =>
      "Each line matches that exact length. Add le 32, or le 128 for IPv6, to match longer routes too.",
  },
  {
    id: "acl",
    label: "Cisco ACL",
    uses: ["name", "action"],
    extension: "txt",
    mime: "text/plain",
    build: (blocks, { name, action }) => {
      const list = safeName(name)
      const verb = action === "allow" ? "permit" : "deny"
      const four = v4(blocks)
      const six = v6(blocks)
      const open = action === "deny"
      return lines([
        ...(four.length > 0
          ? [
              `ip access-list standard ${list}`,
              ...four.map((block) => ` ${verb} ${wildcardTerm(block)}`),
              ...(open ? [" permit any"] : []),
            ]
          : []),
        // ios refuses one name for both families
        ...(six.length > 0
          ? [
              `ipv6 access-list ${list}-V6`,
              ...six.map((block) => ` ${verb} ipv6 ${formatBlock(block)} any`),
              ...(open ? [" permit ipv6 any any"] : []),
            ]
          : []),
      ])
    },
    note: (_, { action }) =>
      action === "allow"
        ? "An ACL ends with an invisible deny, so everything not listed is blocked."
        : "The last line lets everything else through. Without it the ACL would block all traffic.",
  },
  {
    id: "nginx",
    label: "nginx allow or deny",
    uses: ["action"],
    extension: "conf",
    mime: "text/plain",
    build: (blocks, { action }) =>
      lines([
        ...blocks.map((block) => `${action} ${formatBlock(block)};`),
        ...(action === "allow" ? ["deny all;"] : []),
      ]),
    note: () => "Behind a proxy or CDN, nginx sees the proxy's address unless real_ip is set up.",
  },
  {
    id: "ipset",
    label: "iptables with ipset",
    uses: ["name", "action"],
    extension: "sh",
    mime: "text/plain",
    build: (blocks, { name, action }) => {
      // the kernel caps a set name at 31 characters
      const list = safeName(name).slice(0, 27)
      const target = action === "allow" ? "ACCEPT" : "DROP"
      const family = (inet: string, tool: string, set: string, members: readonly Block[]) => {
        if (members.length === 0) return []
        const size = members.length > IPSET_DEFAULT_MAX ? ` maxelem ${members.length}` : ""
        return [
          `ipset create -exist ${set} hash:net family ${inet}${size}`,
          ...members.map((block) => `ipset add -exist ${set} ${formatBlock(block)}`),
          `${tool} -I INPUT -m set --match-set ${set} src -j ${target}`,
        ]
      }
      return lines([
        ...family("inet", "iptables", `${list}_v4`, withoutZero(v4(blocks))),
        ...family("inet6", "ip6tables", `${list}_v6`, withoutZero(v6(blocks))),
      ])
    },
    note: (_, { action }) =>
      action === "allow"
        ? "This lets these prefixes in and blocks nothing. Add a DROP rule after it to close the rest."
        : null,
  },
  {
    id: "nftables",
    label: "nftables set",
    uses: ["name", "action"],
    extension: "nft",
    mime: "text/plain",
    build: (blocks, { name, action }) => {
      const list = safeName(name).replaceAll("-", "_")
      const verdict = action === "allow" ? "accept" : "drop"
      const families = [
        {
          set: `${list}_v4`,
          type: "ipv4_addr",
          match: "ip saddr",
          members: withoutZero(v4(blocks)),
        },
        {
          set: `${list}_v6`,
          type: "ipv6_addr",
          match: "ip6 saddr",
          members: withoutZero(v6(blocks)),
        },
      ].filter((family) => family.members.length > 0)
      return lines([
        // its own table: loading a policy into an existing chain would replace that chain's policy
        `table inet ${list} {`,
        ...families.flatMap((family) => [
          `  set ${family.set} {`,
          `    type ${family.type}`,
          "    flags interval",
          "    auto-merge",
          "    elements = {",
          ...family.members.map((block) => `      ${formatBlock(block)},`),
          "    }",
          "  }",
        ]),
        "  chain input {",
        "    type filter hook input priority 0; policy accept;",
        ...families.map((family) => `    ${family.match} @${family.set} ${verdict}`),
        "  }",
        "}",
      ])
    },
    note: (_, { action }) =>
      action === "allow"
        ? "This lets these prefixes in and blocks nothing. Add a drop rule to close the rest."
        : "The set sits in a table of its own, so loading it leaves your other rules alone.",
  },
  {
    id: "aws",
    label: "AWS security group JSON",
    uses: ["name", "port"],
    extension: "json",
    mime: "application/json",
    build: (blocks, { name, port }) => {
      const ports = parsePort(port) ?? { from: 443, to: 443 }
      const described = safeName(name)
      const four = distinct(v4(blocks))
      const six = distinct(v6(blocks))
      return (
        JSON.stringify(
          [
            {
              IpProtocol: "tcp",
              FromPort: ports.from,
              ToPort: ports.to,
              ...(four.length > 0 && {
                IpRanges: four.map((b) => ({ CidrIp: formatBlock(b), Description: described })),
              }),
              ...(six.length > 0 && {
                Ipv6Ranges: six.map((b) => ({ CidrIpv6: formatBlock(b), Description: described })),
              }),
            },
          ],
          null,
          2
        ) + "\n"
      )
    },
    note: (blocks) => {
      const most = Math.max(distinct(v4(blocks)).length, distinct(v6(blocks)).length)
      return most > AWS_RULE_QUOTA
        ? `This is ${most.toLocaleString("en-US")} rules, and a security group holds ${AWS_RULE_QUOTA} per direction and family by default. A managed prefix list counts the same way.`
        : "Pass the file to aws ec2 authorize-security-group-ingress as its IP permissions."
    },
  },
  {
    id: "terraform",
    label: "Terraform list",
    uses: [],
    extension: "tfvars",
    mime: "text/plain",
    build: (blocks) => {
      const list = (key: string, members: readonly Block[]) =>
        members.length === 0
          ? []
          : [`${key} = [`, ...members.map((block) => `  "${formatBlock(block)}",`), "]"]
      return lines([...list("cidr_blocks", v4(blocks)), ...list("ipv6_cidr_blocks", v6(blocks))])
    },
  },
]
