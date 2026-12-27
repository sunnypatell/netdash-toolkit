import { COMMON_PORTS, type CategorizedPortEntry, type PortCategory } from "./ports"
import type { PortProtocol } from "./types"

export type { CategorizedPortEntry, PortCategory } from "./ports"

export interface PortRangeEntry {
  start: number
  end: number
  name: string
  alias: string
  assignment: string
}

// rfc 6335 section 6 names them system, user and dynamic; the aliases are the older words
export const PORT_RANGES: readonly PortRangeEntry[] = [
  {
    start: 0,
    end: 1023,
    name: "System Ports",
    alias: "Well Known Ports",
    assignment: "Assigned by IANA. On Unix, listening here needs root or a granted capability.",
  },
  {
    start: 1024,
    end: 49151,
    name: "User Ports",
    alias: "Registered Ports",
    assignment: "Assigned by IANA on request. Any program may listen here.",
  },
  {
    start: 49152,
    end: 65535,
    name: "Dynamic Ports",
    alias: "Private or Ephemeral Ports",
    assignment: "Never assigned. Systems pick from here for the client side of a connection.",
  },
]

export const PORT_CATEGORY_LABELS: Readonly<Record<PortCategory, string>> = {
  web: "Web",
  email: "Email",
  file: "File transfer",
  remote: "Remote access",
  dns: "DNS",
  database: "Database",
  infra: "Infrastructure",
  vpn: "VPN",
  messaging: "Messaging",
  media: "Media and games",
  industrial: "Industrial and medical",
  dev: "Dev and containers",
}

export const CATEGORIZED_PORTS: readonly CategorizedPortEntry[] = [...COMMON_PORTS].sort(
  (a, b) => a.port - b.port
)

const BY_PORT = new Map(CATEGORIZED_PORTS.map((entry) => [entry.port, entry]))

// ports a service counts up to from its own row. # is the count, the names are iana's
const RUNS: readonly {
  first: number
  last: number
  service: string
  description: string
  ianaName: string
  others?: Readonly<Record<number, string>>
}[] = [
  {
    first: 5900,
    last: 5909,
    service: "VNC display #",
    description: "Screen sharing; display 0 is port 5900 and so on",
    ianaName: "unassigned",
    others: {
      5903: "ff-ice",
      5904: "ag-swim",
      5905: "asmgcs",
      5906: "rpas-c2",
      5907: "dsd",
      5908: "ipsma",
      5909: "agma",
    },
  },
  {
    first: 6000,
    last: 6063,
    service: "X11 display #",
    description: "X Window display #; display 0 is port 6000 and so on",
    ianaName: "x11",
  },
  {
    first: 6881,
    last: 6889,
    service: "BitTorrent",
    description: "Clients try 6881 first and count up to 6889",
    ianaName: "unassigned",
    others: { 6888: "muse" },
  },
  {
    first: 33434,
    last: 33523,
    service: "Traceroute",
    description: "Unix traceroute starts at 33434 and adds one with every probe",
    ianaName: "unassigned",
    others: { 33435: "mtrace" },
  },
]

const COUNTED = new Map(
  RUNS.flatMap(({ first, last, service, description, ianaName, others }) =>
    Array.from({ length: last - first }, (_, index) => {
      const port = first + index + 1
      const entry: CategorizedPortEntry = {
        ...BY_PORT.get(first)!,
        port,
        service: service.replace("#", String(index + 1)),
        description: description.replace("#", String(index + 1)),
        ianaName: others?.[port] ?? ianaName,
      }
      return [port, { entry, first }] as const
    })
  )
)

// in use by convention: iana assigned the number to something else, or to nobody
const BY_CONVENTION = new Set([
  902, 1521, 2055, 2082, 2083, 2087, 2181, 2222, 3000, 3128, 4222, 5000, 5001, 5201, 5555, 5601,
  5938, 6443, 6881, 7001, 8000, 8006, 8009, 8081, 8086, 8088, 8089, 8123, 8200, 8291, 8333, 8443,
  8500, 8530, 8531, 8888, 9000, 9042, 9090, 9092, 9200, 9300, 9443, 9993, 10000, 10250, 15672,
  19132, 22000, 25565, 27015, 41641, 50051, 51820,
])

export function isByConvention(port: number): boolean {
  const counted = COUNTED.get(port)
  if (!counted) return BY_CONVENTION.has(port)
  const { ianaName } = counted.entry
  return ianaName === "unassigned" || ianaName !== BY_PORT.get(counted.first)?.ianaName
}

const CLEAR_TEXT = "Logins and data cross the network in clear text."
const NO_LOGIN = "It asks for no login by default, so anyone who connects can read and change data."
const AMPLIFIER =
  "It answers forged requests with larger replies, so open servers get used in DDoS."
const CONTROLLER = "The protocol has no login: whoever connects can read or change the process."

// what goes wrong when one of these is reachable from the internet
const EXPOSURE_RISK: Readonly<Record<number, string>> = {
  7: "It bounces forged packets at a victim, and two such services can be set to answer each other without end.",
  19: AMPLIFIER,
  21: `${CLEAR_TEXT} Use SFTP or FTPS.`,
  22: "Expect constant password guessing. Allow keys only, and limit who can connect.",
  23: `${CLEAR_TEXT} Botnets try default passwords within minutes. Use SSH.`,
  69: "Anyone can fetch files by name, including device configurations with passwords in them.",
  102: CONTROLLER,
  104: "Patient images are readable by anyone who connects. Keep it behind a VPN.",
  111: AMPLIFIER,
  123: "Old servers answer monitoring queries with huge replies. Allow time queries only.",
  135: "Windows remote administration starts here. Block it at the edge.",
  137: AMPLIFIER,
  139: "Old Windows file sharing, a common way in for ransomware. Block it at the edge.",
  161: "Versions 1 and 2c use a clear-text password that is often left as public.",
  389: `${CLEAR_TEXT} Over UDP it is also used in DDoS. Keep directories internal.`,
  427: "Used by the ESXiArgs ransomware to take over VMware hosts. Turn it off.",
  445: "Worms and ransomware spread over it. It should never face the internet.",
  502: CONTROLLER,
  514: "Accepts log lines from anyone, so an attacker can bury or forge evidence.",
  515: "Anyone can print, and old printers can be taken over.",
  554: "Cameras with default or no passwords end up on public listing sites.",
  623: "IPMI 2.0 hands out password hashes to anyone who asks. Keep it on a management network.",
  631: "Anyone can print, and CUPS has had remote code execution bugs.",
  873: "Modules without a password let anyone list and download files.",
  902: "Full control of virtual machines. Keep hypervisors on a management network.",
  1080: "A proxy without a login lets others route abuse through your address.",
  1099: "Often leads to remote code execution. Bind it to localhost.",
  1433: "Constant password guessing, and a login can run commands on the server.",
  1434: AMPLIFIER,
  1521: "Password guessing and listener attacks. Databases belong behind the application.",
  1723: "Its encryption is broken. Move to WireGuard, OpenVPN or IPsec.",
  1883: `${CLEAR_TEXT} Many brokers also allow anonymous access.`,
  1900: AMPLIFIER,
  2049: "Access is decided by client address, which is easy to get wrong. Keep it internal.",
  2181: NO_LOGIN,
  2375: "Anyone who connects is root on the host. Use SSH or the TLS port with client certificates.",
  2379: "Holds every Kubernetes secret. Require client certificates and keep it internal.",
  2404: CONTROLLER,
  3000: "Development servers have no login and may expose source code.",
  3128: "A proxy without a login lets others route abuse through your address.",
  3260: "Exposes whole disks. Keep storage on its own network.",
  3306: "Constant password guessing. Databases belong behind the application.",
  3389: "One of the most common ways in for ransomware. Put it behind a VPN or a gateway.",
  3702: AMPLIFIER,
  4369: "Leads to the Erlang cluster port, where one shared cookie grants code execution.",
  4786: "Lets anyone read or replace the switch configuration. Turn it off with no vstack.",
  5000: "Registries and development servers often have no login.",
  5353: AMPLIFIER,
  5432: "Constant password guessing. Databases belong behind the application.",
  5555: "Gives a shell on the device with no password. Cryptominers look for it.",
  5601: "Shows everything in Elasticsearch unless security is turned on.",
  5683: AMPLIFIER,
  5900: "Weak or missing passwords are common and give full control of the screen.",
  5984: "Older versions let anyone become an admin. Require a login.",
  5985: "Remote PowerShell. Limit it to a management network.",
  5986: "Remote PowerShell. Limit it to a management network.",
  6000: "Anyone who connects can watch the screen and send keystrokes.",
  6379: `${NO_LOGIN} That often becomes a shell on the server.`,
  6443: "Keep the cluster API private, and turn off anonymous access.",
  7001: "WebLogic has a long record of remote code execution bugs. Keep it patched and internal.",
  7547: "Mass router takeovers have used it. Only your provider should reach it.",
  8006: "Full control of virtual machines. Keep hypervisors on a management network.",
  8009: "The Ghostcat bug reads server files through it. Bind it to localhost.",
  8086: "Older versions have no login by default.",
  8088: "Without Kerberos, anyone can submit a job and run commands.",
  8291: "Has been used to take over MikroTik routers. Limit it to trusted addresses.",
  8500: "Without access rules, anyone can register a check that runs a command.",
  8530: "WSUS has had unauthenticated remote code execution. Keep it internal.",
  8531: "WSUS has had unauthenticated remote code execution. Keep it internal.",
  8888: "A notebook without a token is a shell for anyone.",
  9000: "PHP-FPM here runs any script it is told to. Bind it to localhost.",
  9042: "Ships with a well-known default login, or none.",
  9090: "Shows metrics and host names with no login.",
  9092: NO_LOGIN,
  9100: "Anyone can print, or read host metrics from a node exporter.",
  9200: "Before version 8 it asks for no login by default. Exposed indexes are regularly wiped for ransom.",
  10000: "Webmin has had remote code execution bugs. Limit it to trusted addresses.",
  10250: "Can run commands inside pods when anonymous access is on.",
  11211: "No login, and over UDP one of the strongest DDoS amplifiers.",
  11434: "No login: anyone can run models on your hardware.",
  15672: "The default guest login is widely tried. Keep the console internal.",
  16992: "A 2017 bug let anyone log in with an empty password. Update the firmware.",
  20000: CONTROLLER,
  27017: `${NO_LOGIN} Exposed databases are regularly wiped for ransom.`,
  44818: CONTROLLER,
  47808: CONTROLLER,
}

export const riskOf = (port: number): string | null =>
  EXPOSURE_RISK[COUNTED.get(port)?.first ?? port] ?? null

// what people call it when the service name and description do not say it
const ALSO_CALLED: Readonly<Record<number, string>> = {
  22: "sftp scp openssh",
  25: "mail",
  49: "tacacs aaa",
  67: "bootp",
  80: "www",
  88: "ad",
  123: "time",
  135: "wmi dcom",
  389: "ad",
  443: "ssl tls quic http3 http/3 www",
  445: "cifs samba file sharing",
  500: "ipsec",
  623: "supermicro",
  636: "ad",
  853: "dot doq",
  1194: "vpn",
  1433: "mssql",
  1521: "tns",
  1812: "aaa",
  1900: "upnp",
  2375: "container",
  2376: "container",
  3000: "react next",
  3268: "ad",
  3306: "mariadb",
  3389: "remote desktop terminal services mstsc",
  4500: "ipsec",
  5060: "voip",
  5061: "voip",
  5432: "postgres",
  5555: "adb",
  5900: "screen sharing",
  5985: "powershell psremoting",
  5986: "powershell psremoting",
  6443: "k8s",
  8080: "tomcat jenkins",
  8443: "unifi",
  9090: "cockpit",
  9200: "elastic opensearch",
  10250: "k8s",
  19132: "minecraft",
  25565: "minecraft",
  27015: "steam csgo cs2",
  27017: "mongo",
  51820: "wg",
}

export function portEntry(port: number): CategorizedPortEntry | undefined {
  return BY_PORT.get(port) ?? COUNTED.get(port)?.entry
}

// what may be listening there. traceroute aims at numbers it expects nobody to use
export function listenerOn(port: number): CategorizedPortEntry | undefined {
  const entry = portEntry(port)
  return entry?.service === "Traceroute" ? undefined : entry
}

export function rangeOf(port: number): PortRangeEntry | undefined {
  return PORT_RANGES.find((range) => port >= range.start && port <= range.end)
}

export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 0 && port <= 65535
}

export function transportsOf(protocol: PortProtocol): readonly ("TCP" | "UDP")[] {
  return protocol === "TCP/UDP" ? ["TCP", "UDP"] : [protocol]
}

// every port a name stands for: "rdp", "postgres", "ms-wbt-server"
export function portsNamed(name: string): number[] {
  const wanted = name.trim().toLowerCase()
  if (!wanted) return []
  return CATEGORIZED_PORTS.filter(
    (entry) =>
      entry.service.toLowerCase() === wanted ||
      (entry.ianaName === wanted && !isByConvention(entry.port)) ||
      (ALSO_CALLED[entry.port] ?? "").split(" ").includes(wanted)
  ).map((entry) => entry.port)
}

export type PortQuery =
  | { kind: "all" }
  | { kind: "port"; port: number }
  | { kind: "ports"; ranges: [number, number][] }
  | { kind: "text"; words: string[] }
  | { kind: "invalid"; error: string }

// fe80::1/64 is an address and /64 a prefix length, not port 1 or port 64
const ADDRESS_OR_LENGTH = /^(?:[\da-f]*:[\da-f]*:[\da-f:.]*(?:%\S+)?)?(?:\/\d*)?$/
const HOST_AND_PORT = /^(?:[a-z][a-z0-9+.-]*:\/\/)?[^\s/]*[a-z.\]][^\s/]*:(\d{1,5})(?:\/\S*)?$/

// "3389", ":3389", "3389/tcp", "port 3389", "10.0.0.5:3389", "80-90", "22, 80, 8000-8100" or any words
export function parsePortQuery(input: string): PortQuery {
  const typed = input.trim().toLowerCase()
  if (!typed) return { kind: "all" }
  if (ADDRESS_OR_LENGTH.test(typed)) return { kind: "text", words: [typed] }
  const text = HOST_AND_PORT.exec(typed)?.[1] ?? typed
  const numbers = text
    .replace(/\bports?\b/g, " ")
    .replace(/\b(?:tcp|udp|sctp)\b/g, " ")
    // 80:90 is an iptables range, 8080:80 a docker mapping
    .replace(/(\d+)\s*:\s*(\d+)/g, (_, a: string, b: string) => a + (+a < +b ? "-" : " ") + b)
    .replace(/(\d)\s*(?:-|–|\.\.|\bto\b)\s*(?=\d)/g, "$1-")
    .replace(/[/:]/g, " ")
    .split(/[\s,;]+/)
    .filter(Boolean)
  if (numbers.length > 0 && numbers.every((part) => /^\d+(?:-\d+)?$/.test(part))) {
    const ranges: [number, number][] = []
    for (const part of numbers) {
      const [start, end = start] = part.split("-").map(Number)
      if (!isValidPort(start) || !isValidPort(end)) {
        return { kind: "invalid", error: "Port numbers run from 0 to 65535." }
      }
      ranges.push(start <= end ? [start, end] : [end, start])
    }
    if (ranges.length === 1 && ranges[0][0] === ranges[0][1]) {
      return { kind: "port", port: ranges[0][0] }
    }
    return { kind: "ports", ranges }
  }
  return { kind: "text", words: text.split(/\s+/) }
}

const searchText = (entry: CategorizedPortEntry) =>
  [
    entry.service,
    entry.ianaName,
    entry.description,
    PORT_CATEGORY_LABELS[entry.category],
    ALSO_CALLED[entry.port] ?? "",
  ]
    .join(" ")
    .toLowerCase()

export function searchPorts(query: PortQuery): CategorizedPortEntry[] {
  switch (query.kind) {
    case "all":
      return [...CATEGORIZED_PORTS]
    case "port": {
      const entry = portEntry(query.port)
      return entry ? [entry] : []
    }
    case "ports": {
      // a run is one service, so a range that starts inside it gets one row and not one per port
      const counted = new Set(query.ranges.flatMap(([start]) => COUNTED.get(start)?.entry ?? []))
      return [
        ...CATEGORIZED_PORTS.filter((entry) =>
          query.ranges.some(([start, end]) => entry.port >= start && entry.port <= end)
        ),
        ...counted,
      ].sort((a, b) => a.port - b.port)
    }
    case "text": {
      const exact = new Set(portsNamed(query.words.join(" ")))
      const matches = CATEGORIZED_PORTS.filter((entry) => {
        const text = searchText(entry)
        return query.words.every((word) => text.includes(word))
      })
      // the service someone named comes before the ones that only mention it
      return [
        ...matches.filter((entry) => exact.has(entry.port)),
        ...matches.filter((entry) => !exact.has(entry.port)),
      ]
    }
    case "invalid":
      return []
  }
}

export interface RegisteredPort {
  start: number
  end: number
  // empty for the few old rows where iana names none
  transports: readonly string[]
  // empty for the seven that iana sets aside for any private service of a kind
  name: string
  description: string
}

const TRANSPORTS: Readonly<Record<string, string>> = { t: "TCP", u: "UDP", s: "SCTP", d: "DCCP" }

export function parseRegistry(rows: string): RegisteredPort[] {
  return rows.split("\n").flatMap((line) => {
    const match = /^(\d+)(?:-(\d+))? ([tusd]+|-) (\S+)(?: (.*))?$/.exec(line)
    if (!match) return []
    const [, start, end, transports, name, description = ""] = match
    return [
      {
        start: Number(start),
        end: Number(end ?? start),
        transports: [...transports].flatMap((letter) => TRANSPORTS[letter] ?? []),
        name: name === "-" ? "" : name,
        description,
      },
    ]
  })
}

let registry: Promise<RegisteredPort[]> | null = null

// all 6,400 iana assignments, in their own chunk so only a search that needs them pays
export function loadRegistry(): Promise<RegisteredPort[]> {
  registry ??= import("./iana-ports.json").then(
    ({ default: data }) => parseRegistry(data.rows),
    (error: unknown) => {
      registry = null
      throw error
    }
  )
  return registry
}

export function searchRegistry(
  registered: readonly RegisteredPort[],
  query: PortQuery
): RegisteredPort[] {
  switch (query.kind) {
    case "port":
      return registered.filter(({ start, end }) => start <= query.port && query.port <= end)
    case "ports":
      return registered.filter((entry) =>
        query.ranges.some(([start, end]) => entry.start <= end && entry.end >= start)
      )
    case "text":
      return registered.filter((entry) => {
        const text = `${entry.name} ${entry.description}`.toLowerCase()
        return query.words.every((word) => text.includes(word))
      })
    default:
      return []
  }
}
