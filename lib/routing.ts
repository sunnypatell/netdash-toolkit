export interface AdministrativeDistance {
  protocol: string
  distance: number
  description: string
}

// cisco "route selection in cisco routers", document 8651
export const administrativeDistances: readonly AdministrativeDistance[] = [
  { protocol: "Connected Interface", distance: 0, description: "Directly connected networks" },
  { protocol: "Static Route", distance: 1, description: "Manually configured routes" },
  { protocol: "EIGRP Summary", distance: 5, description: "EIGRP summary routes" },
  { protocol: "External BGP", distance: 20, description: "Routes from external BGP peers" },
  { protocol: "Internal EIGRP", distance: 90, description: "EIGRP internal routes" },
  { protocol: "IGRP", distance: 100, description: "Interior Gateway Routing Protocol (legacy)" },
  { protocol: "OSPF", distance: 110, description: "Open Shortest Path First" },
  { protocol: "IS-IS", distance: 115, description: "Intermediate System to Intermediate System" },
  { protocol: "RIP", distance: 120, description: "Routing Information Protocol" },
  { protocol: "EGP", distance: 140, description: "Exterior Gateway Protocol (legacy)" },
  { protocol: "ODR", distance: 160, description: "On-Demand Routing" },
  { protocol: "External EIGRP", distance: 170, description: "EIGRP external routes" },
  { protocol: "Internal BGP", distance: 200, description: "Routes from internal BGP peers" },
  { protocol: "NHRP", distance: 250, description: "Next Hop Resolution Protocol routes in DMVPN" },
  { protocol: "DHCP", distance: 254, description: "A default route learned from a DHCP server" },
  { protocol: "Unknown", distance: 255, description: "Never installed in the routing table" },
]

export const DISTANCE_VENDORS = [
  "Cisco IOS",
  "NX-OS",
  "Arista EOS",
  "Junos",
  "FortiOS",
  "PAN-OS",
  "RouterOS",
  "FRR, VyOS",
  "Huawei VRP",
] as const

export interface DistanceRow {
  source: string
  // one value per vendor above, null where that system documents none
  values: readonly (number | null)[]
}

export const DISTANCES: readonly DistanceRow[] = [
  { source: "Connected", values: [0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { source: "Static", values: [1, 1, 1, 5, 10, 10, 1, 1, 60] },
  { source: "EIGRP summary", values: [5, 5, null, null, null, null, null, null, null] },
  { source: "External BGP", values: [20, 20, 200, 170, 20, 20, 20, 20, 255] },
  { source: "EIGRP internal", values: [90, 90, null, null, null, null, null, 90, null] },
  { source: "OSPF internal", values: [110, 110, 110, 10, 110, 30, 110, 110, 10] },
  { source: "OSPF external", values: [110, 110, 110, 150, 110, 110, 110, 110, 150] },
  { source: "IS-IS level 1", values: [115, 115, 115, 15, 115, null, 115, 115, 15] },
  { source: "IS-IS level 2", values: [115, 115, 115, 18, 115, null, 115, 115, 15] },
  { source: "RIP", values: [120, 120, 120, 100, 120, 120, 120, 120, 100] },
  { source: "EIGRP external", values: [170, 170, null, null, null, null, null, 170, null] },
  { source: "Internal BGP", values: [200, 200, 200, 170, 200, 200, 200, 200, 255] },
  { source: "Aggregate", values: [200, 220, 200, 130, 200, null, null, 200, 255] },
  { source: "NHRP (DMVPN)", values: [250, null, null, null, null, null, null, 10, null] },
  { source: "Default route from DHCP", values: [254, null, null, null, 5, null, 1, 210, null] },
]
