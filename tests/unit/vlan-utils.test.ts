import { describe, expect, it } from "vitest"
import { parsePorts, parseVlans, readPortRuns, readSavedPlan } from "@/lib/vlan/parse"
import { VLAN_PLATFORMS, vlanPlatform } from "@/lib/vlan/platforms"
import { nameRun, portNames } from "@/lib/vlan/ports"
import { reviewPlan } from "@/lib/vlan/review"
import { formatBlock } from "@/lib/net/cidr"

const VLANS = `10 Management 10.0.10.0/24
20 Users 10.0.20.254/24
999 Native`
const PORTS = `Gi1/0/1-4 access 20 # desks
Gi1/0/48 trunk 10,20 native 999 # core`

const plan = (vlans = VLANS, ports = PORTS, dns: string[] = []) => ({
  vlans: parseVlans(vlans).vlans,
  ports: parsePorts(ports).ports,
  dns,
})
const build = (id: string, vlans?: string, ports?: string, dns?: string[]) =>
  vlanPlatform(id).build(plan(vlans, ports, dns))
const review = (vlans: string, ports = "", platform = "cisco-ios") => {
  const read = plan(vlans, ports)
  return reviewPlan(read.vlans, read.ports, vlanPlatform(platform)).map(
    (finding) => `${finding.severity} ${finding.id}`
  )
}

describe("reading vlans", () => {
  const read = (text: string) =>
    parseVlans(text).vlans.map((vlan) =>
      [
        vlan.id,
        vlan.name,
        ...vlan.subnets.map(
          (subnet) => `${formatBlock(subnet.block)} ${subnet.gateway}${subnet.stated ? "" : "?"}`
        ),
      ].join("|")
    )

  it.each([
    ["10 Users 10.0.10.0/24", "10|Users|10.0.10.0/24 10.0.10.1?"],
    ["10 Users 10.0.10.254/24", "10|Users|10.0.10.0/24 10.0.10.254"],
    ["VLAN10, Server farm, 10.0.10.0/24, 10.0.10.9", "10|Server farm|10.0.10.0/24 10.0.10.9"],
    ["Users\t10\t10.0.10.0\t255.255.254.0", "10|Users|10.0.10.0/23 10.0.10.1?"],
    ["10 Users 10.0.10.0/24 gw 10.0.10.2", "10|Users|10.0.10.0/24 10.0.10.2"],
    ["10 Links 10.0.0.0/31", "10|Links|10.0.0.0/31 10.0.0.0?"],
    ["10: Users 10.0.10.0/24", "10|Users|10.0.10.0/24 10.0.10.1?"],
    ["VLAN 10 - Users - 10.0.10.0/24", "10|Users|10.0.10.0/24 10.0.10.1?"],
    ["10 | Guest WiFi | 10.0.10.0/24", "10|Guest WiFi|10.0.10.0/24 10.0.10.1?"],
    ["10 Two 10.0.10.0/24, 10.1.10.0/24", "10|Two|10.0.10.0/24 10.0.10.1?|10.1.10.0/24 10.1.10.1?"],
    [
      "10 Dual 10.0.10.0/24 2001:db8:10::/64",
      "10|Dual|10.0.10.0/24 10.0.10.1?|2001:db8:10::/64 2001:db8:10::1?",
    ],
  ])("%s", (line, expected) => {
    expect(read(line)).toEqual([expected])
  })

  it("reads show vlan brief and running config", () => {
    expect(
      read(`VLAN Name                             Status    Ports
---- -------------------------------- --------- -----------
1    default                          active    Gi1/0/5, Gi1/0/6
20   USERS                            active    Gi1/0/1`)
    ).toEqual(["1|default", "20|USERS"])
    expect(
      read(`vlan 20
 name USERS
!
interface Vlan20
 description desks
 ip address 10.0.20.1 255.255.255.0
 no shutdown`)
    ).toEqual(["20|USERS|10.0.20.0/24 10.0.20.1"])
  })

  it("passes over what a whole paste holds besides its vlans", () => {
    const table = parseVlans(`SW1#show vlan
VLAN Name                             Status    Ports
---- -------------------------------- --------- -------------------------------
1    default                          active    Gi0/1, Gi0/2
                                                Gi0/5, Gi0/6
20   Guest WiFi                       act/lshut
1002 fddi-default                     act/unsup

VLAN Type  SAID       MTU   Parent RingNo
---- ----- ---------- ----- ------ ------
1    enet  100001     1500  -      -
20   enet  100020     1500  -      -`)
    expect(table.problems).toEqual([])
    expect(table.vlans.map(({ id, name }) => [id, name])).toEqual([
      [1, "default"],
      [20, "Guest WiFi"],
    ])
    const config = parseVlans(`hostname SW1
vlan 20
 name USERS
!
interface GigabitEthernet0/1
 switchport access vlan 20
 ip address 192.0.2.1 255.255.255.0
!
interface Vlan20
 ip address 10.0.20.1 255.255.255.0
!
ip access-list extended A
 10 permit ip any any
end`)
    expect(config.problems).toEqual([])
    expect(config.vlans).toMatchObject([{ id: 20, name: "USERS", subnets: [{}] }])
  })

  it("reads the junos lines it writes", () => {
    const junos = build("juniper-junos", "10 Users 10.0.10.1/24", "")
    expect(read(junos.ports + junos.gateways)).toEqual(["10|Users|10.0.10.0/24 10.0.10.1"])
  })

  it.each([
    ["20.7 Users", /no VLAN ID/],
    ["4095 Users", /reserved by 802\.1Q/],
    ["5000 Users", /1 to 4094/],
    ["10 Users 10.0.300.0/24", /not an address/],
    ["10 Users 10.0.10.0", /needs a prefix length/],
    ["10 A\n10 B", /already on line 1/],
  ])("explains %s", (line, reason) => {
    expect(parseVlans(line).problems.at(-1)?.reason).toMatch(reason)
  })
})

describe("reading ports", () => {
  it("reads short lines", () => {
    const { ports, problems } = parsePorts(`Gi1/0/1-24 access 20 voice 40 # desks
Gi1/0/48 trunk 10, 20,30-32 native 99
1/1/1-1/1/4,1/1/9 trunk all`)
    expect(problems).toEqual([])
    expect(ports).toMatchObject([
      { mode: "access", access: 20, voice: 40, note: "desks" },
      { mode: "trunk", allowed: [10, 20, 30, 31, 32], native: 99 },
      {
        mode: "trunk",
        allowed: "all",
        runs: [
          { from: 1, to: 4 },
          { from: 9, to: 9 },
        ],
      },
    ])
  })

  it("takes the word vlan, and a colon after the port", () => {
    const { ports, problems } = parsePorts(`Gi1/0/1: access vlan 30 voice vlan 40
Gi1/0/2 trunk vlan 10,20 native vlan 99`)
    expect(problems).toEqual([])
    expect(ports).toMatchObject([
      { text: "Gi1/0/1", access: 30, voice: 40, runs: [{ from: 1 }] },
      { mode: "trunk", allowed: [10, 20], native: 99 },
    ])
  })

  it.each(["none", "except 10"])("leaves out a trunk that allows %s, never opening it", (list) => {
    const { ports, problems } = parsePorts(`interface GigabitEthernet1/0/1
 switchport mode trunk
 switchport trunk allowed vlan ${list}`)
    expect(ports).toEqual([])
    expect(problems[0].reason).toMatch(/this trunk is left out/)
  })

  it("reads interface blocks and skips the rest of a running config", () => {
    const { ports, problems } = parsePorts(`hostname sw1
interface GigabitEthernet1/0/1
 description desk
 switchport access vlan 20
 switchport mode access
!
interface Vlan20
 ip address 10.0.20.1 255.255.255.0
!
interface range GigabitEthernet1/0/47 - 48
 switchport trunk allowed vlan 10,20
 switchport trunk allowed vlan add 30
 switchport mode trunk`)
    expect(problems).toEqual([])
    expect(ports).toMatchObject([
      { mode: "access", access: 20, note: "desk" },
      { mode: "trunk", allowed: [10, 20, 30], runs: [{ from: 47, to: 48 }] },
    ])
  })

  it.each([
    ["Gi1/0/1 trunk 10,abc,5000", /"abc" is not a VLAN ID/],
    ["Gi1/0/1 trunk 20x", /"20x"/],
    ["Gi1/0/1 access", /Add the VLAN ID/],
    ["Gi1/0/1 access 5000", /1 to 4094/],
    ["Gi1/0/1", /Say access or trunk/],
    ["port one !! two access 20", /not a port name/],
    ["Gi1/0/9-3 access 20", /backwards/],
    ["Gi1/0/1 trunk 10 voice 20", /voice VLAN goes on an access port/],
  ])("explains %s", (line, reason) => {
    const { ports, problems } = parsePorts(line)
    expect(ports).toEqual([])
    expect(problems[0].reason).toMatch(reason)
  })
})

describe("port names", () => {
  const name = (text: string, style: Parameters<typeof portNames>[1]) => {
    const runs = readPortRuns(text)
    if (typeof runs === "string") throw new Error(runs)
    return portNames(runs, style)
  }

  it.each([
    ["Gi1/0/5", "ios", "GigabitEthernet1/0/5"],
    ["Gi1/0/5", "nxos", "Ethernet1/5"],
    ["Gi1/0/5", "eos", "Ethernet5"],
    ["Gi1/0/5", "junos", "ge-0/0/4"],
    ["Gi1/0/5", "cx", "1/1/5"],
    ["Gi2/0/5", "cx", "2/1/5"],
    ["Gi1/0/5", "aos-s", "5"],
    ["Gi1/0/5", "routeros", "ether5"],
    ["Te1/1/1", "routeros", "sfp-sfpplus1"],
    ["Te1/1/1", "junos", "xe-0/1/0"],
    ["ge-0/0/4", "ios", "GigabitEthernet1/0/5"],
    ["1/1/5", "ios", "GigabitEthernet1/0/5"],
    ["ether5", "cx", "1/1/5"],
    ["Po1", "junos", "ae1"],
    ["Po1", "cx", "lag 1"],
    ["enp3s0", "linux", "enp3s0"],
  ] as const)("%s in %s is %s", (text, style, expected) => {
    expect(name(text, style)).toEqual([expected])
  })

  it("leaves a name alone when it already fits, and says when it did not", () => {
    expect(nameRun({ stem: "ge-0/0/", from: 0, to: 3 }, "junos").changed).toBe(false)
    expect(nameRun({ stem: "Gi1/0/", from: 1, to: 4 }, "junos")).toMatchObject({
      stem: "ge-0/0/",
      from: 0,
      to: 3,
      changed: true,
    })
  })
})

describe("switch config", () => {
  it("writes cisco ios", () => {
    const { ports, gateways, dhcp } = build("cisco-ios", VLANS, PORTS, ["10.0.10.53"])
    expect(ports).toBe(`vlan 10
 name Management
!
vlan 20
 name Users
!
vlan 999
 name Native
!
interface range GigabitEthernet1/0/1 - 4
 description desks
 switchport mode access
 switchport access vlan 20
!
interface GigabitEthernet1/0/48
 description core
 switchport trunk native vlan 999
 switchport trunk allowed vlan 10,20
 switchport mode trunk
!
`)
    expect(gateways).toContain("interface Vlan20\n ip address 10.0.20.254 255.255.255.0\n")
    expect(dhcp).toContain(`ip dhcp excluded-address 10.0.20.254
ip dhcp pool VLAN20
 network 10.0.20.0 255.255.255.0
 default-router 10.0.20.254
 dns-server 10.0.10.53
`)
  })

  it("splits a long allowed list the way ios wants it", () => {
    const ids = Array.from({ length: 60 }, (_, i) => 100 + i * 2).join(",")
    const { ports } = build("cisco-ios", "", `Gi1/0/1 trunk ${ids}`)
    expect(ports.match(/switchport trunk allowed vlan \d/g)).toHaveLength(1)
    expect(ports.match(/switchport trunk allowed vlan add \d/g)).toHaveLength(1)
  })

  it("never writes a vlan the platform refuses", () => {
    const text = "1 default\n1002 old\n4000 high"
    expect(build("cisco-ios", text, "").ports).toBe("vlan 4000\n name high\n!\n")
    expect(build("cisco-nxos", text, "").ports).toBe("")
  })

  it("writes nx-os and eos", () => {
    expect(build("cisco-nxos").ports).toContain(`interface Ethernet1/1-4
  description desks
  switchport
  switchport mode access
  switchport access vlan 20
`)
    const eos = build("arista-eos")
    expect(eos.ports).toContain("interface Ethernet48\n")
    expect(eos.dhcp).toContain(`   subnet 10.0.20.0/24
      range 10.0.20.1 10.0.20.253
      default-gateway 10.0.20.254
`)
  })

  it("writes junos els", () => {
    const { ports, gateways } = build("juniper-junos")
    expect(ports.trimEnd().split("\n")).toEqual([
      "set vlans Management vlan-id 10",
      "set vlans Users vlan-id 20",
      "set vlans Native vlan-id 999",
      "set interfaces interface-range ports-1 member-range ge-0/0/0 to ge-0/0/3",
      'set interfaces interface-range ports-1 description "desks"',
      "set interfaces interface-range ports-1 unit 0 family ethernet-switching interface-mode access",
      "set interfaces interface-range ports-1 unit 0 family ethernet-switching vlan members Users",
      'set interfaces ge-0/0/47 description "core"',
      "set interfaces ge-0/0/47 unit 0 family ethernet-switching interface-mode trunk",
      "set interfaces ge-0/0/47 native-vlan-id 999",
      "set interfaces ge-0/0/47 unit 0 family ethernet-switching vlan members 10",
      "set interfaces ge-0/0/47 unit 0 family ethernet-switching vlan members 20",
    ])
    expect(gateways).toContain("set vlans Users l3-interface irb.20\n")
  })

  it("writes aos-cx with its own port names and no routing first", () => {
    const { ports } = build("aruba-cx")
    expect(ports).toContain(`interface 1/1/1-1/1/4
    no shutdown
    description desks
    no routing
    vlan access 20
`)
    expect(ports).toContain("    vlan trunk native 999\n    vlan trunk allowed 10,20\n")
    expect(ports).not.toMatch(/GigabitEthernet|switchport/)
  })

  it("puts ports into vlans on aos-s", () => {
    const { ports } = build("aruba-aos-s")
    expect(ports).toContain('vlan 20\n   name "Users"\n   untagged 1-4\n   tagged 48\n   exit\n')
    expect(ports).toContain('vlan 999\n   name "Native"\n   untagged 48\n   exit\n')
    expect(build("aruba-aos-s", VLANS, "Gi1/0/1-2,Gi2/0/1-2 access 20").ports).toContain(
      "untagged 1-2,2/1-2/2"
    )
  })

  it("writes a routeros bridge with filtering turned on last", () => {
    const { ports } = build("mikrotik-routeros")
    expect(ports).toContain(
      'add bridge=bridge1 interface=ether1 pvid=20 frame-types=admit-only-untagged-and-priority-tagged comment="desks"'
    )
    expect(ports).toContain(
      "add bridge=bridge1 vlan-ids=20 tagged=bridge1,ether48 untagged=ether1,ether2,ether3,ether4"
    )
    expect(ports.trimEnd().split("\n").at(-1)).toBe("set bridge1 vlan-filtering=yes")
  })

  it("writes a linux bridge, netplan and unifi steps", () => {
    const bridge = build("linux-bridge").ports
    expect(bridge).toContain("bridge vlan add dev eth1 vid 20 pvid untagged\n")
    expect(bridge).toContain("bridge vlan add dev eth48 vid 10\n")
    expect(build("netplan").gateways).toBe(`network:
  version: 2
  ethernets:
    eth48: {}
  vlans:
    vlan10:
      id: 10
      link: eth48
      addresses:
        - "10.0.10.1/24"
    vlan20:
      id: 20
      link: eth48
      addresses:
        - "10.0.20.254/24"
`)
    expect(build("unifi").ports).toContain(
      "- Port 1-4 (desks)\n  Native VLAN / Network: Users (20)"
    )
  })

  it("gives a second subnet a pool of its own instead of overwriting the first", () => {
    const vlans = "10 Users 10.0.10.0/24 10.1.10.0/24 10.2.10.0/24"
    const dhcp = (id: string) => build(id, vlans, "").dhcp
    expect(dhcp("cisco-ios").match(/ip dhcp pool/g)).toHaveLength(1)
    expect(dhcp("cisco-ios")).toContain(
      " network 10.1.10.0 255.255.255.0 secondary\n  override default-router 10.1.10.1\n"
    )
    for (const id of ["juniper-junos", "aruba-cx", "aruba-aos-s"]) {
      expect(dhcp(id)).toMatch(/VLAN10-2\b[^]*VLAN10-3\b/)
    }
    expect(dhcp("mikrotik-routeros").match(/add name=dhcp10/g)).toHaveLength(1)
    expect(dhcp("mikrotik-routeros")).toContain(
      "ranges=10.0.10.2-10.0.10.254,10.1.10.2-10.1.10.254,10.2.10.2-10.2.10.254"
    )
    expect(dhcp("linux-bridge")).toContain("dhcp-option=tag:vlan10-2,option:router,10.1.10.1")
  })

  it("carries a phone vlan tagged where there is no voice command", () => {
    const text = "20 Users\n40 Voice"
    expect(build("cisco-ios", text, "Gi1/0/1 access 20 voice 40").ports).toContain(
      " switchport voice vlan 40\n"
    )
    expect(build("aruba-cx", text, "Gi1/0/1 access 20 voice 40").ports).toContain(
      "    vlan trunk native 20\n    vlan trunk allowed 20,40\n"
    )
    expect(build("juniper-junos", text, "Gi1/0/1 access 20 voice 40").ports).toContain(
      "set switch-options voip interface ge-0/0/0.0 vlan Voice"
    )
  })

  it.each(VLAN_PLATFORMS.map((platform) => [platform.id, platform] as const))(
    "%s keeps a hostile name or note from starting a line",
    (_id, platform) => {
      const vlans = [{ line: 1, id: 10, name: 'a"\nreload; $(id)', subnets: [] }]
      const [port] = parsePorts("Gi1/0/1 access 10").ports
      const output = platform.build({
        vlans,
        ports: [{ ...port, note: 'x"\nreload `id` $(id) ?' }],
        dns: [],
      })
      expect(output.ports).not.toMatch(/^\s*reload/m)
      expect(output.ports).not.toMatch(/[`$?]/)
    }
  )
})

describe("names, reserved ids and untagged vlans", () => {
  it("never writes one name for two vlans", () => {
    const list = "10 Guest WiFi\n20 Guest-WiFi\n30 vlan40\n40\n50 default"
    const { ports, notes } = build("juniper-junos", list, "Gi1/0/1 access 20")
    expect(ports).toContain(`set vlans Guest-WiFi vlan-id 10
set vlans Guest-WiFi-20 vlan-id 20
set vlans vlan40 vlan-id 30
set vlans vlan40-40 vlan-id 40
set vlans default-50 vlan-id 50
`)
    expect(ports).toContain("vlan members Guest-WiFi-20\n")
    expect(notes.join(" ")).toMatch(/has its VLAN ID added/)
    expect(build("cisco-ios", list, "").ports).toContain("vlan 20\n name Guest-WiFi-20\n")
    expect(review(list)).toEqual(["broken name-10"])
    const long = "a name that is cut after thirty two characters"
    const cut = build("cisco-ios", `10 ${long} one\n20 ${long} two`, "").ports
    const names = [...cut.matchAll(/^ name (\S+)$/gm)].map(([, name]) => name)
    expect(new Set(names).size).toBe(2)
    expect(names.every((name) => name.length <= 32)).toBe(true)
  })

  it("leaves a port out with the reserved vlan it is set to", () => {
    const ports = "Gi1/0/1 access 1003\nGi1/0/2 access 10 voice 1003\nGi1/0/3 access 10"
    const ios = build("cisco-ios", "10 A\n1003 X", ports).ports
    expect(ios).not.toMatch(/1003|1\/0\/[12]\b/)
    expect(ios).toContain("interface GigabitEthernet1/0/3\n")
    const nxos = plan("10 A", "Eth1/1 access 3970")
    const [finding] = reviewPlan(nxos.vlans, nxos.ports, vlanPlatform("cisco-nxos"))
    expect(finding).toMatchObject({ id: "reserved", why: expect.stringContaining("every port") })
  })

  it("puts an untagged vlan on the netplan port itself", () => {
    const { gateways, dhcp, notes } = build(
      "netplan",
      "10 A 10.0.10.0/24\n20 B 10.0.20.0/24\n99 N 10.0.99.0/24",
      "eth0 trunk 10,99 native 99"
    )
    expect(gateways).toBe(`network:
  version: 2
  ethernets:
    eth0:
      addresses:
        - "10.0.99.1/24"
  vlans:
    vlan10:
      id: 10
      link: eth0
      addresses:
        - "10.0.10.1/24"
`)
    expect(dhcp).toContain("10.0.99.2")
    // not on this trunk, so nothing hands out its addresses either
    expect(dhcp).not.toContain("10.0.20.2")
    expect(notes.join(" ")).toMatch(/does not allow VLAN 20/)
  })

  it("leaves vlan 1 untagged on a trunk with no native vlan, as a cisco switch does", () => {
    const list = "1 default 192.168.1.0/24\n10 A 10.0.10.0/24"
    const ports = (id: string) => build(id, list, "ether1 trunk all").ports
    expect(ports("mikrotik-routeros")).toContain("interface=ether1 pvid=1 frame-types=admit-all\n")
    expect(ports("mikrotik-routeros")).toContain("vlan-ids=1 tagged=bridge1 untagged=ether1\n")
    expect(ports("linux-bridge")).toContain("bridge vlan add dev eth1 vid 1 pvid untagged\n")
    expect(ports("juniper-junos")).toContain(" native-vlan-id 1\n")
    expect(build("netplan", list, "eth0 trunk all").gateways).toContain(
      '    eth0:\n      addresses:\n        - "192.168.1.1/24"\n'
    )
  })
})

describe("review", () => {
  it("leaves out what a port keeps for the mode it is not in", () => {
    const vlans = "10 Users 10.0.10.0/24\n20 Servers 10.0.20.0/24\n99 Native"
    const trunk = `interface GigabitEthernet1/0/48
 switchport access vlan 50
 switchport voice vlan 60
 switchport trunk native vlan 99
 switchport trunk allowed vlan 10,20
 switchport mode trunk`
    expect(review(vlans, trunk)).toEqual([])
    expect(review(`${vlans}\n50 Old\n60 Voice`, trunk)).toEqual([])
    const access = parsePorts(`interface Ethernet1/5
  switchport mode access
  switchport access vlan 10
  switchport trunk native vlan 50
  switchport trunk allowed vlan 20,50`).ports
    expect(access).toMatchObject([{ mode: "access", access: 10, allowed: "all", native: null }])
    // nx-os and eos do not print the mode of an access port, their default
    const quiet = parsePorts(`interface Ethernet1/6
  switchport
  switchport access vlan 20
  switchport trunk native vlan 50
  switchport trunk allowed vlan 10`).ports
    expect(quiet).toMatchObject([{ mode: "access", access: 20, allowed: "all", native: null }])
  })

  it("accepts a plan that fits together", () => {
    expect(review(VLANS, PORTS)).toEqual([])
  })

  it("reports what the generator could not make right", () => {
    expect(review("20 Users", "Gi1/0/1 access 30")).toEqual(["broken undefined-1"])
    expect(review("20 Users", "Gi1/0/1 access 20\nGigabitEthernet1/0/1 access 20")).toEqual([
      "broken ports",
    ])
    expect(review("10 A 10.0.0.0/23\n20 B 10.0.1.0/24")).toEqual(["broken overlap-0-1"])
    expect(review("10 A 10.0.0.0/24 gw 10.0.1.1")).toEqual(["broken gateway-10-10.0.0.0/24"])
    expect(review("10 A 10.0.0.255/24")).toEqual(["broken gateway-10-10.0.0.0/24"])
    expect(review("10 same\n20 Same")).toEqual(["broken name-10"])
  })

  it("knows which ids each platform keeps", () => {
    expect(review("1003 x")).toEqual(["broken legacy"])
    expect(review("1003 x", "", "aruba-cx")).toEqual(["improve legacy"])
    expect(review("4000 x")).toEqual([])
    expect(review("4000 x", "", "cisco-nxos")).toEqual(["broken reserved"])
  })

  it("covers the native vlan mistakes", () => {
    const list = "10 A 10.0.10.0/24\n20 B 10.0.20.0/24\n99 Native"
    expect(review(list, "Gi1/0/48 trunk 10,20")).toEqual(["improve native-1"])
    expect(review(list, "Gi1/0/48 trunk 10 native 20")).toEqual(["risk native-1"])
    expect(review(list, "Gi1/0/48 trunk 10 native 77")).toEqual(["broken native-missing-1"])
    expect(review(list, "Gi1/0/47 trunk 10 native 99\nGi1/0/48 trunk 10")).toEqual([
      "risk native-differs",
    ])
  })

  it("notices a vlan no trunk carries, and one a trunk should not", () => {
    expect(review("10 A\n20 B\n99 N", "Gi1/0/1 access 20\nGi1/0/48 trunk 10 native 99")).toEqual([
      "risk stranded",
    ])
    expect(review("10 A\n99 N", "Gi1/0/48 trunk 10,50-52 native 99")).toEqual(["improve allowed-1"])
  })

  it("says when two ports translate to one name", () => {
    const read = plan("20 A", "Gi1/0/1 access 20\nTe1/1/1 access 20")
    const [finding] = reviewPlan(read.vlans, read.ports, vlanPlatform("cisco-nxos"))
    expect(finding).toMatchObject({ id: "ports", severity: "broken" })
    expect(finding.why).toMatch(/same Cisco NX-OS name/)
    expect(reviewPlan(read.vlans, read.ports, vlanPlatform("cisco-ios"))).toEqual([])
  })

  it("names a port set twice the way it was typed, with every line", () => {
    const read = plan("20 A", "Gi1/0/1-2 access 20\nGi1/0/1 access 20\ngi1/0/2 access 20")
    const [finding] = reviewPlan(read.vlans, read.ports, vlanPlatform("juniper-junos"))
    expect(finding.title).toBe("Gi1/0/1, Gi1/0/2 are set twice, on lines 1, 2, 3.")
  })
})

describe("saved plans", () => {
  it("turns the rows of an older project into lines", () => {
    expect(
      readSavedPlan({
        vlans: [{ id: 20, name: "Users", subnets: ["192.168.20.0/24"], description: "User desks" }],
        ports: [
          { name: "GigabitEthernet1/0/1", mode: "access", accessVlan: 20, description: "PC" },
          { name: "GigabitEthernet1/0/24", mode: "trunk", allowedVlans: "10, 20", nativeVlan: 10 },
        ],
        vendor: "aruba-cx",
      })
    ).toEqual({
      vlans: "20 Users 192.168.20.0/24 # User desks",
      ports: "GigabitEthernet1/0/1 access 20 # PC\nGigabitEthernet1/0/24 trunk 10,20 native 10",
    })
    expect(readSavedPlan({})).toBeNull()
  })
})
