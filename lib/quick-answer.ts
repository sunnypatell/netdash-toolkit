import { describeCron, isCronMacro } from "@/lib/cron"
import { classifyIPv6 } from "@/lib/ipv6-address"
import { parseMac } from "@/lib/mac-format"
import {
  calculateIPv4Subnet,
  compressIPv6,
  expandIPv6,
  isValidIPv4,
  isValidIPv6,
  netmaskToPrefix,
  parsePrefixText,
} from "@/lib/network-utils"

// recognises what someone pasted into search and answers it on the spot, offline:
// nothing here may touch the network, because the home page promises it never does

export type QuickAnswerKind =
  "ipv4-network" | "ipv4-address" | "ipv6" | "mac" | "port" | "timestamp" | "cron" | "domain"

export interface QuickAnswer {
  kind: QuickAnswerKind
  // what was recognised, in plain words
  title: string
  facts: Array<{ label: string; value: string }>
  // the tool that owns this input first, opened with the input already filled in
  actions: Array<{ slug: string; label: string; href: string }>
  // an ipv4 address and its prefix, drawn as a bit ruler
  bits?: { address: string; prefix: number }
}

const href = (slug: string, params?: Record<string, string>) =>
  `/tools/${slug}/${params ? `?${new URLSearchParams(params)}` : ""}`

const count = (n: number) => n.toLocaleString("en-US")

function ipv4Network(ip: string, prefix: number): QuickAnswer {
  const r = calculateIPv4Subnet(ip, prefix)
  const facts = [
    { label: "Network", value: `${r.network}/${prefix}` },
    { label: "Mask", value: r.netmask },
  ]
  if (prefix <= 30) {
    facts.push(
      { label: "Usable range", value: `${r.firstHost} to ${r.lastHost}` },
      { label: "Broadcast", value: r.broadcast }
    )
  }
  facts.push({ label: "Usable hosts", value: count(r.hostCount) })
  return {
    kind: "ipv4-network",
    title: `IPv4 network ${r.network}/${prefix}`,
    facts,
    bits: { address: ip, prefix },
    actions: [
      {
        slug: "subnet-calculator",
        label: "Open in Subnet Calculator",
        href: href("subnet-calculator", { ip, prefix: String(prefix) }),
      },
      { slug: "vlsm-planner", label: "Split it with the VLSM Planner", href: href("vlsm-planner") },
    ],
  }
}

function ipv4Address(ip: string): QuickAnswer {
  const r = calculateIPv4Subnet(ip, 32)
  const scope = r.isLoopback
    ? "Loopback"
    : r.isLinkLocal
      ? "Link-local"
      : r.isMulticast
        ? "Multicast"
        : r.isPrivate
          ? "Private (RFC 1918)"
          : "Public"
  return {
    kind: "ipv4-address",
    title: `IPv4 address ${ip}`,
    facts: [
      { label: "Scope", value: scope },
      { label: "In its /24", value: calculateIPv4Subnet(ip, 24).cidr },
    ],
    actions: [
      {
        slug: "subnet-calculator",
        label: "Open in Subnet Calculator",
        href: href("subnet-calculator", { ip, prefix: "24" }),
      },
      {
        slug: "ip-converter",
        label: "Convert to binary, hex or integer",
        href: href("ip-converter", { value: ip }),
      },
      { slug: "whois-lookup", label: "Look up who owns it", href: href("whois-lookup", { q: ip }) },
    ],
  }
}

function ipv6(address: string, prefix: number | null): QuickAnswer {
  const kind = classifyIPv6(address)
  return {
    kind: "ipv6",
    title: `IPv6 address ${compressIPv6(address)}${prefix === null ? "" : `/${prefix}`}`,
    facts: [
      { label: "Compressed", value: compressIPv6(address) },
      { label: "Expanded", value: expandIPv6(address) },
      { label: "Type", value: kind.type },
    ],
    actions: [
      {
        slug: "subnet-calculator",
        label: "Open in Subnet Calculator",
        href: href("subnet-calculator", {
          tab: "ipv6",
          ip6: address,
          prefix6: String(prefix ?? 64),
        }),
      },
      {
        slug: "ipv6-tools",
        label: "Open in IPv6 Tools",
        href: href("ipv6-tools", { ip6: address }),
      },
    ],
  }
}

function mac(input: string): QuickAnswer | null {
  const info = parseMac(input)
  if (!info) return null
  return {
    kind: "mac",
    title: `MAC address ${info.colon}`,
    facts: [
      { label: "Cisco", value: info.cisco },
      { label: "OUI", value: info.oui },
      {
        label: "Kind",
        value: `${info.isMulticast ? "Multicast" : "Unicast"}, ${info.isLocallyAdministered ? "locally administered" : "vendor assigned"}`,
      },
    ],
    actions: [
      {
        slug: "oui-lookup",
        label: "Find the vendor",
        href: href("oui-lookup", { mac: info.colon }),
      },
      { slug: "mac-formatter", label: "Reformat it", href: href("mac-formatter") },
    ],
  }
}

function timestamp(digits: string): QuickAnswer {
  const unit = digits.length === 13 ? "ms" : "s"
  const ms = unit === "ms" ? Number(digits) : Number(digits) * 1000
  return {
    kind: "timestamp",
    title: `Unix time in ${unit === "ms" ? "milliseconds" : "seconds"}`,
    facts: [{ label: "UTC", value: new Date(ms).toISOString().replace(".000Z", "Z") }],
    actions: [
      {
        slug: "timestamp-converter",
        label: "Open in Timestamp Converter",
        href: href("timestamp-converter", { ts: digits, unit }),
      },
    ],
  }
}

function cron(expression: string): QuickAnswer | null {
  const { description } = describeCron(expression)
  if (!description) return null
  return {
    kind: "cron",
    title: "Cron expression",
    facts: [{ label: "Runs", value: description }],
    actions: [
      {
        slug: "cron-parser",
        label: "See the next runs",
        href: href("cron-parser", { cron: expression }),
      },
    ],
  }
}

function domain(name: string): QuickAnswer {
  return {
    kind: "domain",
    title: `Domain ${name}`,
    facts: [],
    actions: [
      { slug: "dns-tools", label: "Look up its DNS records", href: href("dns-tools", { name }) },
      {
        slug: "whois-lookup",
        label: "Look up its registration",
        href: href("whois-lookup", { q: name }),
      },
    ],
  }
}

const CRON_FIELD = /^[\d*/,\-?LW#a-z]+$/i
const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i

export function quickAnswer(raw: string): QuickAnswer | null {
  const q = raw.trim()
  if (!q || q.length > 200) return null
  try {
    // 10.0.0.0/22 and 10.0.0.0 255.255.252.0
    const cidr = /^(\d{1,3}(?:\.\d{1,3}){3})\s*(?:\/\s*(\S+)|\s+(\d{1,3}(?:\.\d{1,3}){3}))$/.exec(q)
    if (cidr && isValidIPv4(cidr[1])) {
      const prefix = cidr[2] !== undefined ? parsePrefixText(cidr[2], 32) : netmaskToPrefix(cidr[3])
      if (prefix !== null) return ipv4Network(cidr[1], prefix)
    }
    if (isValidIPv4(q)) return ipv4Address(q)

    const v6 = /^([0-9a-f:.]+)(?:\/(\d{1,3}))?$/i.exec(q)
    if (v6 && v6[1].includes(":") && isValidIPv6(v6[1])) {
      const prefix = v6[2] === undefined ? null : parsePrefixText(v6[2], 128)
      if (v6[2] === undefined || prefix !== null) return ipv6(v6[1], prefix)
    }

    const asMac = mac(q)
    if (asMac) return asMac

    if (/^\d+$/.test(q)) {
      const n = Number(q)
      if (q.length <= 5 && n >= 1 && n <= 65535) {
        return {
          kind: "port",
          title: `Port ${n}`,
          facts: [],
          actions: [
            {
              slug: "port-reference",
              label: "See what runs on it",
              href: href("port-reference", { q: String(n) }),
            },
          ],
        }
      }
      if (q.length === 10 || q.length === 13) return timestamp(q)
      return null
    }

    const fields = q.split(/\s+/)
    if (
      isCronMacro(q) ||
      ((fields.length === 5 || fields.length === 6) && fields.every((f) => CRON_FIELD.test(f)))
    ) {
      const answer = cron(q)
      if (answer) return answer
    }

    if (DOMAIN.test(q)) return domain(q.toLowerCase())
  } catch {
    // a recogniser that throws on odd input must never break the search box
  }
  return null
}
