import { describe, expect, it } from "vitest"
import { formatBlock } from "@/lib/net/cidr"
import { holdsKey } from "@/lib/net/config-keys"
import { administrativeDistances, DISTANCES, DISTANCE_VENDORS } from "@/lib/routing"
import { buildEigrp, EIGRP_DEFAULTS } from "@/lib/routing/eigrp"
import { parseIgpLines, routerIdError } from "@/lib/routing/igp"
import { explain, hopText, lookupRoute, resolveHop, tablesFor } from "@/lib/routing/lookup"
import {
  DEFAULT_K,
  ospfCost,
  readKValues,
  readPaths,
  readSpeeds,
  suggestReference,
} from "@/lib/routing/metrics"
import { OSPF_PLATFORMS, readAreaTypes, writeAreaTypes, type OspfPlan } from "@/lib/routing/ospf"
import { planEigrp, planLookup, planOspf, planStatic, planSummary } from "@/lib/routing/plan"
import { readSavedRouting, ROUTING_TABS } from "@/lib/routing/saved"
import { parseStaticRoutes, reviewStatic } from "@/lib/routing/static"
import { foreignNames, STATIC_PLATFORMS, staticPlatform } from "@/lib/routing/static-platforms"
import { announceConfig, summarise } from "@/lib/routing/summary"
import { parseRouteTable, type RouteEntry } from "@/lib/routing/table"

const text = (...lines: string[]) => `${lines.join("\n")}\n`
const prefixes = (routes: readonly RouteEntry[]) => routes.map((route) => formatBlock(route.block))

function answer(table: string, address: string, vrf = "") {
  const { routes, problems } = parseRouteTable(table)
  const lookup = lookupRoute(routes, address, vrf)!
  return { lookup, routes, problems, ...explain(lookup, problems.length) }
}

const TABLES: Record<
  string,
  { table: string; to: string; via: string; by: string; count: number; source: string }
> = {
  "cisco ios": {
    table: `Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP
       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area
Gateway of last resort is 192.0.2.1 to network 0.0.0.0

S*    0.0.0.0/0 [1/0] via 192.0.2.1
      10.0.0.0/8 is variably subnetted, 5 subnets, 3 masks
O IA     10.1.0.0/16 [110/20] via 192.0.2.5, 00:12:13, GigabitEthernet0/1
                     [110/20] via 192.0.2.9, 00:12:13, GigabitEthernet0/2
D EX     10.2.0.0/16 [170/3072] via 192.0.2.13, 1d02h, GigabitEthernet0/3
C        10.0.0.0/24 is directly connected, Vlan10
      172.16.0.0/24 is subnetted, 2 subnets
B        172.16.4.0 [200/0] via 10.255.0.4, 3d01h`,
    to: "10.1.2.3",
    via: "192.0.2.5 on GigabitEthernet0/1 and 192.0.2.9 on GigabitEthernet0/2",
    by: "10.1.0.0/16",
    count: 5,
    source: "OSPF inter-area",
  },
  "cisco ios ipv6": {
    table: `IPv6 Routing Table - default - 5 entries
Codes: C - Connected, L - Local, S - Static
S   ::/0 [1/0]
     via 2001:DB8::1
O   2001:DB8:2::/48 [110/2]
     via FE80::5, GigabitEthernet0/1
C   2001:DB8::/64 [0/0]
     via GigabitEthernet0/9, directly connected`,
    to: "2001:db8:2::9",
    via: "fe80::5 on GigabitEthernet0/1",
    by: "2001:db8:2::/48",
    count: 3,
    source: "OSPF",
  },
  "cisco nx-os": {
    table: `IP Route Table for VRF "default"
'*' denotes best ucast next-hop
0.0.0.0/0, ubest/mbest: 1/0
    *via 192.0.2.1, [1/0], 5w1d, static
10.1.0.0/16, ubest/mbest: 2/0
    *via 192.0.2.5, Eth1/1, [110/20], 1d02h, ospf-1, intra
    *via 192.0.2.9, Eth1/2, [110/20], 1d02h, ospf-1, intra`,
    to: "10.1.2.3",
    via: "192.0.2.5 on Eth1/1 and 192.0.2.9 on Eth1/2",
    by: "10.1.0.0/16",
    count: 2,
    source: "OSPF",
  },
  "cisco asa": {
    table: `S*       0.0.0.0 0.0.0.0 [1/0] via 203.0.113.1, outside
C        10.1.1.0 255.255.255.0 is directly connected, inside
O        10.2.0.0 255.255.0.0 [110/20] via 10.1.1.2, 00:12:13, inside`,
    to: "10.2.3.4",
    via: "10.1.1.2 on inside",
    by: "10.2.0.0/16",
    count: 3,
    source: "OSPF",
  },
  "arista eos": {
    table: `VRF: default
Gateway of last resort:
 S        0.0.0.0/0 [1/0]
           via 192.0.2.1, Ethernet1
 B E      10.2.0.0/16 [200/0]
           via 192.0.2.13, Ethernet4
 C        10.0.0.0/24
           directly connected, Vlan10`,
    to: "10.2.0.7",
    via: "192.0.2.13 on Ethernet4",
    by: "10.2.0.0/16",
    count: 3,
    source: "BGP",
  },
  junos: {
    table: `inet.0: 6 destinations, 7 routes (6 active, 0 holddown, 0 hidden)
+ = Active Route, - = Last Active, * = Both

0.0.0.0/0          *[Static/5] 1w0d 02:11:10
                    >  to 192.0.2.1 via ge-0/0/0.0
10.1.0.0/16        *[OSPF/10] 3d 01:02:03, metric 20
                    >  to 192.0.2.5 via ge-0/0/1.0
                       to 192.0.2.9 via ge-0/0/2.0
                    [BGP/170] 2d 01:01:01, localpref 100, from 10.255.0.1
                      AS path: 65001 I, validation-state: unverified
                    >  to 192.0.2.13 via ge-0/0/3.0`,
    to: "10.1.2.3",
    via: "192.0.2.5 on ge-0/0/1.0",
    by: "10.1.0.0/16",
    count: 3,
    source: "OSPF",
  },
  "junos terse": {
    table: `A V Destination        P Prf   Metric 1   Metric 2  Next hop        AS path
* ? 0.0.0.0/0          S   5                       >192.0.2.1
* ? 10.1.0.0/16        B 170        100            >192.0.2.13      65001 I
  ?                    O 200         20            >192.0.2.5`,
    to: "10.1.2.3",
    via: "192.0.2.13",
    by: "10.1.0.0/16",
    count: 3,
    source: "BGP",
  },
  "frr and vyos": {
    table: `S>* 0.0.0.0/0 [1/0] via 192.0.2.1, eth0, weight 1, 01:02:03
O>* 10.1.0.0/16 [110/20] via 192.0.2.5, eth1, weight 1, 00:12:34
S   10.1.0.0/16 [200/0] via 192.0.2.77, eth0, weight 1, 00:12:34`,
    to: "10.1.2.3",
    via: "192.0.2.5 on eth1",
    by: "10.1.0.0/16",
    count: 3,
    source: "OSPF",
  },
  fortios: {
    table: `Routing table for VRF=0
S*      0.0.0.0/0 [10/0] via 203.0.113.1, wan1, [1/0]
O       10.1.0.0/16 [110/20] via 192.0.2.5, port2, 01:01:01, [1/0]
C       10.0.0.0/24 is directly connected, port3`,
    to: "10.1.2.3",
    via: "192.0.2.5 on port2",
    by: "10.1.0.0/16",
    count: 3,
    source: "OSPF",
  },
  routeros: {
    table: `Flags: D - DYNAMIC; A - ACTIVE; c - CONNECT, s - STATIC, o - OSPF
Columns: DST-ADDRESS, GATEWAY, DISTANCE
#     DST-ADDRESS      GATEWAY       DISTANCE
0  As 0.0.0.0/0        192.0.2.1            1
  DAo 10.1.0.0/16      192.0.2.5%ether2   110
1  Is 10.1.0.0/16      192.0.2.9          200`,
    to: "10.1.2.3",
    via: "192.0.2.5 on ether2",
    by: "10.1.0.0/16",
    count: 3,
    source: "OSPF",
  },
  huawei: {
    table: `Destination/Mask    Proto   Pre  Cost      Flags NextHop         Interface

        0.0.0.0/0   Static  60   0          RD   192.0.2.1       GigabitEthernet0/0/0
       10.1.0.0/16  OSPF    10   2           D   192.0.2.5       GigabitEthernet0/0/1`,
    to: "10.1.2.3",
    via: "192.0.2.5 on GigabitEthernet0/0/1",
    by: "10.1.0.0/16",
    count: 2,
    source: "OSPF",
  },
  "a bgp table": {
    table: `Status codes: s suppressed, d damped, h history, * valid, > best, i - internal,
     Network          Next Hop            Metric LocPrf Weight Path
 *>  0.0.0.0          192.0.2.1                              0 65000 i
 *>i 10.1.0.0/16      10.255.0.1               0    100      0 65001 i
 *                    192.0.2.13                             0 65002 65001 i`,
    to: "10.1.2.3",
    via: "10.255.0.1",
    by: "10.1.0.0/16",
    count: 3,
    source: "BGP",
  },
  "ip route on linux": {
    table: `default via 192.168.1.1 dev eth0 proto dhcp src 192.168.1.10 metric 100
default via 192.168.2.1 dev wlan0 proto dhcp src 192.168.2.10 metric 600
172.17.0.0/16 dev docker0 proto kernel scope link src 172.17.0.1 linkdown`,
    to: "8.8.8.8",
    via: "192.168.1.1 on eth0",
    by: "0.0.0.0/0",
    count: 3,
    source: "DHCP",
  },
  "route -n on linux": {
    table: `Kernel IP routing table
Destination     Gateway         Genmask         Flags Metric Ref    Use Iface
0.0.0.0         192.168.1.1     0.0.0.0         UG    100    0        0 eth0
10.8.0.0        192.168.1.9     255.255.255.0   UG    0      0        0 eth0`,
    to: "10.8.0.5",
    via: "192.168.1.9 on eth0",
    by: "10.8.0.0/24",
    count: 2,
    source: "",
  },
  "netstat on macos": {
    table: `Routing tables

Internet:
Destination        Gateway            Flags               Netif Expire
default            192.168.1.1        UGScg                 en0
172.20.10/28       192.168.1.2        UGSc                  en0`,
    to: "172.20.10.9",
    via: "192.168.1.2 on en0",
    by: "172.20.10.0/28",
    count: 2,
    source: "",
  },
  "route print on windows": {
    table: `Active Routes:
Network Destination        Netmask          Gateway       Interface  Metric
          0.0.0.0          0.0.0.0      192.168.1.1     192.168.1.10     25
      192.168.1.0    255.255.255.0         On-link      192.168.1.10    281
===========================================================================
Persistent Routes:
  Network Address          Netmask  Gateway Address  Metric
         10.0.0.0        255.0.0.0       10.99.99.1       1`,
    to: "10.4.4.4",
    via: "192.168.1.1 on 192.168.1.10",
    by: "0.0.0.0/0",
    count: 2,
    source: "",
  },
  "Get-NetRoute in powershell": {
    table: `ifIndex DestinationPrefix          NextHop         RouteMetric ifMetric PolicyStore
------- -----------------          -------         ----------- -------- -----------
12      192.168.1.0/24             0.0.0.0                 256 25       ActiveStore
14      0.0.0.0/0                  10.0.0.1                  0 50       ActiveStore
12      0.0.0.0/0                  192.168.1.254             0 25       ActiveStore
12      fe80::/64                  ::                      256 25       ActiveStore`,
    to: "8.8.8.8",
    via: "192.168.1.254 on if 12",
    by: "0.0.0.0/0",
    count: 4,
    source: "",
  },
  "ip route commands": {
    table: `ip route 0.0.0.0 0.0.0.0 192.0.2.1
ip route 10.0.0.0 255.0.0.0 192.0.2.5 200
ip route 10.0.0.0 255.0.0.0 192.0.2.9 name MAIN`,
    to: "10.2.3.4",
    via: "192.0.2.9",
    by: "10.0.0.0/8",
    count: 3,
    source: "Static",
  },
  "frr 10.3, which names the address family": {
    table: `IPv4 unicast VRF default:
K>* 0.0.0.0/0 [0/100] via 192.0.2.1, eth0, src 192.0.2.10, weight 1, 00:10:00
O>* 10.1.0.0/16 [110/20] via 10.0.1.2, eth1, weight 1, 00:01:02`,
    to: "10.1.2.3",
    via: "10.0.1.2 on eth1",
    by: "10.1.0.0/16",
    count: 2,
    source: "OSPF",
  },
  "routeros 7 with a table column": {
    table: `Flags: D - DYNAMIC; A - ACTIVE; c - CONNECT, s - STATIC, d - DHCP; + - ECMP
Columns: DST-ADDRESS, GATEWAY, ROUTING-TABLE, DISTANCE
#     DST-ADDRESS      GATEWAY       ROUTING-TABLE  DISTANCE
0  As 0.0.0.0/0        203.0.113.1   main                  1
  DAc 192.168.88.0/24  bridge        main                  0
1  As 10.9.0.0/16      10.0.0.2      cust-b                1`,
    to: "8.8.8.8",
    via: "203.0.113.1",
    by: "0.0.0.0/0",
    count: 3,
    source: "Static",
  },
  "routeros 7 routing route": {
    table: `Columns: DST-ADDRESS, GATEWAY, AFI, DISTANCE, SCOPE, TARGET-SCOPE, IMMEDIATE-GW
   DST-ADDRESS    GATEWAY      AFI  DISTANCE  SCOPE  TARGET-SCOPE  IMMEDIATE-GW
As 0.0.0.0/0      10.155.101.1 ip4         1     30            10  10.155.101.1%ether1
Ac 10.155.101.0/24 ether1      ip4         0     10                ether1`,
    to: "8.8.8.8",
    via: "10.155.101.1 on ether1",
    by: "0.0.0.0/0",
    count: 2,
    source: "Static",
  },
  "nx-os with a backup path": {
    table: `99.0.0.0/24, ubest/mbest: 1/0
    *via 1.1.1.6, [20/0], 00:00:51, bgp-100, external, tag 200
     via 2.2.2.6, [200/0], 00:00:51, bgp-100, internal, tag 200 (backup)`,
    to: "99.0.0.5",
    via: "1.1.1.6",
    by: "99.0.0.0/24",
    count: 1,
    source: "BGP",
  },
  "nx-os with next hops from a losing protocol": {
    table: `'*' denotes best ucast next-hop
10.1.1.0/24, ubest/mbest: 1/0
    *via 10.1.10.250, Vlan344, [1/0], 1w2d, static
     via 192.168.1.78, Eth18/18, [110/62], 1w2d, ospf-1, intra
     via Null0, [250/0], 1w2d, static, discard`,
    to: "10.1.1.250",
    via: "10.1.10.250 on Vlan344",
    by: "10.1.1.0/24",
    count: 1,
    source: "Static",
  },
  "nx-os 4 and 5, which count the next hops in words": {
    table: `IP Route Table for Context "default"
'*' denotes best ucast next-hop '**' denotes best mcast next-hop
0.0.0.0/0, 1 ucast next-hops, 0 mcast next-hops
 *via 10.1.1.1, mgmt0, [1/0], 5d21h, static`,
    to: "8.8.8.8",
    via: "10.1.1.1 on mgmt0",
    by: "0.0.0.0/0",
    count: 1,
    source: "Static",
  },
  "junos, where the marked next hop comes second": {
    table: `10.60.0.0/16       *[OSPF/10] 00:10:11, metric 2
                      to 10.0.0.2 via ge-0/0/0.0
                    > to 10.0.1.2 via ge-0/0/1.0`,
    to: "10.60.1.1",
    via: "10.0.1.2 on ge-0/0/1.0",
    by: "10.60.0.0/16",
    count: 1,
    source: "OSPF",
  },
  "junos, with one route for routing and one for forwarding": {
    table: `@ = Routing Use Only, # = Forwarding Use Only
+ = Active Route, - = Last Active, * = Both
102.102.102.102/32 @[OSPF/150] 00:03:56, metric 0, tag 0
                    > to 192.168.46.4 via em0.0
                   #[LDP/9] 00:00:02, metric 1
                    > to 192.168.46.5 via em1.0, Push 28`,
    to: "102.102.102.102",
    via: "192.168.46.5 on em1.0",
    by: "102.102.102.102/32",
    count: 2,
    source: "",
  },
  "junos terse, with an as path behind the metric": {
    table: `A V Destination        P Prf   Metric 1   Metric 2  Next hop        AS path
* V 2.2.0.2/32         B 170        110                             200 I
  valid                                            >10.0.0.2
* ? 10.1.1.1/32        S   5                        10.0.0.6
                                                   >10.0.0.10`,
    to: "2.2.0.2",
    via: "10.0.0.2",
    by: "2.2.0.2/32",
    count: 2,
    source: "BGP",
  },
  "ios xr with a backup path": {
    table: `O    10.1.1.1/32 [110/2] via 10.1.2.2, 00:03:11, GigabitEthernet0/0/0/1
                 [110/0] via 10.1.3.2, 00:03:11, GigabitEthernet0/0/0/2 (!)`,
    to: "10.1.1.1",
    via: "10.1.2.2 on GigabitEthernet0/0/0/1",
    by: "10.1.1.1/32",
    count: 1,
    source: "OSPF",
  },
  "fortios, where the lower priority wins": {
    table: `Routing table for VRF=0
S*    0.0.0.0/0 [10/0] via 192.168.2.1, port2
                [10/0] via 172.16.151.1, port1, [5/0]
C    172.16.151.0/24 is directly connected, port1`,
    to: "8.8.8.8",
    via: "192.168.2.1 on port2",
    by: "0.0.0.0/0",
    count: 2,
    source: "Static",
  },
  "fortios bgp over two links": {
    table: `B       10.100.10.0/24 [20/200] via 10.100.100.1 (recursive via 172.16.200.55, port9), 00:00:07
                                                 (recursive via 172.16.203.2, agg1), 00:00:07`,
    to: "10.100.10.9",
    via: "172.16.200.55 on port9 and 172.16.203.2 on agg1",
    by: "10.100.10.0/24",
    count: 1,
    source: "BGP",
  },
  "a plain list": {
    table: "10.0.0.0/8 192.0.2.1\n10.1.0.0/16 192.0.2.5",
    to: "10.1.2.3",
    via: "192.0.2.5",
    by: "10.1.0.0/16",
    count: 2,
    source: "",
  },
}

describe("reading a routing table", () => {
  it.each(Object.entries(TABLES))("reads %s and picks the route", (_, expected) => {
    const read = answer(expected.table, expected.to)
    expect(read.problems).toEqual([])
    expect(read.routes).toHaveLength(expected.count)
    const [route] = read.lookup.chosen
    expect(formatBlock(route.block)).toBe(expected.by)
    expect(route.protocol).toBe(expected.source)
    expect(read.answer).toContain(`goes to ${expected.via}, by ${expected.by}`)
  })

  it("keeps the code, distance, metric and every equal next hop of a route", () => {
    const [, ospf, eigrp, , bgp] = parseRouteTable(TABLES["cisco ios"].table).routes
    expect(ospf).toMatchObject({ code: "O IA", distance: 110, metric: 20 })
    expect(ospf.hops.map(hopText)).toEqual([
      "192.0.2.5 on GigabitEthernet0/1",
      "192.0.2.9 on GigabitEthernet0/2",
    ])
    expect(eigrp).toMatchObject({ protocol: "EIGRP external", distance: 170, metric: 3072 })
    // the length comes from "172.16.0.0/24 is subnetted" above it
    expect(formatBlock(bgp.block)).toBe("172.16.4.0/24")
  })

  it("names the lines it cannot read, and counts them in the reason", () => {
    const read = answer(
      "10.0.0.0/8 192.0.2.1\n192.0.2.999/24 198.51.100.1\n10.4.0.0/40 192.0.2.1\nhello",
      "10.1.2.3"
    )
    expect(read.problems.map((problem) => problem.text)).toEqual([
      "192.0.2.999/24 198.51.100.1",
      "10.4.0.0/40 192.0.2.1",
    ])
    expect(read.reason).toMatch(/2 lines could not be read/)
  })

  it.each([
    [
      "an ipv6 bgp table in capitals",
      `     Network          Next Hop            Metric LocPrf Weight Path
 *>  10.1.0.0/16      192.0.2.5                0             0 65001 i
 *>  2001:DB8:1::/48  2001:DB8::1              0             0 65001 i`,
      "10.1.1.1",
      /goes to 192\.0\.2\.5/,
    ],
    [
      "the router's own address on nx-os",
      `10.1.1.0/24, ubest/mbest: 1/0, attached
    *via 10.1.1.1, Vlan10, [0/0], 1d02h, direct`,
      "10.1.1.77",
      /directly connected network, 10\.1\.1\.0\/24 on Vlan10/,
    ],
    [
      "the age ios xr prints before the interface",
      "C    192.0.2.0/30 is directly connected, 1d02h, GigabitEthernet0/0/0/0",
      "192.0.2.1",
      /on GigabitEthernet0\/0\/0\/0/,
    ],
    [
      "a recursive next hop and the one it resolves to",
      `B>  10.2.0.0/16 [200/0] via 10.0.9.1 (recursive), weight 1, 00:01:00
  *                      via 10.0.0.2, eth0, weight 1, 00:01:00`,
      "10.2.1.1",
      /goes to 10\.0\.0\.2 on eth0, by/,
    ],
    [
      "a pan-os table",
      `destination      nexthop      metric flags      age   interface          next-AS
0.0.0.0/0        192.0.2.1    10     A S              ethernet1/1
10.5.0.0/16      10.0.0.9     20     A Oi       3051  ethernet1/2`,
      "10.5.1.1",
      /goes to 10\.0\.0\.9 on ethernet1\/2, by 10\.5\.0\.0\/16 \(OSPF\)/,
    ],
    [
      "macos, where another interface has a scoped default",
      `default            192.168.1.1        UGScg             en0
default            10.8.0.1           UGScIg          utun4`,
      "192.0.2.1",
      /goes to 192\.168\.1\.1 on en0, by/,
    ],
    [
      "a second path on huawei",
      `Destination/Mask    Proto   Pre  Cost      Flags NextHop         Interface
      10.1.0.0/16  OSPF    10   3           D   10.0.0.2        Vlanif10
                    OSPF    10   3           D   10.0.0.3        Vlanif10`,
      "10.1.1.1",
      /10\.0\.0\.2 on Vlanif10 and 10\.0\.0\.3 on Vlanif10/,
    ],
    [
      "a linux next hop that is down",
      `default proto static metric 100
	nexthop via 10.0.0.1 dev eth0 weight 1
	nexthop via 10.0.1.1 dev eth1 weight 1 dead linkdown`,
      "8.8.8.8",
      /goes to 10\.0\.0\.1 on eth0, by/,
    ],
    [
      "linux next hops of another family, and a bare ipv6 default",
      `10.0.0.0/8 proto bgp
	nexthop via inet6 fe80::1 dev wan weight 1
default proto static metric 1024 pref medium
	nexthop via fe80::2 dev wan weight 1
	nexthop dev ppp0 weight 1`,
      "2001:db8::1",
      /goes to fe80::2 on wan and ppp0, by ::\/0/,
    ],
    [
      "a junos route into another table",
      `0.0.0.0/0          *[Static/5] 00:00:07
                      to table inet.0`,
      "8.8.8.8",
      "8.8.8.8 is looked up again in the table inet.0, by 0.0.0.0/0 (Static).",
    ],
    [
      "a vpn route on an asa",
      "V        10.88.0.0 255.255.0.0 connected by VPN (advertised), outside",
      "10.88.1.1",
      "10.88.1.1 goes through the VPN on outside, by 10.88.0.0/16.",
    ],
    [
      "a vpn route an asa wrapped",
      `V        10.88.1.1 255.255.255.255
           connected by VPN (advertised), outside`,
      "10.88.1.1",
      /goes through the VPN on outside/,
    ],
    [
      "a static route that names only a tunnel",
      "S     10.88.0.0/16 is directly connected, Tunnel0",
      "10.88.1.1",
      "10.88.1.1 goes out on Tunnel0, by 10.88.0.0/16 (Static).",
    ],
    [
      "a fortios tunnel and its far gateway",
      "S       10.11.0.0/16 [10/0] via HQ-vpn tunnel 203.0.113.1, [1/0]",
      "10.11.1.1",
      /goes to 203\.0\.113\.1 on HQ-vpn, by/,
    ],
    [
      "a vxlan path on nx-os",
      `10.1.1.0/24, ubest/mbest: 1/0
    *via 10.1.1.2%default, [200/0], 00:00:10, bgp-65535, internal, tag 65535, segid: 50000 tunnelid: 0xa00010d encap: VXLAN`,
      "10.1.1.9",
      "10.1.1.9 goes to 10.1.1.2, by 10.1.1.0/24 (BGP).",
    ],
    [
      "a fortios port with a name of its own",
      "S*      0.0.0.0/0 [10/0] via 192.0.2.1, wan, [1/0]",
      "8.8.8.8",
      "8.8.8.8 goes to 192.0.2.1 on wan, by 0.0.0.0/0 (Static).",
    ],
    [
      "a fortios port called internal",
      "O       10.2.0.0/16 [110/20] via 10.0.0.2, internal, 00:12:13, [1/0]",
      "10.2.1.1",
      "10.2.1.1 goes to 10.0.0.2 on internal, by 10.2.0.0/16 (OSPF).",
    ],
    [
      "internet access through nat on an sd-wan edge",
      "n*Nd  0.0.0.0/0 [6/0], 01:41:46, Null0",
      "8.8.8.8",
      "8.8.8.8 is handed to NAT on this router, which sends it out to the internet, by 0.0.0.0/0 (NAT DIA).",
    ],
    [
      "a pool of nat addresses on an sd-wan edge",
      "n Ni     172.16.2.0 255.255.255.0 [7/0], 00:01:02, Null0",
      "172.16.2.9",
      "172.16.2.9 is handed to NAT on this router, by 172.16.2.0/24 (NAT).",
    ],
    [
      "a connected ipv6 route ios xr wrapped, under its clock",
      `Mon Jan 29 19:00:32.892 UTC
C    2001:db8:1::/64 is directly connected,
      01:52:24, GigabitEthernet0/0/0/1`,
      "2001:db8:1::5",
      "2001:db8:1::5 is on a directly connected network, 2001:db8:1::/64 on GigabitEthernet0/0/0/1.",
    ],
    [
      "the vrf name and the legend of eos",
      `VRF name: default
Codes: C - connected, S - static, K - kernel,
       DH - DHCP client installed default route,

 S        10.0.0.0/8 [1/0] via 192.0.2.1, Ethernet1`,
      "10.1.1.1",
      "10.1.1.1 goes to 192.0.2.1 on Ethernet1, by 10.0.0.0/8 (Static).",
    ],
  ])("reads %s", (_, table, to, expected) => {
    const result = answer(table, to)
    expect(result.problems).toEqual([])
    if (typeof expected === "string") expect(result.answer).toBe(expected)
    else expect(result.answer).toMatch(expected)
  })

  it("reads 0.0.0.0 from Get-NetRoute as directly connected", () => {
    const { table } = TABLES["Get-NetRoute in powershell"]
    for (const rows of [table, table.split("\n").slice(2).join("\n")]) {
      const said = answer(rows, "192.168.1.77").answer
      expect(said).toMatch(/directly connected/)
      expect(said).not.toMatch(/ActiveStore|0\.0\.0\.0/)
    }
  })

  it("says what a junos next hop without the mark needs before it is used", () => {
    const { answer: said, reason } = answer(TABLES.junos.table, "10.1.2.3")
    expect(said).not.toContain("192.0.2.9")
    expect(reason).toMatch(/lists 192\.0\.2\.9 on ge-0\/0\/2\.0 as well.*load-balance policy/)
  })

  it("does not follow a route the kernel refused to take from frr", () => {
    const refused = `S>r 10.7.0.0/16 [1/0] via 10.1.0.2, eth0, weight 1, 00:00:05
  r                  via 10.1.0.3, eth0, weight 1, 00:00:05`
    const alone = answer(refused, "10.7.0.1")
    expect(alone.problems).toEqual([])
    expect(alone).toMatchObject({ drops: true })
    const { answer: said, reason } = answer(
      `${refused}\nS>* 0.0.0.0/0 [1/0] via 10.1.0.1, eth0, weight 1, 00:00:05`,
      "10.7.0.1"
    )
    expect(said).toContain("goes to 10.1.0.1 on eth0, by 0.0.0.0/0")
    expect(reason).toBe("10.7.0.0/16 is more specific, but it is not in use.")
  })

  it("does not mix a linux policy table into main", () => {
    const { answer: said, routes } = answer(
      "default via 10.0.0.1 dev eth0\n10.8.0.0/24 via 10.0.0.9 dev eth0 table 100",
      "10.8.0.1"
    )
    expect(said).toMatch(/goes to 10\.0\.0\.1/)
    expect(tablesFor(routes, 4)).toEqual(["", "100"])
  })

  it("keeps vrfs apart", () => {
    const table = `IP Route Table for VRF "default"
10.1.0.0/16, ubest/mbest: 1/0
    *via 192.0.2.5, Eth1/1, [110/20], 1d02h, ospf-1, intra
IP Route Table for VRF "BLUE"
10.1.0.0/16, ubest/mbest: 1/0
    *via 198.51.100.1, Eth1/9, [20/0], 1d02h, bgp-65001, external, tag 65002`
    const { routes } = parseRouteTable(table)
    expect(tablesFor(routes, 4)).toHaveLength(2)
    expect(answer(table, "10.1.2.3", "BLUE").answer).toContain("198.51.100.1 on Eth1/9")
    expect(answer(table, "10.1.2.3").answer).toContain("192.0.2.5 on Eth1/1")
  })

  it.each([
    ["IPv4 unicast VRF default:", "IPv4 unicast VRF red:", "red"],
    ["VRF default:", "VRF red:", "red"],
    ["VRF name: default", "VRF name: red", "red"],
    ["IPv4 unicast VRF default:", "IPv4 unicast VRF default table 100:", "table 100"],
    ["IPv4 unicast VRF default table 254:", "table 100:", "table 100"],
    ["Routing Tables: Public", "Routing Tables: red", "red"],
    ['IPv6 Routing Table for VRF "default"', 'IPv6 Routing Table for VRF "red"', "red"],
  ])("keeps %s apart from %s", (first, second, name) => {
    const table = `${first}
O>* 10.1.0.0/16 [110/20] via 10.0.1.2, eth1, weight 1, 00:01:02

${second}
S>* 10.1.0.0/16 [1/0] via 172.16.0.1, eth5, weight 1, 00:01:02`
    const main = answer(table, "10.1.2.3")
    expect(main.problems).toEqual([])
    expect(tablesFor(main.routes, 4)).toEqual(["", name])
    expect(main.answer).toContain("10.0.1.2 on eth1")
    expect(answer(table, "10.1.2.3", name).answer).toContain("172.16.0.1 on eth5")
  })

  it("keeps every path of a fortios route whose priorities are the same", () => {
    const table = `S*      0.0.0.0/0 [10/0] via 203.0.113.1, wan1, [1/0]
                  [10/0] via 198.51.100.1, wan2, [1/0]`
    expect(answer(table, "8.8.8.8").answer).toContain(
      "203.0.113.1 on wan1 and 198.51.100.1 on wan2"
    )
  })
})

describe("longest prefix match", () => {
  const table = `S* 0.0.0.0/0 [1/0] via 192.0.2.1
S 10.0.0.0/8 [250/0] via 192.0.2.1
O 10.1.0.0/16 [110/20] via 192.0.2.5, 1d, GigabitEthernet0/1
S 10.9.0.0/16 is directly connected, Null0
C 192.0.2.0/30 is directly connected, GigabitEthernet0/0`

  it("prefers length over distance and lists every route that contains the address", () => {
    const { lookup, reason } = answer(table, "10.1.2.3")
    expect(prefixes(lookup.candidates.map((candidate) => candidate.route))).toEqual([
      "10.1.0.0/16",
      "10.0.0.0/8",
      "0.0.0.0/0",
    ])
    expect(lookup.candidates.map((candidate) => candidate.verdict)).toEqual([
      "Used",
      "Shorter, /8 against /16",
      "Shorter, /0 against /16",
    ])
    expect(reason).toMatch(/most specific of the 3 routes/)
  })

  it("says when a route throws the traffic away, and when there is no route", () => {
    expect(answer(table, "10.9.1.1")).toMatchObject({ drops: true })
    const none = answer("10.0.0.0/8 192.0.2.1", "203.0.113.1")
    expect(none.lookup.chosen).toEqual([])
    expect(none.answer).toMatch(/No route|no route/)
  })

  it("lets the lowest distance win between equal lengths", () => {
    const { lookup } = answer(TABLES["ip route commands"].table, "10.2.3.4")
    expect(lookup.chosen.map((route) => route.line)).toEqual([3])
  })

  it("never matches ipv4 against ipv6 routes", () => {
    const mixed = "::/0 2001:db8::1\n10.0.0.0/8 192.0.2.1"
    expect(answer(mixed, "192.0.2.77").lookup.candidates).toEqual([])
    expect(answer(mixed, "2001:db8:5::1").lookup.candidates).toHaveLength(1)
    expect(lookupRoute(parseRouteTable(mixed).routes, "300.1.1.1", "")).toBeNull()
  })

  it("follows a next hop through the table, but not onto the default route", () => {
    const routes = parseRouteTable(table).routes
    const steps = resolveHop(routes, routes[1])
    expect(steps.map((step) => formatBlock(step.route.block))).toEqual(["192.0.2.0/30"])
    const lost = parseRouteTable(
      "S* 0.0.0.0/0 [1/0] via 192.0.2.1, eth0\nS 10.0.0.0/8 [1/0] via 198.51.100.1\nC 192.0.2.0/30 is directly connected, eth0"
    ).routes
    expect(resolveHop(lost, lost[1])).toEqual([])
  })

  it("follows a next hop into the vrf the router names for it", () => {
    const { routes } = parseRouteTable(`IP Route Table for VRF "default"
10.200.0.0/16, ubest/mbest: 1/0, attached
    *via 10.200.0.1, Eth1/1, [0/0], 1d02h, direct
IP Route Table for VRF "red"
10.200.200.0/24, ubest/mbest: 1/0, attached
    *via 10.200.200.1, Vlan10, [0/0], 1d02h, direct
10.1.1.0/24, ubest/mbest: 1/0
    *via 10.200.200.9%default, [200/0], 1d02h, bgp-65535, internal, tag 65535`)
    const steps = resolveHop(routes, routes[2])
    expect(steps.map((step) => formatBlock(step.route.block))).toEqual(["10.200.0.0/16"])
  })

  it("explains a bad destination instead of guessing", () => {
    expect(planLookup({ table, to: "10.1.0.0/16" }).toError).toMatch(/prefix.*10\.1\.0\.1/)
    expect(planLookup({ table, to: "10.1.0" }).toError).toMatch(/not an address/)
    expect(planLookup({ table, to: "10.1.2.3/32" }).toError).toBeNull()
  })
})

const ROUTES = parseStaticRoutes(`0.0.0.0/0 via 192.0.2.1 dev PORT # main uplink
0.0.0.0/0 via 198.51.100.1 dev PORT distance 200
10.9.5.1/16 discard
2001:db8:10::/48 via 2001:db8::1 dev PORT distance 150`)

const STATIC_CONFIG: Record<string, string> = {
  "cisco-ios": text(
    "ip route 0.0.0.0 0.0.0.0 PORT 192.0.2.1 name main-uplink",
    "ip route 0.0.0.0 0.0.0.0 PORT 198.51.100.1 200",
    "ip route 10.9.0.0 255.255.0.0 Null0",
    "ipv6 route 2001:db8:10::/48 PORT 2001:db8::1 150"
  ),
  "cisco-iosxr": text(
    "router static",
    " address-family ipv4 unicast",
    "  0.0.0.0/0 PORT 192.0.2.1 description main-uplink",
    "  0.0.0.0/0 PORT 198.51.100.1 200",
    "  10.9.0.0/16 Null0",
    " !",
    " address-family ipv6 unicast",
    "  2001:db8:10::/48 PORT 2001:db8::1 150",
    " !",
    "!"
  ),
  "cisco-nxos": text(
    "ip route 0.0.0.0/0 PORT 192.0.2.1 name main-uplink",
    "ip route 0.0.0.0/0 PORT 198.51.100.1 200",
    "ip route 10.9.0.0/16 Null0",
    "ipv6 route 2001:db8:10::/48 PORT 2001:db8::1 150"
  ),
  "cisco-asa": text(
    "route PORT 0.0.0.0 0.0.0.0 192.0.2.1",
    "route PORT 0.0.0.0 0.0.0.0 198.51.100.1 200",
    "route Null0 10.9.0.0 255.255.0.0",
    "ipv6 route PORT 2001:db8:10::/48 2001:db8::1 150"
  ),
  "arista-eos": text(
    "ip route 0.0.0.0/0 PORT 192.0.2.1 name main-uplink",
    "ip route 0.0.0.0/0 PORT 198.51.100.1 200",
    "ip route 10.9.0.0/16 Null0",
    "ipv6 route 2001:db8:10::/48 PORT 2001:db8::1 150"
  ),
  "juniper-junos": text(
    "set routing-options static route 0.0.0.0/0 next-hop 192.0.2.1",
    "set routing-options static route 0.0.0.0/0 qualified-next-hop 198.51.100.1 preference 200",
    "set routing-options static route 10.9.0.0/16 discard",
    "set routing-options rib inet6.0 static route 2001:db8:10::/48 next-hop 2001:db8::1",
    "set routing-options rib inet6.0 static route 2001:db8:10::/48 preference 150"
  ),
  "aruba-cx": text(
    "ip route 0.0.0.0/0 192.0.2.1",
    "ip route 0.0.0.0/0 198.51.100.1 distance 200",
    "ip route 10.9.0.0/16 nullroute",
    "ipv6 route 2001:db8:10::/48 2001:db8::1 distance 150"
  ),
  "fortinet-fortios": text(
    "config router static",
    "    edit 0",
    "        set dst 0.0.0.0 0.0.0.0",
    "        set gateway 192.0.2.1",
    '        set device "PORT"',
    '        set comment "main uplink"',
    "    next",
    "    edit 0",
    "        set dst 0.0.0.0 0.0.0.0",
    "        set gateway 198.51.100.1",
    '        set device "PORT"',
    "        set distance 200",
    "    next",
    "    edit 0",
    "        set dst 10.9.0.0 255.255.0.0",
    "        set blackhole enable",
    "    next",
    "end",
    "config router static6",
    "    edit 0",
    "        set dst 2001:db8:10::/48",
    "        set gateway 2001:db8::1",
    '        set device "PORT"',
    "        set distance 150",
    "    next",
    "end"
  ),
  "paloalto-panos": text(
    ...[
      "ip static-route main-uplink destination 0.0.0.0/0",
      "ip static-route main-uplink nexthop ip-address 192.0.2.1",
      "ip static-route main-uplink interface PORT",
      "ip static-route route-2 destination 0.0.0.0/0",
      "ip static-route route-2 nexthop ip-address 198.51.100.1",
      "ip static-route route-2 interface PORT",
      "ip static-route route-2 admin-dist 200",
      "ip static-route route-3 destination 10.9.0.0/16",
      "ip static-route route-3 nexthop discard",
      "ipv6 static-route route-4 destination 2001:db8:10::/48",
      "ipv6 static-route route-4 nexthop ipv6-address 2001:db8::1",
      "ipv6 static-route route-4 interface PORT",
      "ipv6 static-route route-4 admin-dist 150",
    ].map((line) => `set network virtual-router default routing-table ${line}`)
  ),
  "mikrotik-routeros": text(
    "/ip route",
    'add comment="main uplink" dst-address=0.0.0.0/0 gateway=192.0.2.1%PORT',
    "add distance=200 dst-address=0.0.0.0/0 gateway=198.51.100.1%PORT",
    "add blackhole dst-address=10.9.0.0/16",
    "/ipv6 route",
    "add distance=150 dst-address=2001:db8:10::/48 gateway=2001:db8::1%PORT"
  ),
  vyos: text(
    "set protocols static route 0.0.0.0/0 next-hop 192.0.2.1 interface PORT",
    "set protocols static route 0.0.0.0/0 next-hop 198.51.100.1 interface PORT",
    "set protocols static route 0.0.0.0/0 next-hop 198.51.100.1 distance 200",
    "set protocols static route 10.9.0.0/16 blackhole",
    "set protocols static route6 2001:db8:10::/48 next-hop 2001:db8::1 interface PORT",
    "set protocols static route6 2001:db8:10::/48 next-hop 2001:db8::1 distance 150"
  ),
  frr: text(
    "ip route 0.0.0.0/0 192.0.2.1 PORT",
    "ip route 0.0.0.0/0 198.51.100.1 PORT 200",
    "ip route 10.9.0.0/16 blackhole",
    "ipv6 route 2001:db8:10::/48 2001:db8::1 PORT 150"
  ),
  "linux-iproute2": text(
    "ip route add default via 192.0.2.1 dev PORT",
    "ip route add default via 198.51.100.1 dev PORT metric 200",
    "ip route add blackhole 10.9.0.0/16",
    "ip -6 route add 2001:db8:10::/48 via 2001:db8::1 dev PORT metric 150"
  ),
  netplan: text(
    "network:",
    "  version: 2",
    "  ethernets:",
    "    PORT:",
    "      routes:",
    "        - to: 0.0.0.0/0",
    "          via: 192.0.2.1",
    "        - to: 0.0.0.0/0",
    "          via: 198.51.100.1",
    "          metric: 200",
    "        - to: 10.9.0.0/16",
    "          type: blackhole",
    "        - to: 2001:db8:10::/48",
    "          via: 2001:db8::1",
    "          metric: 150"
  ),
  windows: text(
    'New-NetRoute -DestinationPrefix "0.0.0.0/0" -InterfaceAlias "PORT" -NextHop "192.0.2.1" -RouteMetric 1',
    'New-NetRoute -DestinationPrefix "0.0.0.0/0" -InterfaceAlias "PORT" -NextHop "198.51.100.1" -RouteMetric 200',
    'New-NetRoute -DestinationPrefix "2001:db8:10::/48" -InterfaceAlias "PORT" -NextHop "2001:db8::1" -RouteMetric 150'
  ),
}

describe("static routes", () => {
  it("has a config for every platform here", () => {
    expect(STATIC_PLATFORMS.map((platform) => platform.id).sort()).toEqual(
      Object.keys(STATIC_CONFIG).sort()
    )
    expect(ROUTES.problems).toEqual([])
  })

  it.each(STATIC_PLATFORMS.map((platform) => [platform.label, platform] as const))(
    "writes %s",
    (_, platform) => {
      const routes = ROUTES.routes.map((route) => ({
        ...route,
        iface: route.iface && platform.example,
      }))
      const { text: config, problems } = platform.build(routes)
      expect(config).toBe(STATIC_CONFIG[platform.id].replaceAll("PORT", platform.example))
      expect(problems.map((problem) => problem.line)).toEqual(platform.id === "windows" ? [3] : [])
      expect(
        foreignNames(
          routes.map((route) => route.iface),
          platform
        )
      ).toBeNull()
    }
  )

  it.each([
    ["ip route 10.0.0.0 255.0.0.0 GigabitEthernet 0/2 192.0.2.5 200 name CORE track 10"],
    ["route outside 10.0.0.0 255.0.0.0 192.0.2.5 200 track 10"],
    ["ip route-static 10.0.0.0 255.0.0.0 192.0.2.5 preference 200"],
    ["set routing-options static route 10.0.0.0/8 qualified-next-hop 192.0.2.5 preference 200"],
    ["set protocols static route 10.0.0.0/8 next-hop 192.0.2.5 distance 200"],
    ["/ip route add dst-address=10.0.0.0/8 gateway=192.0.2.5 distance=200"],
    ["route -p add 10.0.0.0 mask 255.0.0.0 192.0.2.5 metric 200"],
    ["ip route add 10.0.0.0/8 via 192.0.2.5 dev eth0 metric 200"],
    ["10.0.0.0/8 via 192.0.2.5 distance 200"],
    ["10.0.0.0/8 via 192.0.2.5 dev 1/1/1 distance 200"],
    ["ip route-static 10.0.0.0 8 GigabitEthernet0/0/1 192.0.2.5 preference 200"],
    ["sudo ip route add 10.0.0.0/8 via 192.0.2.5 metric 200"],
    ['New-NetRoute -DestinationPrefix "10.0.0.0/8" -NextHop "192.0.2.5" -RouteMetric 200'],
  ])("reads %s", (line) => {
    const { routes, problems } = parseStaticRoutes(line)
    expect(problems).toEqual([])
    expect(formatBlock(routes[0].block)).toBe("10.0.0.0/8")
    expect(routes[0]).toMatchObject({ hop: "192.0.2.5", distance: 200 })
  })

  it.each([
    ["10.0.0.0/8", /No next hop/],
    ["10.0.0.0 192.0.2.1", /needs a length/],
    ["10.0.0.0/33 via 192.0.2.1", /not a prefix/],
    ["10.0.0.0/8 via 192.0.2.999", /not a next hop/],
    ["10.0.0.0/8 via 192.0.2.1 distance 300", /not a distance/],
    ["10.0.0.0 0.255.255.255 192.0.2.1", /wildcard/],
    ["2001:db8::/32 via 192.0.2.1", /not IPv6/],
    ["10.0.0.0/8 via 192.0.2.1 track abc", /not a track number/],
    ["10.0.0.0/8 via 192.0.2.1; reload", /./],
    ["no ip route 10.0.0.0 255.0.0.0 192.0.2.1", /removes a route/],
  ])("refuses %s and says why", (line, reason) => {
    const { routes, problems } = parseStaticRoutes(line)
    expect(routes).toEqual([])
    expect(problems[0].reason).toMatch(reason)
  })

  it.each([["route outside 0 0 192.0.2.1 1"], ["/ip route add gateway=192.0.2.1"]])(
    "reads the short default route %s",
    (line) => {
      const { routes, problems } = parseStaticRoutes(line)
      expect(problems).toEqual([])
      expect(formatBlock(routes[0].block)).toBe("0.0.0.0/0")
    }
  )

  it("shares one junos line between its next hops", () => {
    const { routes, problems } = parseStaticRoutes(
      "set routing-options static route 10.0.0.0/8 next-hop [ 192.0.2.1 192.0.2.5 ]"
    )
    expect(problems).toEqual([])
    expect(routes.map((route) => route.hop)).toEqual(["192.0.2.1", "192.0.2.5"])
    expect(reviewStatic(routes).at(-1)?.title).toMatch(/Line 1 names more than one next hop/)
  })

  it.each(STATIC_PLATFORMS.filter(({ id }) => id !== "netplan").map(({ id }) => [id]))(
    "reads back what it writes for %s",
    (id) => {
      const platform = staticPlatform(id)
      const { routes } = parseStaticRoutes(`0.0.0.0/0 via 192.0.2.1 dev ${platform.example}
0.0.0.0/0 via 198.51.100.1 dev ${platform.example} distance 200
10.20.0.0/16 via 10.0.0.2 dev ${platform.example} distance 50`)
      expect(routes).toHaveLength(3)
      const again = parseStaticRoutes(platform.build(routes).text)
      expect(again.problems).toEqual([])
      const plain = (list: typeof routes) =>
        list.map(({ block, hop, distance }) => [formatBlock(block), hop, distance ?? 1])
      expect(plain(again.routes)).toEqual(plain(routes))
    }
  )

  it("keeps the main route ahead of its backup where the default distance differs", () => {
    const { routes } = parseStaticRoutes(`2001:db8::/32 via fe80::1 dev eth0
2001:db8::/32 via fe80::2 dev eth1 distance 20
10.0.0.0/8 via 192.0.2.1 dev eth0
10.0.0.0/8 via 192.0.2.2 dev eth1 distance 5`)
    const built = (id: string) => staticPlatform(id).build(routes).text
    expect(built("linux-iproute2")).toContain("via fe80::1 dev eth0 metric 1\n")
    expect(built("linux-iproute2")).toContain("ip route add 10.0.0.0/8 via 192.0.2.1 dev eth0\n")
    expect(built("windows")).toMatch(/"192\.0\.2\.1" -RouteMetric 1\n/)
    expect(built("fortinet-fortios")).toMatch(/192\.0\.2\.1\n.*"eth0"\n +set distance 1\n/)
    expect(built("cisco-ios")).toContain("ip route 10.0.0.0 255.0.0.0 eth0 192.0.2.1\n")
    const junos = parseStaticRoutes(`set routing-options static route 10.0.0.0/8 next-hop 192.0.2.1
set routing-options static route 10.0.0.0/8 qualified-next-hop 192.0.2.2 preference 3`)
    expect(staticPlatform("cisco-ios").build(junos.routes).text).toBe(
      text("ip route 10.0.0.0 255.0.0.0 192.0.2.1 5", "ip route 10.0.0.0 255.0.0.0 192.0.2.2 3")
    )
  })

  it("says so when a platform has no room below the backup", () => {
    const { routes } = parseStaticRoutes(
      "10.0.0.0/8 via 192.0.2.1\n10.0.0.0/8 via 192.0.2.2 distance 10"
    )
    const { problems, text: config } = staticPlatform("paloalto-panos").build(routes)
    expect(problems[0]).toMatchObject({ line: 1 })
    expect(problems[0].reason).toMatch(/Raise it to 11/)
    expect(config).not.toContain("192.0.2.1\n")
  })

  it("says what a platform cannot carry instead of dropping it silently", () => {
    const { routes } = parseStaticRoutes(
      "10.0.0.0/8 via 192.0.2.1 dev Gi0/1 track 10 tag 5 vrf BLUE"
    )
    const asa = staticPlatform("cisco-asa").build(routes)
    expect(asa.text).toBe("")
    expect(asa.problems[0].reason).toMatch(/VRF BLUE/)
    expect(staticPlatform("arista-eos").build(routes).notes[0]).toBe(
      "The track you gave is left out of this config."
    )
    expect(foreignNames(["Gi0/1"], staticPlatform("juniper-junos"))).toMatch(/ge-0\/0\/1\.0/)
  })

  it("keeps a junos backup a backup, and names what one route cannot hold", () => {
    const junos = (lines: string) =>
      staticPlatform("juniper-junos").build(parseStaticRoutes(lines).routes)
    const at = "set routing-options static route 10.0.0.0/8"
    expect(
      junos("10.0.0.0/8 via 192.0.2.1 dev ge-0/0/0\n10.0.0.0/8 dev st0.0 distance 200").text
    ).toBe(text(`${at} next-hop 192.0.2.1`, `${at} qualified-next-hop st0.0 preference 200`))
    const mixed = junos("10.0.0.0/8 via 192.0.2.1\n10.0.0.0/8 discard distance 250")
    expect(mixed.text).toBe(text(`${at} next-hop 192.0.2.1`))
    expect(mixed.problems).toEqual([
      expect.objectContaining({ line: 2, reason: expect.stringContaining("discard") }),
    ])
  })

  it("shares traffic only where the system does", () => {
    const { routes } = parseStaticRoutes(
      "0.0.0.0/0 via 192.0.2.1 dev eth0\n0.0.0.0/0 via 198.51.100.1 dev eth1"
    )
    const linux = staticPlatform("linux-iproute2").build(routes)
    expect(linux.text).toBe(
      text("ip route add default nexthop via 192.0.2.1 dev eth0 nexthop via 198.51.100.1 dev eth1")
    )
    const again = parseStaticRoutes(linux.text)
    expect(again.problems).toEqual([])
    expect(again.routes.map(({ hop, iface }) => [hop, iface])).toEqual([
      ["192.0.2.1", "eth0"],
      ["198.51.100.1", "eth1"],
    ])
    const plan = staticPlatform("netplan").build(routes)
    expect(plan.text).not.toContain("198.51.100.1")
    expect(plan.problems[0]).toMatchObject({ line: 2 })
    expect(staticPlatform("paloalto-panos").build(routes).notes.join(" ")).toMatch(/ECMP/)
  })

  it("does not promise that the lowest metric wins on windows", () => {
    const { routes } = parseStaticRoutes(
      "0.0.0.0/0 via 192.0.2.1 dev Wi-Fi\n0.0.0.0/0 via 198.51.100.1 dev Ethernet distance 10"
    )
    const notes = (id: string) => staticPlatform(id).build(routes).notes.join(" ")
    expect(notes("windows")).toMatch(/adds the metric of the interface/)
    expect(notes("windows")).not.toMatch(/the lowest one wins/)
    expect(notes("linux-iproute2")).toMatch(/the lowest one wins/)
  })

  it("gives every pan-os route a name of its own", () => {
    const names = (lines: string) =>
      [
        ...staticPlatform("paloalto-panos")
          .build(parseStaticRoutes(lines).routes)
          .text.matchAll(/static-route (\S+) destination/g),
      ].map(([, name]) => name)
    expect(names("10.1.0.0/16 via 192.0.2.1 # route-2\n10.2.0.0/16 via 192.0.2.2")).toEqual([
      "route-2",
      "route-2-2",
    ])
    expect(
      names(`10.1.0.0/16 via 192.0.2.1 # wan
10.2.0.0/16 via 192.0.2.2 # wan
10.3.0.0/16 via 192.0.2.3 # wan-2`)
    ).toEqual(["wan", "wan-3", "wan-2"])
  })

  it("says where permanent is left out", () => {
    const { routes } = parseStaticRoutes("10.0.0.0/8 via 192.0.2.1 permanent")
    expect(staticPlatform("cisco-ios").build(routes).text).toContain(" permanent")
    expect(staticPlatform("cisco-nxos").build(routes).notes.join(" ")).toMatch(/permanent/)
  })

  it("does not call a next hop and a discard a shared route", () => {
    const { routes } = parseStaticRoutes("10.0.0.0/8 via 192.0.2.1\n10.0.0.0/8 discard")
    const finding = reviewStatic(routes).find(({ id }) => id === "equal-2")
    expect(finding?.title).toMatch(/one of them discards the traffic/)
  })

  it("points out risky routes", () => {
    const { routes } = parseStaticRoutes(`10.0.0.0/8 via 10.1.1.1
0.0.0.0/0 via 192.0.2.1
0.0.0.0/0 via 192.0.2.2
2001:db8::/32 via fe80::1
10.5.0.0/16 dev Gi0/1
10.6.0.0/16 via 192.0.2.1 distance 255`)
    expect(reviewStatic(routes).map((finding) => finding.id)).toEqual([
      "recursive-1",
      "link-local-4",
      "interface-only-5",
      "unusable-6",
      "equal-3",
    ])
  })
})

const plan = (lines: string, extra: Partial<OspfPlan> = {}): OspfPlan => ({
  process: 1,
  routerId: "",
  referenceMbps: 100,
  lines: parseIgpLines(lines, "ospf").lines,
  areas: new Map(),
  originate: false,
  redistributeStatic: false,
  redistributeConnected: false,
  ...extra,
})
const ospf = (id: string) => OSPF_PLATFORMS.find((platform) => platform.id === id)!

describe("ospf config", () => {
  it("writes ios, with keys on the interface and stub types on the router", () => {
    const lines = `default passive
10.0.10.0/24 area 0
Gi0/1 area 0 cost 10 p2p md5 5 k3y
Gi0/2 area 2 password s3cret`
    const { text: config, problems } = ospf("cisco-ios").build(
      plan(lines, {
        routerId: "192.0.2.1",
        referenceMbps: 100000,
        areas: readAreaTypes("0:stub,1:totally-stub,2:nssa"),
        originate: true,
      })
    )
    expect(problems).toEqual([])
    expect(config).toBe(
      text(
        "router ospf 1",
        " router-id 192.0.2.1",
        " auto-cost reference-bandwidth 100000",
        " area 2 nssa",
        " passive-interface default",
        " no passive-interface Gi0/1",
        " no passive-interface Gi0/2",
        " network 10.0.10.0 0.0.0.255 area 0",
        " default-information originate",
        "!",
        "interface Gi0/1",
        " ip ospf 1 area 0",
        " ip ospf cost 10",
        " ip ospf network point-to-point",
        " ip ospf authentication message-digest",
        " ip ospf message-digest-key 5 md5 k3y",
        "!",
        "interface Gi0/2",
        " ip ospf 1 area 2",
        " ip ospf authentication",
        " ip ospf authentication-key s3cret",
        "!"
      )
    )
  })

  it("writes nx-os per interface and names the network lines it cannot use", () => {
    const { text: config, problems } = ospf("cisco-nxos").build(
      plan("10.0.0.0/8 area 0\nEthernet1/1 area 1 cost 10", { redistributeStatic: true })
    )
    expect(config).toContain("feature ospf\n")
    expect(config).toContain("route-map OSPF-REDIST permit 10\nrouter ospf 1\n")
    expect(config).toContain("  redistribute static route-map OSPF-REDIST\n")
    expect(config).toContain("interface Ethernet1/1\n  ip router ospf 1 area 0.0.0.1\n")
    expect(problems.map((problem) => problem.line)).toEqual([1])
  })

  it("writes eos with prefixes and dotted areas", () => {
    expect(ospf("arista-eos").build(plan("10.0.0.0/8 area 1\nVlan10 passive")).text).toBe(
      text("router ospf 1", "   passive-interface Vlan10", "   network 10.0.0.0/8 area 0.0.0.1")
    )
  })

  it("writes junos per interface, with its units and an export policy", () => {
    const { text: config } = ospf("juniper-junos").build(
      plan("ge-0/0/1.0 area 0 cost 10 md5 5 k3y\nlo0.0 area 0 passive", {
        areas: readAreaTypes("1:stub"),
        redistributeStatic: true,
      })
    )
    expect(config).toContain("set protocols ospf area 0.0.0.0 interface ge-0/0/1.0 metric 10\n")
    expect(config).toContain(
      'set protocols ospf area 0.0.0.0 interface ge-0/0/1.0 authentication md5 5 key "k3y"\n'
    )
    expect(config).toContain("set protocols ospf area 0.0.0.0 interface lo0.0 passive\n")
    expect(config).toContain("set protocols ospf export OSPF-EXPORT\n")
  })

  it("does not mix network lines with interface areas on frr, which refuses that", () => {
    const { text: config, problems } = ospf("frr").build(
      plan("10.0.0.0/8 area 0\neth1 area 0\neth2 passive")
    )
    expect(config).toContain(" network 10.0.0.0/8 area 0\n")
    expect(config).not.toContain("interface eth1")
    expect(problems.map((problem) => problem.line)).toEqual([2])
    expect(ospf("frr").build(plan("eth1 area 0")).text).toContain("interface eth1\n ip ospf area 0")
  })

  it.each([
    ["10.0.10.0/24", /area/],
    ["10.0.10.0/24 area abc", /area/],
    ["Gi0/1 area 0 cost 0", /cost/i],
    ["Gi0/1 area 0 md5 300 key", /key/i],
    ["two words here", /./],
  ])("refuses %s and says why", (line, reason) => {
    const { lines, problems } = parseIgpLines(line, "ospf")
    expect(lines).toEqual([])
    expect(problems[0].reason).toMatch(reason)
  })

  it("reads the network command and a mask as the same thing", () => {
    const read = (line: string) => {
      const [first] = parseIgpLines(line, "ospf").lines
      return first.kind === "network" ? formatBlock(first.block) : null
    }
    for (const line of [
      "network 10.0.10.0 0.0.0.255 area 0",
      "10.0.10.0 255.255.255.0 area 0",
      "10.0.10.7/24 area 0",
    ]) {
      expect(read(line)).toBe("10.0.10.0/24")
    }
  })

  it("never makes the backbone a stub, and round-trips the area types", () => {
    const types = readAreaTypes("1:stub,2:nssa,3:nope")
    expect([...types]).toEqual([
      [1, "stub"],
      [2, "nssa"],
    ])
    expect(readAreaTypes(writeAreaTypes(types))).toEqual(types)
    const { text: config } = ospf("cisco-ios").build(
      plan("10.0.0.0/8 area 0", { areas: readAreaTypes("0:stub") })
    )
    expect(config).not.toMatch(/area 0 stub/)
  })

  it("holds the config back until the identity is valid", () => {
    expect(planOspf({ ospf: "10.0.0.0/8 area 0", process: "70000" })).toMatchObject({ config: "" })
    expect(planOspf({ ospf: "10.0.0.0/8 area 0", rid: "192.0.2" }).config).toBe("")
    expect(routerIdError("0.0.0.0")).not.toBeNull()
    expect(routerIdError("192.0.2.1")).toBeNull()
    expect(routerIdError("")).toBeNull()
  })

  it("knows a line that holds a key", () => {
    expect(holdsKey("Gi0/1 area 0 md5 1 k3y")).toBe(true)
    expect(holdsKey("Gi0/1 area 0 password s3cret")).toBe(true)
    expect(holdsKey(" ip ospf authentication-key S3cret")).toBe(true)
    expect(holdsKey("interface ge-0/0/0.0 authentication simple-password S3cret")).toBe(true)
    expect(holdsKey("enable secret 5 $1$abc")).toBe(true)
    expect(holdsKey("Gi0/1 area 0 cost 10")).toBe(false)
    expect(holdsKey("10.0.0.0/8 via 192.0.2.1 name secrets")).toBe(false)
  })
})

describe("eigrp config", () => {
  const eigrp = (lines: string, extra: Partial<Parameters<typeof buildEigrp>[0]> = {}) =>
    buildEigrp({
      mode: "classic",
      name: "CAMPUS",
      as: 100,
      routerId: "",
      lines: parseIgpLines(lines, "eigrp").lines,
      ...EIGRP_DEFAULTS,
      redistributeStatic: false,
      redistributeConnected: false,
      ...extra,
    })

  it("writes classic mode and leaves the defaults out", () => {
    expect(eigrp("10.0.0.0/8\nGi0/2 passive")).toBe(
      text(
        "router eigrp 100",
        " network 10.0.0.0 0.255.255.255",
        " passive-interface Gi0/2",
        " no auto-summary",
        "!"
      )
    )
    expect(eigrp("10.0.0.0/8", { variance: 2, maximumPaths: 6 })).toContain(
      " variance 2\n maximum-paths 6\n"
    )
  })

  it("writes named mode with each command where it belongs", () => {
    expect(
      eigrp("10.0.0.0/8\ndefault passive\nGi0/1", {
        mode: "named",
        routerId: "192.0.2.1",
        variance: 2,
        redistributeStatic: true,
      })
    ).toBe(
      text(
        "router eigrp CAMPUS",
        " address-family ipv4 unicast autonomous-system 100",
        "  af-interface default",
        "   passive-interface",
        "  exit-af-interface",
        "  af-interface Gi0/1",
        "   no passive-interface",
        "  exit-af-interface",
        "  topology base",
        "   variance 2",
        "   redistribute static",
        "  exit-af-topology",
        "  network 10.0.0.0 0.255.255.255",
        "  eigrp router-id 192.0.2.1",
        " exit-address-family",
        "!"
      )
    )
  })

  it("holds the config back for a bad number and says which", () => {
    expect(planEigrp({ as: "70000" })).toMatchObject({ config: "" })
    expect(planEigrp({ as: "70000" }).asError).toMatch(/1 to 65535/)
    expect(planEigrp({ var: "129" }).varianceError).toMatch(/1 to 128/)
    expect(planEigrp({ max: "33" }).maximumError).toMatch(/1 to 32/)
  })
})

describe("ospf cost", () => {
  it.each([
    [1544, 100, 64],
    [10_000, 100, 10],
    [100_000, 100, 1],
    [10_000_000, 100, 1],
    [1_000_000, 100_000, 100],
    [64, 100_000, 65535],
  ])("%d kbps with a %d mbps reference costs %d", (kbps, reference, cost) => {
    expect(ospfCost(kbps, reference)).toBe(cost)
  })

  it("reads speeds the way people write them", () => {
    const { links, bad } = readSpeeds("10G, 1 Gbps 100 Mb/s T1 2.5G 1000")
    expect(bad).toBeNull()
    expect(links.map((link) => link.kbps)).toEqual([
      10_000_000, 1_000_000, 100_000, 1544, 2_500_000, 1_000_000,
    ])
    expect(readSpeeds("10G fast").bad).toBe("fast")
    expect(suggestReference(links)).toBeGreaterThanOrEqual(10_000)
  })
})

describe("eigrp metric", () => {
  const usual = { k: DEFAULT_K, load: 1, reliability: 255 }
  const metric = (path: string, conditions = usual) =>
    readPaths(path, conditions, "classic").paths[0].metric

  it.each([
    ["1G", 2816n],
    ["100M", 28160n],
    ["T1", 2169856n],
    ["10G", 512n],
    ["1G 10\n100M 100", 28416n],
    ["MTU 1500 bytes, BW 1000000 Kbit/sec, DLY 10 usec,", 2816n],
  ])("gives %s the metric ios shows", (path, classic) => {
    expect(metric(path).classic).toBe(classic)
  })

  it("gives the wide metric and what the routing table shows of it", () => {
    expect(metric("1G")).toMatchObject({ wide: 1310720n, rib: 10240n })
  })

  it("counts load and reliability only with their k values", () => {
    const busy = { ...usual, load: 255, reliability: 1 }
    expect(metric("1G", busy).classic).toBe(2816n)
    expect(metric("1G", { ...busy, k: readKValues("1 1 1 0 0")! }).classic).toBeGreaterThan(2816n)
    expect(readKValues("1 0 1 0")).toBeNull()
    expect(readKValues("1 0 1 0 256")).toBeNull()
  })

  it("keeps only a neighbour that is closer as a backup", () => {
    const { paths } = readPaths(
      "1G 10\n1G 10\n\n100M 100\n1G 10\n\n1G 10\n100M 100",
      usual,
      "classic"
    )
    expect(paths.map((path) => path.verdict)).toEqual(["best", "backup", "refused"])
    const backup = paths[1]
    expect(backup.metric.classic).toBeLessThan(paths[0].metric.classic * BigInt(backup.variance))
    expect(backup.metric.classic).toBeGreaterThanOrEqual(
      paths[0].metric.classic * BigInt(backup.variance - 1)
    )
  })

  it("names the line it cannot read", () => {
    expect(readPaths("1G 10\nfast", usual, "classic").problem).toMatch(/Line 2/)
  })
})

describe("route summary", () => {
  it("covers exactly what was listed, and says what one route would add", () => {
    const { blocks, single } = summarise("10.0.0.0/24, 10.0.1.0/24\n10.0.3.0/24")
    expect(blocks.map(formatBlock)).toEqual(["10.0.0.0/23", "10.0.3.0/24"])
    expect(single.map(({ block, extra }) => [formatBlock(block), extra])).toEqual([
      ["10.0.0.0/22", 256n],
    ])
    expect(summarise("10.0.0.0/24 10.0.1.0/24").single).toEqual([])
  })

  it("keeps ipv4 and ipv6 apart and names what it could not read", () => {
    const { blocks, list } = summarise(
      "192.0.2.0/25 192.0.2.128/25 2001:db8::/33 2001:db8:8000::/33"
    )
    expect(blocks.map(formatBlock)).toEqual(["192.0.2.0/24", "2001:db8::/32"])
    expect(list.problems).toEqual([])
    expect(summarise("10.0.0.0/24\n10.0.0.0/99").list.problems).toHaveLength(1)
  })

  it("leaves a prefix that merged with nothing out of the announcement", () => {
    const untouched = (text: string) => summarise(text).untouched.map(formatBlock)
    expect(untouched("10.0.0.0/24 10.0.1.0/24 10.0.4.0/23")).toEqual(["10.0.4.0/23"])
    expect(untouched("10.0.0.0/24 10.0.4.0/23")).toEqual([])
  })

  it("writes the announcement for each protocol", () => {
    const { blocks } = summarise("10.0.0.0/24 10.0.1.0/24 2001:db8::/32")
    expect(announceConfig(blocks, "bgp")).toContain(
      "aggregate-address 10.0.0.0 255.255.254.0 summary-only"
    )
    expect(planSummary({ announce: "nope" }).announce).toBe("bgp")
  })
})

describe("saved items", () => {
  it("reads what the tool saves now", () => {
    expect(
      readSavedRouting({ tab: "static", inputs: { routes: "10.0.0.0/8 via 192.0.2.1" } })
    ).toEqual({ tab: "static", values: { routes: "10.0.0.0/8 via 192.0.2.1" } })
    expect(ROUTING_TABS).toEqual(["lpm", "summarize", "static", "ospf", "eigrp", "admin-distance"])
  })

  it("still opens an ospf design saved by the old form", () => {
    const saved = readSavedRouting({
      protocol: "ospf",
      config: {
        processId: "10",
        routerId: "192.0.2.1",
        networks: [{ address: "10.0.0.0", wildcardMask: "0.0.0.255", area: "0" }],
        areas: [
          {
            id: "0",
            type: "standard",
            authentication: true,
            authMode: "message-digest",
            authKey: "k3y",
            authKeyId: "5",
            authInterfaces: "GigabitEthernet 0/0",
          },
          { id: "0.0.0.1", type: "totally-stub", authentication: false },
        ],
        redistributeStatic: true,
        passiveInterfaces: ["Lo0"],
      },
    })!
    expect(saved.tab).toBe("ospf")
    const { config, blocked, unread } = planOspf(saved.values)
    expect(blocked).toBeNull()
    expect(unread).toEqual([])
    expect(config).toContain("router ospf 10\n router-id 192.0.2.1\n")
    expect(config).toContain(" network 10.0.0.0 0.0.0.255 area 0\n")
    expect(config).toContain(" ip ospf message-digest-key 5 md5 k3y\n")
    expect(config).toContain(" passive-interface Lo0\n")
    expect(config).toContain(" redistribute static subnets\n")
  })

  it("still opens eigrp and static routes saved by the old form", () => {
    const eigrp = readSavedRouting({
      protocol: "eigrp",
      config: {
        asNumber: "65010",
        routerId: "",
        networks: [{ address: "10.0.0.0", wildcardMask: "0.255.255.255" }],
        passiveInterfaces: ["Vlan10"],
      },
    })!
    expect(planEigrp(eigrp.values).config).toContain(
      "router eigrp 65010\n network 10.0.0.0 0.255.255.255\n"
    )
    const fixed = readSavedRouting({
      protocol: "static",
      routes: [
        {
          destination: "10.0.0.0",
          mask: "255.0.0.0",
          nextHop: "192.0.2.1",
          interface: "",
          adminDistance: "5",
          description: "core",
          permanent: false,
          track: "",
        },
      ],
    })!
    expect(planStatic(fixed.values).output.text).toBe(
      "ip route 10.0.0.0 255.0.0.0 192.0.2.1 5 name core\n"
    )
  })

  it("ignores something that is not a routing item", () => {
    expect(readSavedRouting({})).toBeNull()
    expect(readSavedRouting({ tab: "static", inputs: null })).not.toBeUndefined()
    expect(readSavedRouting({ protocol: "bgp" })).toBeNull()
  })
})

describe("administrative distances", () => {
  it("matches the cisco defaults, nhrp and dhcp included", () => {
    const by = Object.fromEntries(
      administrativeDistances.map((row) => [row.protocol, row.distance])
    )
    expect(by).toMatchObject({
      "Connected Interface": 0,
      "Static Route": 1,
      "EIGRP Summary": 5,
      "External BGP": 20,
      "Internal EIGRP": 90,
      OSPF: 110,
      "IS-IS": 115,
      RIP: 120,
      "External EIGRP": 170,
      "Internal BGP": 200,
      NHRP: 250,
      DHCP: 254,
    })
  })

  it("is listed most preferred first, with no value twice", () => {
    const values = administrativeDistances.map((row) => row.distance)
    expect(values).toEqual([...values].sort((a, b) => a - b))
    expect(new Set(values).size).toBe(values.length)
  })

  it("has one value per vendor, and the ones that differ from cisco", () => {
    for (const row of DISTANCES) expect(row.values).toHaveLength(DISTANCE_VENDORS.length)
    const of = (source: string, vendor: (typeof DISTANCE_VENDORS)[number]) =>
      DISTANCES.find((row) => row.source === source)?.values[DISTANCE_VENDORS.indexOf(vendor)]
    expect(of("Static", "Junos")).toBe(5)
    expect(of("OSPF internal", "Junos")).toBe(10)
    expect(of("External BGP", "Arista EOS")).toBe(200)
    expect(of("Static", "FortiOS")).toBe(10)
    expect(of("Static", "Huawei VRP")).toBe(60)
    expect(of("NHRP (DMVPN)", "Cisco IOS")).toBe(250)
    expect(of("Default route from DHCP", "Cisco IOS")).toBe(254)
  })
})
