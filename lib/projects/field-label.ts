const ACRONYMS: Record<string, string> = {
  acl: "ACL",
  asn: "ASN",
  cidr: "CIDR",
  cve: "CVE",
  cvss: "CVSS",
  dbm: "dBm",
  dfs: "DFS",
  dns: "DNS",
  eigrp: "EIGRP",
  epss: "EPSS",
  id: "ID",
  ip: "IP",
  ipv4: "IPv4",
  ipv6: "IPv6",
  mac: "MAC",
  mcs: "MCS",
  ms: "ms",
  mtu: "MTU",
  mw: "mW",
  ospf: "OSPF",
  qr: "QR",
  snr: "SNR",
  ssid: "SSID",
  tls: "TLS",
  ttl: "TTL",
  url: "URL",
  utc: "UTC",
  vlan: "VLAN",
  vlans: "VLANs",
}

// "firstUsable" and "first_usable" both read as "First usable"
export function fieldLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase())
  if (words.length === 0) return key
  return words
    .map((w, i) => {
      // an imported key can be the name of something every object has
      if (Object.hasOwn(ACRONYMS, w)) return ACRONYMS[w]
      return i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w
    })
    .join(" ")
}

// eight lines of "Is loopback: false" become one that says what an address is not
export function foldFlags(record: Record<string, unknown>): Record<string, unknown> {
  const isFlag = ([key, value]: [string, unknown]) =>
    /^is[A-Z]/.test(key) && typeof value === "boolean"
  const entries = Object.entries(record)
  const flags = entries.filter(isFlag)
  if (flags.length < 3) return record
  const named = (wanted: boolean) =>
    flags
      .filter(([, value]) => value === wanted)
      .map(([key]) => fieldLabel(key.slice(2)))
      .map((label) => (/^[A-Z][a-z]/.test(label) ? label.toLowerCase() : label))
  const [is, isNot] = [named(true), named(false)]
  return {
    ...Object.fromEntries(entries.filter((entry) => !isFlag(entry))),
    ...(is.length > 0 && { is }),
    ...(isNot.length > 0 && { isNot }),
  }
}
