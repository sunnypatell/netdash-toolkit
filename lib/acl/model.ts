import type { Block, IpVersion } from "@/lib/net/cidr"

export type Action = "permit" | "deny"
// what happens to a packet no rule matches
export const RESTS = ["deny", "deny-log", "permit"] as const
export type Rest = (typeof RESTS)[number]
export const DIRECTIONS = ["in", "out", "forward"] as const
export type Direction = (typeof DIRECTIONS)[number]
export type AclKind = "extended" | "standard"

export interface AclRule {
  id: string
  action: Action
  protocol: string
  source: string
  sourcePort: string
  destination: string
  // a port for tcp and udp, a message type for icmp
  port: string
  established: boolean
  log: boolean
  comment: string
}

export type RuleField = "protocol" | "source" | "sourcePort" | "destination" | "port"

export interface FieldIssue {
  field: RuleField
  message: string
  // the value that would clear it
  fix?: string
}

export interface PortRange {
  from: number
  to: number
}

export type Endpoint =
  | { kind: "any" }
  | { kind: "block"; block: Block }
  // ipv4 with gaps in the mask, which no prefix can say
  | { kind: "wildcard"; address: number; wildcard: number }

export interface IcmpType {
  type: number
  code: number | null
}

export interface ResolvedRule {
  // the row people see, from 1
  number: number
  action: Action
  // empty means every ip protocol; icmp is 1 for both families
  protocols: number[]
  // null when both ends are "any"
  family: IpVersion | null
  sources: Endpoint[]
  destinations: Endpoint[]
  // empty means every port
  sourcePorts: PortRange[]
  ports: PortRange[]
  // null when the types do not exist in that family, empty for every type
  icmp: Record<IpVersion, IcmpType[] | null>
  established: boolean
  log: boolean
  comment: string
}

export interface AclSpec {
  name: string
  kind: AclKind
  direction: Direction
  // blank takes the platform's usual first port
  iface: string
  rest: Rest
  rules: readonly ResolvedRule[]
}

export const PORT_MAX = 65535
export const TCP = 6
export const UDP = 17
export const ICMP = 1
const ICMPV6 = 58

// what the protocol menu offers, in the order people reach for them
export const PROTOCOL_IDS = [
  "ip",
  "tcp",
  "udp",
  "tcp+udp",
  "icmp",
  "gre",
  "esp",
  "ah",
  "ospf",
  "eigrp",
  "igmp",
  "pim",
  "vrrp",
  "sctp",
  "ipip",
] as const

const PROTOCOL_NUMBERS: Readonly<Record<string, number>> = {
  icmp: ICMP,
  igmp: 2,
  ipip: 4,
  tcp: TCP,
  udp: UDP,
  gre: 47,
  esp: 50,
  ah: 51,
  eigrp: 88,
  ospf: 89,
  pim: 103,
  vrrp: 112,
  sctp: 132,
}

const PROTOCOL_ALIASES: Readonly<Record<string, string>> = {
  any: "ip",
  all: "ip",
  ipv4: "ip",
  ipv6: "ip",
  "tcp/udp": "tcp+udp",
  "udp/tcp": "tcp+udp",
  "udp+tcp": "tcp+udp",
  "tcp-udp": "tcp+udp",
  icmpv4: "icmp",
  icmpv6: "icmp",
  icmp6: "icmp",
  "ipv6-icmp": "icmp",
  "ipsec-esp": "esp",
  ahp: "ah",
  "ipsec-ah": "ah",
  ipinip: "ipip",
}

// an id covers both families, and these words mean only one
const PROTOCOL_FAMILIES: Readonly<Record<string, IpVersion>> = {
  1: 4,
  icmpv4: 4,
  ipv4: 4,
  58: 6,
  icmpv6: 6,
  icmp6: 6,
  "ipv6-icmp": 6,
  ipv6: 6,
}

export const protocolFamily = (text: string): IpVersion | null =>
  PROTOCOL_FAMILIES[text.trim().toLowerCase()] ?? null

// the id for a name or number someone typed, null when it is not a protocol
export function protocolId(text: string): string | null {
  const name = text.trim().toLowerCase()
  if (/^\d{1,3}$/.test(name)) {
    const number = Number(name)
    if (number > 255) return null
    if (number === ICMPV6) return "icmp"
    return protocolName(number)
  }
  const id = PROTOCOL_ALIASES[name] ?? name
  return (PROTOCOL_IDS as readonly string[]).includes(id) ? id : null
}

export function protocolNumbers(id: string): number[] {
  if (id === "ip") return []
  if (id === "tcp+udp") return [TCP, UDP]
  return [PROTOCOL_NUMBERS[id] ?? Number(id)]
}

export const protocolName = (number: number): string =>
  Object.keys(PROTOCOL_NUMBERS).find((name) => PROTOCOL_NUMBERS[name] === number) ?? String(number)

export const SERVICE_PORTS: Readonly<Record<string, number>> = {
  aol: 5190,
  bgp: 179,
  biff: 512,
  bootpc: 68,
  bootps: 67,
  chargen: 19,
  "citrix-ica": 1494,
  cmd: 514,
  ctiqbe: 2748,
  daytime: 13,
  dhcp: 67,
  discard: 9,
  dns: 53,
  dnsix: 195,
  domain: 53,
  echo: 7,
  exec: 512,
  finger: 79,
  ftp: 21,
  "ftp-data": 20,
  gopher: 70,
  h323: 1720,
  hostname: 101,
  http: 80,
  https: 443,
  ident: 113,
  imap: 143,
  imap4: 143,
  imaps: 993,
  irc: 194,
  isakmp: 500,
  kerberos: 88,
  klogin: 543,
  kshell: 544,
  ldap: 389,
  ldaps: 636,
  login: 513,
  lotusnotes: 1352,
  lpd: 515,
  "mobile-ip": 434,
  msrpc: 135,
  mssql: 1433,
  mysql: 3306,
  nameserver: 42,
  "netbios-dgm": 138,
  "netbios-ns": 137,
  "netbios-ss": 139,
  "netbios-ssn": 139,
  nfs: 2049,
  nntp: 119,
  "non500-isakmp": 4500,
  ntp: 123,
  "pcanywhere-data": 5631,
  "pcanywhere-status": 5632,
  "pim-auto-rp": 496,
  pop2: 109,
  pop3: 110,
  pop3s: 995,
  postgres: 5432,
  pptp: 1723,
  rdp: 3389,
  redis: 6379,
  rip: 520,
  rsh: 514,
  rtsp: 554,
  "secureid-udp": 5510,
  sip: 5060,
  smb: 445,
  smtp: 25,
  smtps: 465,
  snmp: 161,
  snmptrap: 162,
  sqlnet: 1521,
  ssh: 22,
  submission: 587,
  sunrpc: 111,
  syslog: 514,
  tacacs: 49,
  talk: 517,
  telnet: 23,
  tftp: 69,
  time: 37,
  uucp: 540,
  vnc: 5900,
  vxlan: 4789,
  who: 513,
  whois: 43,
  winrm: 5985,
  www: 80,
  xdmcp: 177,
}

type Message = [type: number, code?: number]

// one name, two numbers: the ipv4 and ipv6 message types differ
export const ICMP_MESSAGES: Readonly<Record<string, { 4?: Message; 6?: Message }>> = {
  echo: { 4: [8], 6: [128] },
  "echo-request": { 4: [8], 6: [128] },
  ping: { 4: [8], 6: [128] },
  "echo-reply": { 4: [0], 6: [129] },
  unreachable: { 4: [3], 6: [1] },
  "destination-unreachable": { 4: [3], 6: [1] },
  "net-unreachable": { 4: [3, 0], 6: [1, 0] },
  "host-unreachable": { 4: [3, 1], 6: [1, 3] },
  "protocol-unreachable": { 4: [3, 2] },
  "port-unreachable": { 4: [3, 3], 6: [1, 4] },
  "packet-too-big": { 4: [3, 4], 6: [2] },
  "administratively-prohibited": { 4: [3, 13], 6: [1, 1] },
  "source-quench": { 4: [4] },
  redirect: { 4: [5], 6: [137] },
  "time-exceeded": { 4: [11], 6: [3] },
  "ttl-exceeded": { 4: [11, 0], 6: [3, 0] },
  "parameter-problem": { 4: [12], 6: [4] },
  "timestamp-request": { 4: [13] },
  "timestamp-reply": { 4: [14] },
  "mask-request": { 4: [17] },
  "mask-reply": { 4: [18] },
  traceroute: { 4: [30] },
  "router-solicitation": { 4: [10], 6: [133] },
  "router-advertisement": { 4: [9], 6: [134] },
  "nd-ns": { 6: [135] },
  "neighbor-solicitation": { 6: [135] },
  "nd-na": { 6: [136] },
  "neighbor-advertisement": { 6: [136] },
}

// blank on purpose: a new row should not permit anything until someone says what
export const blankRule = (id: string): AclRule => ({
  id,
  action: "permit",
  protocol: "tcp",
  source: "",
  sourcePort: "",
  destination: "",
  port: "",
  established: false,
  log: false,
  comment: "",
})
