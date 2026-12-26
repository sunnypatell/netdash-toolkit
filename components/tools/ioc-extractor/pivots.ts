import type { Indicator } from "@/lib/ioc"

export interface Pivot {
  label: string
  href: string
}

// both services index these three only, so a sha-512 link would always come back empty
const HASHES = new Set<Indicator["type"]>(["md5", "sha1", "sha256"])

const virusTotal = (value: string): Pivot => ({
  label: "VirusTotal",
  // the search page decodes its path twice
  href: `https://www.virustotal.com/gui/search/${encodeURIComponent(encodeURIComponent(value))}`,
})

const ATTACK_PAGES: Record<string, string> = {
  T: "techniques",
  TA: "tactics",
  G: "groups",
  S: "software",
  M: "mitigations",
  C: "campaigns",
}

// the page about the thing itself, opened from its value
export function pageOf({ type, value }: Indicator): string | null {
  switch (type) {
    case "ipv4":
    case "ipv6":
    case "cidr":
    case "domain":
    case "asn":
      return `/tools/lookup/?q=${encodeURIComponent(value)}`
    case "cve":
      return `/tools/cve-lookup/?q=${encodeURIComponent(value)}`
    case "mac":
      return `/tools/oui-lookup/?mac=${encodeURIComponent(value)}`
    case "attack": {
      const kind = ATTACK_PAGES[/^[A-Z]+/.exec(value)![0]]
      return `https://attack.mitre.org/${kind}/${value.replace(".", "/")}/`
    }
    default:
      return null
  }
}

// other places that know something about it; nothing is sent until one is opened
export function pivotsOf({ type, value }: Indicator): Pivot[] {
  if (HASHES.has(type)) {
    return [
      virusTotal(value),
      {
        label: "MalwareBazaar",
        href: `https://bazaar.abuse.ch/browse.php?search=${encodeURIComponent(`${type}:${value}`)}`,
      },
    ]
  }
  switch (type) {
    case "ipv4":
    case "ipv6":
    case "domain":
      return [virusTotal(value)]
    case "url":
      return [
        ...(/^https?:/i.test(value)
          ? [
              {
                label: "Redirects",
                href: `/tools/redirect-checker/?url=${encodeURIComponent(value)}`,
              },
            ]
          : []),
        virusTotal(value),
      ]
    case "email":
      return [
        {
          label: "Mail setup",
          href: `/tools/email-diagnostics/?q=${encodeURIComponent(value.slice(value.lastIndexOf("@") + 1))}`,
        },
      ]
    case "btc":
      return [{ label: "mempool.space", href: `https://mempool.space/address/${value}` }]
    case "eth":
      return [{ label: "Etherscan", href: `https://etherscan.io/address/${value}` }]
    default:
      return []
  }
}
