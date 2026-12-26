import { describe, expect, it } from "vitest"
import { addressRows, machineSentence, onlyHere, portRows, whoCanReach } from "@/lib/this-machine"
import type { DesktopOps, NetworkAddress } from "@/types/desktop"

type Settings = DesktopOps["interfaces"]["result"]

const address = (
  text: string,
  scope: NetworkAddress["scope"],
  prefix = 24,
  family: 4 | 6 = 4
): NetworkAddress => ({ address: text, prefix, family, scope })

const machine = (exit?: Settings["exit"]): Settings => ({
  dnsServers: [],
  ...(exit === undefined ? {} : { exit }),
  interfaces: [
    {
      name: "lo",
      mac: "00:00:00:00:00:00",
      internal: true,
      addresses: [address("127.0.0.1", "loopback", 8)],
    },
    {
      name: "bridge0",
      mac: "02:00:00:00:00:01",
      internal: false,
      addresses: [address("172.20.0.1", "private", 16)],
    },
    {
      name: "eth0",
      mac: "02:00:00:00:00:02",
      internal: false,
      addresses: [
        address("fe80::1", "link-local", 64, 6),
        address("192.168.1.20", "private"),
        address("2001:db8::20", "global", 64, 6),
      ],
    },
  ],
})

describe("addresses", () => {
  it("lists what other machines use before what only this one does", () => {
    expect(addressRows(machine()).map((row) => row.address)).toEqual([
      "2001:db8::20",
      "172.20.0.1",
      "192.168.1.20",
      "fe80::1",
      "127.0.0.1",
    ])
  })

  it("names the address the traffic leaves from, not a virtual switch's", () => {
    const exit = { address: "192.168.1.20", interface: "eth0", gateway: "192.168.1.1" }
    expect(machineSentence(machine(exit))).toBe(
      "This machine is 192.168.1.20 on eth0 and reaches the internet through 192.168.1.1."
    )
    expect(machineSentence(machine({ address: "10.8.0.2", interface: "wg0" }))).toMatch(
      /10\.8\.0\.2 on wg0, and internet traffic goes straight into that link/
    )
  })

  it("only says there is no way out when that is known", () => {
    expect(machineSentence(machine(null))).toMatch(/no route to the internet/)
    expect(machineSentence(machine())).toBe("This machine is 2001:db8::20 on eth0.")
    expect(machineSentence({ interfaces: [], dnsServers: [] })).toMatch(/not on a network/)
  })
})

describe("open ports", () => {
  const port = (text: string, pid = 1) =>
    ({ protocol: "tcp", port: 443, address: text, pid, process: "web" }) as const

  it("folds one program's addresses on one port into one row", () => {
    const rows = portRows([port("0.0.0.0"), port("::"), port("127.0.0.1", 2)])
    expect(rows.map((row) => row.addresses)).toEqual([["0.0.0.0", "::"], ["127.0.0.1"]])
  })

  it.each([
    [["0.0.0.0", "::1"], "Any network this machine is on"],
    [["127.0.0.1", "::1"], "This machine only"],
    [["192.168.1.20", "127.0.0.1"], "The network of 192.168.1.20"],
    [["192.168.1.20", "fe80::1%12"], "The networks of 192.168.1.20 and fe80::1"],
  ])("reads %j as %s", (addresses, wanted) => expect(whoCanReach(addresses)).toBe(wanted))

  it("knows a loopback address in every spelling", () => {
    expect(
      ["127.0.0.1", "127.0.0.53", "::1", "::ffff:127.0.0.1"].every((a) => onlyHere(port(a)))
    ).toBe(true)
    expect(["0.0.0.0", "::", "::12", "12.7.0.1"].some((a) => onlyHere(port(a)))).toBe(false)
  })
})
