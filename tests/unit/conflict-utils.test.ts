import { describe, expect, it } from "vitest"
import {
  conflictFindings,
  conflictVerdict,
  findConflicts,
  type Conflict,
} from "@/lib/conflict-utils"
import { readListing } from "@/lib/oui/listing"

const check = (text: string) => findConflicts(readListing(text))
const kinds = (text: string) => check(text).conflicts.map(({ kind }) => kind)
const pairs = (text: string) => readListing(text).entries.map(({ ip, hex }) => [ip, hex])

const A = "001A2B3C4D5E"
const B = "3CD92B112233"

describe("reading tables", () => {
  it.each([
    [
      "windows arp -a",
      `Interface: 192.168.1.9 --- 0xb
  Internet Address      Physical Address      Type
  192.168.1.1           00-1a-2b-3c-4d-5e     dynamic`,
    ],
    ["linux ip neigh", "192.168.1.1 dev eth0 lladdr 00:1a:2b:3c:4d:5e REACHABLE"],
    ["linux arp -n", "192.168.1.1   ether   00:1a:2b:3c:4d:5e   C   eth0"],
    ["macos arp -a", "? (192.168.1.1) at 0:1a:2b:3c:4d:5e on en0 ifscope [ethernet]"],
    ["cisco ios", "Internet  192.168.1.1    12   001a.2b3c.4d5e  ARPA   Vlan10"],
    ["cisco asa", "\tinside 192.168.1.1 001a.2b3c.4d5e 312"],
    ["fortigate", "192.168.1.1   3   00:1a:2b:3c:4d:5e internal"],
    ["juniper", "00:1a:2b:3c:4d:5e 192.168.1.1  router.lan  ge-0/0/1.0  none"],
    ["procurve", "  192.168.1.1     001a2b-3c4d5e dynamic   A1"],
    ["huawei", "192.168.1.1   001a-2b3c-4d5e  20   D-0   GE0/0/1"],
    ["mikrotik", " 0 DC 192.168.1.1   00:1A:2B:3C:4D:5E bridge"],
    ["arp-scan", "192.168.1.1\t00:1a:2b:3c:4d:5e\tCIMSYS Inc"],
    ["dnsmasq", "1766570000 00:1a:2b:3c:4d:5e 192.168.1.1 laptop 01:00:1a:2b:3c:4d:5e"],
    ["cisco dhcp binding", "192.168.1.1   0100.1a2b.3c4d.5e   Dec 25 2026 10:00 AM  Automatic"],
    ["csv, mac first", "MAC Address,Hostname,IP Address\n00:1A:2B:3C:4D:5E,printer,192.168.1.1"],
    ["snmp walk", "IP-MIB::ipNetToMediaPhysAddress.2.192.168.1.1 = Hex-STRING: 00 1A 2B 3C 4D 5E "],
    [
      "nmap -sn",
      "Nmap scan report for router.lan (192.168.1.1)\nHost is up.\nMAC Address: 00:1A:2B:3C:4D:5E (Unknown)",
    ],
    [
      "isc reservation",
      "host router { hardware ethernet 00:1a:2b:3c:4d:5e; fixed-address 192.168.1.1; }",
    ],
  ])("%s", (_name, text) => {
    expect(pairs(text)).toEqual([["192.168.1.1", A]])
  })

  it("reads ipv6 neighbours", () => {
    expect(pairs("fe80::1 dev eth0 lladdr 00:1a:2b:3c:4d:5e router STALE")).toEqual([
      ["fe80::1", A],
    ])
    expect(pairs("2001:db8:1:2:3:4:5:6   00-1a-2b-3c-4d-5e  Reachable (Router)")).toEqual([
      ["2001:db8:1:2:3:4:5:6", A],
    ])
  })

  it("takes the address column of a dhcp export, not its scope", () => {
    const [entry] = readListing(
      `"ScopeId","IPAddress","ClientId","HostName","AddressState"\n"192.168.1.0","192.168.1.30","00-1a-2b-3c-4d-5e","pc-1","Active"`
    ).entries
    expect(entry).toMatchObject({ ip: "192.168.1.30", host: "pc-1", source: "lease" })
  })

  it("keeps the switch port and vlan of a mac table", () => {
    const [cisco] = readListing("  10    001a.2b3c.4d5e    DYNAMIC     Gi1/0/4").entries
    expect(cisco).toMatchObject({ source: "port", vlan: "10", where: "Gi1/0/4" })
    const [aruba] = readListing("00:1a:2b:3c:4d:5e   20   dynamic   1/1/7").entries
    expect(aruba).toMatchObject({ source: "port", vlan: "20", where: "1/1/7" })
  })

  it("names the device a table came from, by prompt or comment", () => {
    const { entries } = readListing(
      `core-sw1#show ip arp\nInternet 10.0.0.1 1 001a.2b3c.4d5e ARPA Vlan1\n\nroot@gw:~# ip neigh\n10.0.0.1 dev eth0 lladdr 00:1a:2b:3c:4d:5e REACHABLE\n\n# branch\n10.0.0.1 00:1a:2b:3c:4d:5e`
    )
    expect(entries.map(({ from }) => from)).toEqual(["core-sw1", "gw", "branch"])
  })

  it("counts addresses nobody answered for instead of dropping them", () => {
    const { silent, entries } = readListing(
      `? (192.168.1.7) at (incomplete) on en0
192.168.1.8 dev eth0 FAILED
Internet  192.168.1.9   0   Incomplete      ARPA
192.168.1.10   00-00-00-00-00-00   Unreachable`
    )
    expect(entries).toEqual([])
    expect(silent.map(({ ip }) => ip)).toEqual([
      "192.168.1.7",
      "192.168.1.8",
      "192.168.1.9",
      "192.168.1.10",
    ])
  })

  it("keeps every bsd entry whose octets lost a zero", () => {
    expect(
      pairs(`? (10.0.0.1) at 8:0:27:1a:2b:3c on en0
? (10.0.0.2) at 0:1a:2b:3c:4d:5e on en0`)
    ).toEqual([
      ["10.0.0.1", "0800271A2B3C"],
      ["10.0.0.2", A],
    ])
  })
})

describe("one address, several devices", () => {
  it("is a conflict when two macs claim it", () => {
    const report = check("192.168.1.10 00:1a:2b:3c:4d:5e\n192.168.1.10 3c:d9:2b:11:22:33")
    expect(report.conflicts).toHaveLength(1)
    expect(report.conflicts[0]).toMatchObject({ kind: "address", ip: "192.168.1.10" })
    expect(conflictVerdict(report).sentence).toContain("192.168.1.10 is used by more than one")
  })

  it("is not a conflict when the same device appears in two sources", () => {
    const text = `ip,mac,lease end\n192.168.1.10,00:1a:2b:3c:4d:5e,2026-01-01\n\n192.168.1.10 dev eth0 lladdr 00:1a:2b:3c:4d:5e`
    expect(kinds(text)).toEqual([])
    expect(check(text).compared).toBe(1)
  })

  it("ignores broadcast and multicast rows", () => {
    const report = check(`Interface: 10.0.0.5 --- 0x3
  10.0.0.255   ff-ff-ff-ff-ff-ff   static
  224.0.0.22   01-00-5e-00-00-16   static
Interface: 10.0.1.5 --- 0x4
  10.0.1.255   ff-ff-ff-ff-ff-ff   static`)
    expect(report.conflicts).toEqual([])
    expect(report.skipped).toBe(3)
  })

  it("allows one link-local address on two links", () => {
    expect(
      kinds("fe80::1 dev eth0 lladdr 00:1a:2b:3c:4d:5e\nfe80::1 dev wlan0 lladdr 3c:d9:2b:11:22:33")
    ).toEqual([])
    expect(
      kinds("fe80::1 dev eth0 lladdr 00:1a:2b:3c:4d:5e\nfe80::1 dev eth0 lladdr 3c:d9:2b:11:22:33")
    ).toEqual(["address"])
  })

  it("points at the switch port, and asks for it only when it is unknown", () => {
    const report = check(`192.168.1.10 00:1a:2b:3c:4d:5e
192.168.1.10 3c:d9:2b:11:22:33
sw1#show mac address-table
  10  001a.2b3c.4d5e  DYNAMIC  Gi1/0/4`)
    const [finding] = conflictFindings(report, { vendorOf: () => undefined })
    expect(finding.evidence).toContain("port Gi1/0/4 on sw1, VLAN 10")
    expect(finding.fix).toBe("show mac address-table address 3cd9.2b11.2233")
  })

  it("mentions arp spoofing when a claimant also holds another address", () => {
    const report = check(`192.168.1.1 00:1a:2b:3c:4d:5e
192.168.1.1 3c:d9:2b:11:22:33
192.168.1.50 3c:d9:2b:11:22:33`)
    const finding = conflictFindings(report, { vendorOf: () => undefined }).find(
      ({ severity }) => severity === "broken"
    )
    expect(finding?.why).toContain("3c:d9:2b:11:22:33 also answers for 192.168.1.50")
    expect(finding?.why).toContain("ARP spoofing")
  })
})

describe("what a clean result can claim", () => {
  it("says one table cannot show a duplicate", () => {
    const verdict = conflictVerdict(check("10.0.0.1 00:1a:2b:3c:4d:5e\n10.0.0.2 3c:d9:2b:11:22:33"))
    expect(verdict.sentence).toContain("cannot rule them out")
    expect(verdict.caution).toContain("second reading")
  })
  it("drops the caution once something was compared", () => {
    const verdict = conflictVerdict(check("10.0.0.1 00:1a:2b:3c:4d:5e\n10.0.0.1 00:1a:2b:3c:4d:5e"))
    expect(verdict.caution).toBeUndefined()
  })
  it("does not judge ip addresses it never saw", () => {
    expect(conflictVerdict(check("10 001a.2b3c.4d5e DYNAMIC Gi0/1")).sentence).toContain(
      "no IP addresses"
    )
  })
})

const isc = (ip: string, state: string, mac: string) =>
  `lease ${ip} {\n  starts 4 2026/12/24 10:00:00;\n  binding state ${state};\n  next binding state free;\n  hardware ethernet ${mac};\n}`

describe("leases", () => {
  it("does not read isc lease history as a conflict", () => {
    const text = [
      isc("192.0.2.5", "free", "00:1a:2b:3c:4d:5e"),
      isc("192.0.2.5", "active", "3c:d9:2b:11:22:33"),
      "192.0.2.5 dev eth0 lladdr 3c:d9:2b:11:22:33",
    ].join("\n")
    expect(kinds(text)).toEqual([])
    expect(readListing(text).expired).toBe(1)
  })

  it("lets the last active isc lease win", () => {
    const text = [
      isc("192.0.2.5", "active", "00:1a:2b:3c:4d:5e"),
      isc("192.0.2.5", "active", "3c:d9:2b:11:22:33"),
    ].join("\n")
    expect(pairs(text)).toEqual([["192.0.2.5", B]])
  })

  it("keeps the newest dated lease, whatever the order of the export", () => {
    const text = `ip,mac,lease start
192.0.2.5,3c:d9:2b:11:22:33,2026-07-02 09:00
192.0.2.5,00:1a:2b:3c:4d:5e,2026-07-01 09:00

192.0.2.5 dev eth0 lladdr 3c:d9:2b:11:22:33`
    expect(kinds(text)).toEqual([])
  })

  it("compares a dnsmasq lease file with the devices that answer", () => {
    const text =
      "1766570000 00:1a:2b:3c:4d:5e 10.0.0.50 lan-pc 01:00:1a:2b:3c:4d:5e\n0 08:00:27:1a:2b:3c 10.0.0.51 * *\n\n10.0.0.50 dev eth0 lladdr 3c:d9:2b:11:22:33 REACHABLE"
    expect(readListing(text).entries).toMatchObject([
      { source: "lease", host: "lan-pc", where: undefined },
      { source: "lease", host: undefined },
      { source: "table" },
    ])
    expect(check(text).conflicts).toMatchObject([
      { kind: "lease", users: [{ hex: B }], leased: { hex: A } },
    ])
    // a switch prints an age, a device, an address and a port
    expect(readListing("10 00:1a:2b:3c:4d:5e 10.0.0.50 Gi0/1 dynamic").entries[0].source).toBe(
      "table"
    )
  })

  it.each([
    [
      "windows",
      `IPAddress       ScopeId         ClientId             HostName             AddressState         LeaseExpiryTime
---------       -------         --------             --------             ------------         ---------------
10.0.5.21       10.0.5.0        00-1b-21-3a-4b-5c    finance-pc.corp.local Active              12/27/2026 9:00:00 AM
10.0.5.22       10.0.5.0        00-1a-2b-3c-4d-5e    print-room.corp.local ActiveReservation`,
      undefined,
    ],
    [
      "cisco snooping",
      `sw1#show ip dhcp snooping binding
MacAddress          IpAddress        Lease(sec)  Type           VLAN  Interface
------------------  ---------------  ----------  -------------  ----  --------------------
00:1B:21:3A:4B:5C   10.0.5.21        85235       dhcp-snooping   5     GigabitEthernet1/0/5
00:1A:2B:3C:4D:5E   10.0.5.22        85235       dhcp-snooping   5     GigabitEthernet1/0/6`,
      "sw1",
    ],
  ])("compares a printed %s lease table with the devices that answer", (_name, leases, from) => {
    const text = `${leases}

Interface: 10.0.5.9 --- 0xb
  Internet Address      Physical Address      Type
  10.0.5.21             00-1b-21-3a-4b-5c     dynamic
  10.0.5.22             3c-d9-2b-11-22-33     dynamic`
    expect(readListing(text).entries.map(({ source }) => source)).toEqual([
      "lease",
      "lease",
      "table",
      "table",
    ])
    expect(readListing(text).entries[0].from).toBe(from)
    expect(check(text).conflicts).toMatchObject([
      { kind: "lease", ip: "10.0.5.22", users: [{ hex: B }], leased: { hex: A } },
    ])
    expect(conflictVerdict(check(text)).sentence).toBe(
      "No address answers twice, but 1 DHCP lease does not match."
    )
  })

  describe("in a kea file", () => {
    const kea = (...rows: string[]) =>
      ["address,hwaddr,client_id,valid_lifetime,expire,subnet_id,hostname,state", ...rows].join(
        "\n"
      )
    const row = (mac: string, state: number, lifetime = 4000) =>
      `10.0.0.50,${mac},,${lifetime},1766570000,1,pc,${state}`
    const seen = "\n\n10.0.0.50 dev eth0 lladdr 3c:d9:2b:11:22:33 REACHABLE"
    const mac = "00:1a:2b:3c:4d:5e"

    it.each([
      ["in use", [row(mac, 0)], ["lease"]],
      ["expired", [row(mac, 2)], []],
      ["released", [row(mac, 3)], []],
      ["renewed and then released", [row(mac, 0), row(mac, 0), row(mac, 3)], []],
      ["deleted", [row(mac, 0), row(mac, 0, 0)], []],
      ["given to another device since", [row(mac, 0), row("3c:d9:2b:11:22:33", 0)], []],
      // kea drops the device of a declined address
      ["declined", [row(mac, 0), row("", 1)], ["refused"]],
      ["declined and then leased", [row("", 1), row(mac, 0)], ["lease"]],
      // the deleted row keeps the state, and stays until the file is cleaned up
      ["declined and then deleted", [row("", 1), row("", 1, 0)], []],
      ["leased, declined and deleted", [row(mac, 0), row("", 1, 0)], []],
    ])("reads a lease that is %s", (_name, rows, expected) => {
      expect(kinds(kea(...rows) + seen)).toEqual(expected)
    })

    it("counts a deleted lease as past, and one with no MAC address as unread", () => {
      const listing = readListing(kea(row("", 1, 0), row("", 0).replace("0.50", "0.51")))
      expect(listing).toMatchObject({ refused: [], silent: [], expired: 1, unread: [{ line: 3 }] })
    })

    it("keeps the files of two servers apart", () => {
      expect(kinds(`${kea(row(mac, 0))}\n\n${kea(row("08:00:27:1a:2b:3c", 0))}`)).toEqual([
        "leases",
      ])
    })
  })

  it("reports a device that uses someone else's lease once", () => {
    const text = `ip,mac,lease start
192.0.2.5,00:1a:2b:3c:4d:5e,2026-07-01 09:00

192.0.2.5 dev eth0 lladdr 3c:d9:2b:11:22:33
192.0.2.5 dev eth0 lladdr 3c:d9:2b:11:22:33`
    const { conflicts } = check(text)
    expect(conflicts).toHaveLength(1)
    const [conflict] = conflicts as Extract<Conflict, { kind: "lease" }>[]
    expect(conflict).toMatchObject({ kind: "lease", users: [{ hex: B }], leased: { hex: A } })
  })

  it("reports an address leased twice when nothing dates the leases", () => {
    expect(
      kinds("ip,mac,scope\n10.0.0.5,00:1a:2b:3c:4d:5e,lan\n10.0.0.5,3c:d9:2b:11:22:33,lan")
    ).toEqual(["leases"])
  })

  it("believes a dhcp server that set an address aside", () => {
    expect(kinds("lease 10.0.0.9 {\n  binding state abandoned;\n}")).toEqual(["refused"])
    expect(kinds("IPAddress,ClientId,HostName\n10.0.0.9,0a-00-00-09-00-00,BAD_ADDRESS")).toEqual([
      "refused",
    ])
  })
})

describe("one device, several addresses", () => {
  const finding = (text: string) => conflictFindings(check(text), { vendorOf: () => undefined })[0]

  it("is a note, with the normal reasons", () => {
    const note = finding("10.0.0.20 00:1a:2b:3c:4d:5e\n10.0.9.21 00:1a:2b:3c:4d:5e")
    expect(note.severity).toBe("info")
    expect(note.why).toContain("proxy ARP")
  })
  it("is a risk when one of them looks like the gateway of the others", () => {
    expect(finding("10.0.0.1 00:1a:2b:3c:4d:5e\n10.0.0.21 00:1a:2b:3c:4d:5e").severity).toBe("risk")
  })
  it("is expected of a vrrp router", () => {
    const vrrp = finding("10.0.0.1 00:00:5e:00:01:0a\n10.0.0.21 00:00:5e:00:01:0a")
    expect(vrrp.severity).toBe("info")
    expect(vrrp.why).toContain("VRRP virtual router, ID 10")
  })
  it("says nothing about a host with ipv4 and ipv6", () => {
    expect(
      kinds("10.0.0.5 00:1a:2b:3c:4d:5e\nfe80::5 00:1a:2b:3c:4d:5e\n2001:db8::5 00:1a:2b:3c:4d:5e")
    ).toEqual([])
  })
})

describe("one device, several switch ports", () => {
  it("matters on one switch, and is normal across two", () => {
    const port = (name: string, where: string) =>
      `${name}#show mac address-table\n  10  001a.2b3c.4d5e  DYNAMIC  ${where}`
    expect(kinds(`${port("sw1", "Gi1/0/4")}\n${port("sw2", "Gi1/0/48")}`)).toEqual([])
    expect(kinds(`${port("sw1", "Gi1/0/4")}\n${port("sw1", "Gi1/0/9")}`)).toEqual(["ports"])
  })
})
