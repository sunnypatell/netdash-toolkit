// iana ipv6 multicast address space registry, read 2026-12-24: the groups seen on real networks

export interface MulticastGroup {
  // an x in the fourth digit stands for any scope
  address: string
  name: string
  use: string
  source: string
}

export const MULTICAST_GROUPS: readonly MulticastGroup[] = [
  {
    address: "ff02::1",
    name: "All nodes",
    use: "Every IPv6 host on the link. IPv6 has no broadcast, this is the closest thing",
    source: "RFC 4291",
  },
  {
    address: "ff02::2",
    name: "All routers",
    use: "Router solicitations go here when a host joins a network",
    source: "RFC 4291",
  },
  {
    address: "ff05::2",
    name: "All routers in the site",
    use: "The same group with site scope",
    source: "RFC 4291",
  },
  { address: "ff02::5", name: "OSPFv3 routers", use: "OSPF hellos and floods", source: "RFC 5340" },
  {
    address: "ff02::6",
    name: "OSPFv3 designated routers",
    use: "Updates sent to the DR and BDR",
    source: "RFC 5340",
  },
  { address: "ff02::9", name: "RIPng routers", use: "RIP for IPv6 updates", source: "RFC 2080" },
  { address: "ff02::a", name: "EIGRP routers", use: "EIGRP for IPv6", source: "RFC 7868" },
  { address: "ff02::d", name: "PIM routers", use: "Multicast routing hellos", source: "RFC 7761" },
  {
    address: "ff02::12",
    name: "VRRP",
    use: "Advertisements from the active gateway",
    source: "RFC 9568",
  },
  {
    address: "ff02::16",
    name: "MLDv2 routers",
    use: "Hosts report the groups they listen to. Snooping switches read these",
    source: "RFC 9777",
  },
  {
    address: "ff02::1:2",
    name: "DHCPv6 servers and relays",
    use: "Where a DHCPv6 client sends its first message, UDP port 547",
    source: "RFC 9915",
  },
  {
    address: "ff05::1:3",
    name: "DHCPv6 servers in the site",
    use: "Relays reach servers here when no server address is configured",
    source: "RFC 9915",
  },
  {
    address: "ff02::1:3",
    name: "LLMNR",
    use: "Windows name lookups without DNS, UDP port 5355",
    source: "RFC 4795",
  },
  {
    address: "ff02::1:6",
    name: "Babel routers",
    use: "Babel routing protocol",
    source: "RFC 8966",
  },
  {
    address: "ff0x::c",
    name: "SSDP",
    use: "UPnP discovery: televisions, printers, media servers",
    source: "UPnP Forum",
  },
  {
    address: "ff0x::fb",
    name: "mDNS",
    use: "Bonjour and Avahi names ending in .local, UDP port 5353",
    source: "RFC 6762",
  },
  { address: "ff0x::fd", name: "CoAP nodes", use: "Constrained devices", source: "RFC 7252" },
  { address: "ff0x::101", name: "NTP", use: "Time servers in multicast mode", source: "RFC 5905" },
]

export const SOLICITED_NODE: MulticastGroup = {
  address: "ff02::1:ff00:0/104",
  name: "Solicited-node",
  use: "Neighbour discovery. The last 24 bits are copied from the address being looked for",
  source: "RFC 4291",
}

export interface MulticastScope {
  value: number
  name: string
  reach: string
  source: string
}

export const MULTICAST_SCOPES: readonly MulticastScope[] = [
  {
    value: 1,
    name: "Interface-local",
    reach: "Stays inside the host",
    source: "RFC 4291",
  },
  { value: 2, name: "Link-local", reach: "One link, never routed", source: "RFC 4291" },
  {
    value: 3,
    name: "Realm-local",
    reach: "Set by the network technology, such as one mesh",
    source: "RFC 7346",
  },
  {
    value: 4,
    name: "Admin-local",
    reach: "The smallest area an administrator has to configure",
    source: "RFC 4291",
  },
  { value: 5, name: "Site-local", reach: "One site", source: "RFC 4291" },
  {
    value: 8,
    name: "Organization-local",
    reach: "Every site of one organization",
    source: "RFC 4291",
  },
  { value: 14, name: "Global", reach: "The internet", source: "RFC 4291" },
]

export const scopeOf = (value: number): MulticastScope | null =>
  MULTICAST_SCOPES.find((scope) => scope.value === value) ?? null
