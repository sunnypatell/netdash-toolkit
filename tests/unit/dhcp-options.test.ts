import { describe, expect, it } from "vitest"
import fc from "fast-check"
import {
  OPTIONS,
  VENDORS,
  VENDOR_IDS,
  decodeBytes,
  decodeNames,
  decodeOption,
  decodeRoutes,
  encodeBootJob,
  encodeListJob,
  encodeNames,
  encodeRouteJob,
  encodeRoutes,
  encodeSearchJob,
  encodeVendor,
  formatSeconds,
  parseHex,
  parseRoute,
  parseSeconds,
  readField,
  readPaste,
  toHex,
  toWire,
  type Encoded,
  type Outcome,
} from "@/lib/dhcp-options"
import { SERVERS, SERVER_IDS } from "@/lib/dhcp-servers"

// known vectors come from vendor documents and rfcs, not from this encoder

function must<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new Error(outcome.error)
  return outcome.value
}
const bytesOf = (hex: string) => must(parseHex(hex))
const hexOf = (outcome: Outcome<Encoded>, code = 43) =>
  toHex(must(outcome).options.find((item) => item.code === code)!.data)

const octet = fc.integer({ min: 0, max: 255 })
const address = fc.tuple(octet, octet, octet, octet).map((parts) => parts.join("."))
const label = fc.stringMatching(/^[a-z0-9]([a-z0-9-]{0,14}[a-z0-9])?$/)
const domain = fc.array(label, { minLength: 2, maxLength: 5 }).map((labels) => labels.join("."))
const payload = fc.uint8Array({ minLength: 1, maxLength: 255 })

describe("option 43 by vendor", () => {
  it.each([
    ["unifi", "192.168.1.10", "0104c0a8010a"],
    // cisco document 97066
    ["cisco", "192.168.10.5, 192.168.10.20", "f108c0a80a05c0a80a14"],
    // catalyst 9800 17.15 guide: f305.ac10.0118.02 is catalyst mode, 01 is meraki
    ["cisco-wifi7", "172.16.1.24", "f305ac10011802"],
    ["meraki", "172.16.1.24", "f305ac10011801"],
    // ruckus knowledge base 000008703
    ["ruckus", "192.168.1.120", "060d3139322e3136382e312e313230"],
    ["ruckus-zd", "192.168.40.11", "030d3139322e3136382e34302e3131"],
    ["aruba", "192.168.1.1", "3139322e3136382e312e31"],
  ] as const)("%s", (vendor, text, hex) => {
    expect(hexOf(encodeVendor(vendor, text))).toBe(hex)
  })

  it("uses the options fortinet reads instead of 43", () => {
    expect(hexOf(encodeVendor("fortiap", "192.168.0.1"), 138)).toBe("c0a80001")
    expect(hexOf(encodeVendor("fortimanager", "172.18.60.115"), 240)).toBe("ac123c73")
    expect(hexOf(encodeVendor("fortimanager", "fmg.example.com"), 241)).toBe(
      toHex(new TextEncoder().encode("fmg.example.com"))
    )
  })

  it("builds sub-options by hand in any mix of types", () => {
    const text = "1 192.168.1.10\n0x02 text hi\n3 0x0fa0\n4 u16 1500"
    expect(hexOf(encodeVendor("generic", text))).toBe(
      "0104c0a8010a02026869" + "03020fa0" + "040205dc"
    )
  })

  it("names the bad value instead of encoding something else", () => {
    for (const vendor of VENDOR_IDS) {
      expect(encodeVendor(vendor, "").ok, vendor).toBe(false)
    }
    expect(encodeVendor("cisco", "192.168.10.500")).toMatchObject({
      ok: false,
      error: expect.stringContaining("192.168.10.500"),
    })
    expect(encodeVendor("unifi", "10.0.0.1 10.0.0.2").ok).toBe(false)
    expect(encodeVendor("aruba-instant", "Branch, 10.0.0.1, key").ok).toBe(false)
  })

  it("every example in the form encodes and reads back", () => {
    for (const vendor of VENDOR_IDS) {
      const { options } = must(encodeVendor(vendor, VENDORS[vendor].example))
      for (const item of options) {
        expect(decodeOption(item.code, item.data).problem, vendor).toBeNull()
      }
    }
  })
})

describe("classless routes", () => {
  it("matches the descriptor table in rfc 3442", () => {
    const row = (line: string) => toHex(encodeRoutes([must(parseRoute(`${line} 0.0.0.0`))]), ".")
    expect(row("0.0.0.0/0")).toBe("00.00.00.00.00")
    expect(row("10.0.0.0/8")).toBe("08.0a.00.00.00.00")
    expect(row("10.17.0.0/16")).toBe("10.0a.11.00.00.00.00")
    expect(row("10.27.129.0/24")).toBe("18.0a.1b.81.00.00.00.00")
    expect(row("10.229.0.128/25")).toBe("19.0a.e5.00.80.00.00.00.00")
    expect(row("10.198.122.47/32")).toBe("20.0a.c6.7a.2f.00.00.00.00")
  })

  it("reads a route the ways people paste one", () => {
    const expected = { destination: "10.0.0.0", prefix: 8, gateway: "192.168.1.1" }
    for (const line of [
      "10.0.0.0/8 via 192.168.1.1",
      "10.0.0.0/8,192.168.1.1",
      "10.0.0.0/8 -> 192.168.1.1",
      "ip route 10.0.0.0 255.0.0.0 192.168.1.1",
      "10.9.9.9/8 192.168.1.1",
    ]) {
      expect(must(parseRoute(line)), line).toEqual(expected)
    }
    expect(must(parseRoute("default 10.0.0.1"))).toMatchObject({
      prefix: 0,
      destination: "0.0.0.0",
    })
    expect(must(parseRoute("10.1.0.0/16 on-link")).gateway).toBe("0.0.0.0")
    for (const line of [
      "10.0.0.0 192.168.1.1",
      "10.0.0.0/33 10.0.0.1",
      "10.0.0.0/8",
      "x/8 1.1.1.1",
    ]) {
      expect(parseRoute(line).ok, line).toBe(false)
    }
  })

  it("warns when a client would lose its default route", () => {
    expect(must(encodeRouteJob("10.0.0.0/8 via 192.168.1.1")).notes[0]).toMatchObject({
      severity: "risk",
      fix: "0.0.0.0/0 via 192.168.1.1",
    })
    const complete = must(encodeRouteJob("10.0.0.0/8 via 192.168.1.1\n0.0.0.0/0 via 192.168.1.1"))
    expect(complete.notes.some((item) => item.severity === "risk")).toBe(false)
    expect(complete.options.map((item) => item.code)).toEqual([121, 249])
  })

  it("round trips any route list", () => {
    const route = fc.record({
      destination: address,
      prefix: fc.integer({ min: 0, max: 32 }),
      gateway: address,
    })
    fc.assert(
      fc.property(fc.array(route, { minLength: 1, maxLength: 12 }), (routes) => {
        const parsed = routes.map((r) =>
          must(parseRoute(`${r.destination}/${r.prefix} via ${r.gateway}`))
        )
        const decoded = must(decodeRoutes(encodeRoutes(parsed)))
        expect(
          decoded.map(({ destination, prefix, gateway }) => ({ destination, prefix, gateway }))
        ).toEqual(parsed)
      })
    )
  })
})

describe("domain search", () => {
  it("compresses the example in rfc 3397", () => {
    expect(toHex(must(encodeNames(["eng.apple.com", "marketing.apple.com"])))).toBe(
      "03656e67056170706c6503636f6d00" + "096d61726b6574696e67c004"
    )
  })

  it("round trips any list of names", () => {
    fc.assert(
      fc.property(fc.array(domain, { minLength: 1, maxLength: 12 }), (names) => {
        const decoded = must(decodeNames(must(encodeNames(names))))
        expect(decoded.map((entry) => entry.name.toLowerCase())).toEqual(names)
      })
    )
  })

  it("never costs more than the plain form", () => {
    fc.assert(
      fc.property(fc.array(domain, { minLength: 1, maxLength: 12 }), (names) => {
        const plain = names.reduce((sum, name) => sum + name.length + 2, 0)
        expect(must(encodeNames(names)).length).toBeLessThanOrEqual(plain)
      })
    )
  })

  it("turns an international name into its dns form", () => {
    const { options } = must(encodeSearchJob("bücher.example"))
    expect(decodeOption(119, options[0].data).value).toBe("xn--bcher-kva.example")
  })

  it("refuses names dns cannot carry, and pointers that loop", () => {
    expect(encodeNames(["bad..name"]).ok).toBe(false)
    expect(encodeNames([`${"a".repeat(64)}.com`]).ok).toBe(false)
    expect(decodeNames(bytesOf("c000")).ok).toBe(false)
    expect(decodeNames(bytesOf("0161c000")).ok).toBe(false)
    expect(decodeNames(bytesOf("056170")).ok).toBe(false)
  })
})

describe("boot and single options", () => {
  it("sends the server as text in 66 and as addresses in 150", () => {
    const { options } = must(encodeBootJob("10.0.0.5 10.0.0.6", "SEP.cnf.xml"))
    expect(options.map((item) => item.code)).toEqual([66, 67, 150])
    expect(toHex(options[0].data)).toBe(toHex(new TextEncoder().encode("10.0.0.5")))
    expect(toHex(options[2].data)).toBe("0a0000050a000006")
    expect(must(encodeBootJob("tftp.example.com", "")).options.map((item) => item.code)).toEqual([
      66,
    ])
    expect(encodeBootJob("", "").ok).toBe(false)
  })

  it("encodes each option in its own type", () => {
    const list = must(
      encodeListJob(
        "51 8h\n26 1400\n15 corp.example.com\n61 00:1a:2b:3c:4d:5e\n42 10.0.0.1, 10.0.0.2"
      )
    )
    expect(list.options.map((item) => toHex(item.data))).toEqual([
      "00007080",
      "0578",
      toHex(new TextEncoder().encode("corp.example.com")),
      "01001a2b3c4d5e",
      "0a0000010a000002",
    ])
  })

  it("rejects a value that does not fit the option", () => {
    for (const text of [
      "26 70000",
      "1 255.255.255.0 10.0.0.1",
      "300 x",
      "51 soon",
      "42 ntp",
      "6",
    ]) {
      expect(encodeListJob(text).ok, text).toBe(false)
    }
    expect(encodeListJob("6 1.1.1.1\n6 9.9.9.9")).toMatchObject({
      error: expect.stringContaining("twice"),
    })
  })

  it("every example in the reference encodes and reads back clean", () => {
    for (const info of OPTIONS.filter((item) => item.example)) {
      const { options } = must(encodeListJob(`${info.code} ${info.example}`))
      const decoded = decodeOption(info.code, options[0].data)
      expect(decoded.problem, String(info.code)).toBeNull()
      expect(decoded.value.length, String(info.code)).toBeGreaterThan(0)
    }
  })

  it("reads and prints lengths of time", () => {
    expect(must(parseSeconds("1d 12h"))).toBe(129600)
    expect(must(parseSeconds("infinite"))).toBe(0xffffffff)
    expect(parseSeconds("8 parsecs?").ok).toBe(false)
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 0xfffffffe }), (seconds) => {
        expect(must(parseSeconds(formatSeconds(seconds)))).toBe(seconds)
      })
    )
  })
})

describe("type, length, value", () => {
  it("round trips any set of options, splitting long ones (rfc 3396)", () => {
    const item = fc.record({
      code: fc.integer({ min: 1, max: 254 }),
      data: fc.uint8Array({ minLength: 0, maxLength: 700 }),
    })
    fc.assert(
      fc.property(fc.uniqueArray(item, { selector: (o) => o.code, maxLength: 8 }), (options) => {
        const { options: read, problem } = readField(toWire(options))
        expect(problem).toBeNull()
        expect(read.map((o) => [o.code, toHex(o.data)])).toEqual(
          options.map((o) => [o.code, toHex(o.data)])
        )
      })
    )
  })

  it("says what is missing from a paste that was cut short", () => {
    const { options, problem } = readField(bytesOf("350105 3304 0000"))
    expect(options.map((item) => item.code)).toEqual([53])
    expect(problem).toMatch(/Option 51 says it is 4 bytes long, but 2 are left/)
  })
})

describe("reading a paste", () => {
  it("takes hex in every common notation", () => {
    const expected = "0104c0a8010a"
    for (const text of [
      "0104c0a8010a",
      "01:04:c0:a8:01:0a",
      "1:4:c0:a8:1:a",
      "01-04-C0-A8-01-0A",
      "0104.c0a8.010a",
      "0x0104c0a8010a",
      "0x01,0x04,0xC0,0xA8,0x01,0x0A",
      "\\x01\\x04\\xc0\\xa8\\x01\\x0a",
      "1, 4, 192, 168, 1, 10",
      "0000  01 04 c0 a8 01 0a   ......",
    ]) {
      expect(toHex(must(readPaste(text)).data), text).toBe(expected)
    }
    expect(readPaste("0104c0a8010").ok).toBe(false)
    expect(readPaste("hello there").ok).toBe(false)
  })

  it("reads its own output back from every server format", () => {
    const vendorPayload = fc
      .uint8Array({ minLength: 4, maxLength: 60 })
      .filter((data) => data.some((byte) => byte > 126))
    fc.assert(
      fc.property(vendorPayload, (data) => {
        const encoded: Encoded = {
          options: [{ code: 43, kind: "vendor", data, values: [toHex(data)] }],
          notes: [],
          vendorClass: "ubnt",
        }
        for (const server of SERVER_IDS) {
          const paste = must(readPaste(SERVERS[server].render(encoded)))
          expect(toHex(paste.data), server).toBe(toHex(data))
          expect(paste.code, server).toBe(43)
        }
      }),
      { numRuns: 60 }
    )
  })

  it.each([
    ["0104c0a8010a", 43, "UniFi controller: 192.168.1.10"],
    ["f108c0a80a05c0a80a14", 43, "Cisco controllers: 192.168.10.5, 192.168.10.20"],
    ["f305ac10011801", 43, "Cisco Wi-Fi 7: run as Meraki, controllers 172.16.1.24"],
    ["060d3139322e3136382e312e313230", 43, "Ruckus SmartZone: 192.168.1.120"],
    ["180a0a0ac0a80101", 121, "10.10.10.0/24 via 192.168.1.1"],
    [
      "03656e67056170706c6503636f6d00096d61726b6574696e67c004",
      119,
      "eng.apple.com, marketing.apple.com",
    ],
    [
      "010600040 00a0105 02080006 001a2b3c4d5e",
      82,
      "Circuit ID: VLAN 10, module 1, port 5; Remote ID: Switch 00:1a:2b:3c:4d:5e",
    ],
  ])("works out what %s is", (hex, code, value) => {
    const decoded = decodeBytes(bytesOf(hex.replaceAll(" ", "")), null)
    expect(decoded.how).toBe("guess")
    expect(decoded.options[0]).toMatchObject({ code, value, problem: null })
  })

  it("prefers the option the reader names over its own guess", () => {
    const decoded = decodeBytes(bytesOf("180a0a0ac0a80101"), 249)
    expect(decoded).toMatchObject({ how: "option", options: [{ code: 249 }] })
    // header and all
    expect(decodeBytes(bytesOf("2b060104c0a8010a"), 43).options[0].value).toMatch(/192\.168\.1\.10/)
  })

  it("reads a whole options field", () => {
    const decoded = decodeBytes(
      bytesOf(
        "63825363 350105 3604c0a80101 330400007080 0104ffffff00 0f08636f72702e6c616e ff 0000"
      ),
      null
    )
    expect(decoded.how).toBe("field")
    expect(decoded.options.map((item) => [item.code, item.value])).toEqual([
      [53, "ACK"],
      [54, "192.168.1.1"],
      [51, "8h (28800 seconds)"],
      [1, "255.255.255.0"],
      [15, "corp.lan"],
    ])
  })

  it("reads a packet, its addresses and options hidden in the old header fields", () => {
    const header = new Uint8Array(236)
    header.set([2, 1, 6, 0])
    header.set([192, 168, 1, 50], 16)
    header.set([0x00, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e], 28)
    header.set([12, 2, 0x68, 0x69, 255], 108)
    const packet = `${toHex(header)}63825363350102340101ff`
    expect(decodeBytes(bytesOf(packet), null)).toMatchObject({
      how: "packet",
      packet: { clientMac: "00:1a:2b:3c:4d:5e", offered: "192.168.1.50", relay: null },
      options: [{ code: 53, value: "Offer" }, { code: 52 }, { code: 12, value: "hi" }],
    })
  })

  it("reads a time offset west of utc as a negative number", () => {
    expect(decodeOption(2, bytesOf("ffffb9b0")).value).toBe("-18000 seconds")
    expect(hexOf(encodeListJob("2 -18000"), 2)).toBe("ffffb9b0")
    expect(encodeListJob("2 9999999999").ok).toBe(false)
  })

  it("reads every architecture a client lists", () => {
    expect(decodeOption(93, bytesOf("00070010")).value).toBe(
      "UEFI, 64-bit x86; UEFI HTTP boot, 64-bit x86"
    )
    expect(decodeOption(93, bytesOf("000700")).problem).toMatch(/groups of 2/)
  })

  it("never throws, whatever the bytes", () => {
    fc.assert(
      fc.property(payload, fc.option(fc.integer({ min: 1, max: 254 })), (data, code) => {
        const decoded = decodeBytes(data, code)
        expect(decoded.options.length > 0 || decoded.problem !== null).toBe(true)
        for (const item of decoded.options) {
          expect(item.parts.length, String(item.code)).toBeGreaterThanOrEqual(0)
        }
      }),
      { numRuns: 500 }
    )
  })
})

describe("server configuration", () => {
  const unifi = must(encodeVendor("unifi", "192.168.1.10"))

  it("writes option 43 the way each server documents", () => {
    expect(SERVERS.cisco.render(unifi)).toContain("option 43 hex 0104c0a8010a")
    expect(SERVERS.isc.render(unifi)).toContain(
      "option vendor-encapsulated-options 01:04:c0:a8:01:0a;"
    )
    expect(SERVERS.isc.render(unifi)).toContain('option vendor-class-identifier, 0, 4) = "ubnt"')
    expect(SERVERS.dnsmasq.render(unifi)).toBe(
      "dhcp-vendorclass=set:ubnt,ubnt\ndhcp-option=tag:ubnt,43,01:04:c0:a8:01:0a"
    )
    expect(SERVERS.windows.render(unifi)).toContain(
      "-OptionId 43 -Value 0x01,0x04,0xc0,0xa8,0x01,0x0a"
    )
    expect(SERVERS.mikrotik.render(unifi)).toContain("code=43 value=0x0104c0a8010a")
    expect(SERVERS.fortigate.render(unifi)).toContain('set value "0104C0A8010A"')
    expect(SERVERS.pfsense.render(unifi)).toMatch(/Type {4}String\n {2}Value {3}01:04:c0:a8:01:0a/)
  })

  it("redefines option 43 as binary for kea, whose own definition refuses raw bytes", () => {
    const config = JSON.parse(SERVERS.kea.render(unifi))
    expect(config["client-classes"][0]).toMatchObject({
      test: "substring(option[60].hex,0,4) == 'ubnt'",
      "option-def": [{ code: 43, type: "binary" }],
      "option-data": [{ code: 43, "csv-format": false, data: "0104C0A8010A" }],
    })
  })

  it("uses each server's own command where it has one", () => {
    const pool = must(encodeListJob("3 10.0.0.1\n6 10.0.0.2\n15 corp.example.com\n51 1d 2h 30m"))
    const ios = SERVERS.cisco.render(pool)
    expect(ios).toContain(" default-router 10.0.0.1")
    expect(ios).toContain(" dns-server 10.0.0.2")
    expect(ios).toContain(" domain-name corp.example.com")
    expect(ios).toContain(" lease 1 2 30")
    expect(SERVERS.windows.render(pool)).toContain("-LeaseDuration 1.02:30:00")
    expect(SERVERS.isc.render(pool)).toContain("default-lease-time 95400;")
    expect(JSON.parse(SERVERS.kea.render(pool))["valid-lifetime"]).toBe(95400)
    expect(SERVERS.fortigate.render(pool)).toContain("set lease-time 95400")
  })

  it("defines the numbers a server does not know", () => {
    const boot = must(encodeBootJob("10.0.0.5", ""))
    expect(SERVERS.isc.render(boot)).toContain("option option-150 code 150 = array of ip-address;")
    expect(SERVERS.windows.render(boot)).toContain(
      '-OptionId 150 -Name "TFTP server addresses" -Type IPv4Address -MultiValued'
    )
    // a bare address would be sent as four bytes, and option 66 is text
    expect(SERVERS.dnsmasq.render(boot)).toContain("dhcp-option=66,31:30:2e:30:2e:30:2e:35")
  })

  it("renders every reference option for every server", () => {
    for (const info of OPTIONS.filter((item) => item.example)) {
      const encoded = must(encodeListJob(`${info.code} ${info.example}`))
      for (const server of SERVER_IDS) {
        const text = SERVERS[server].render(encoded)
        expect(text, `${server} ${info.code}`).not.toMatch(/undefined|NaN|null/)
        expect(text.length, `${server} ${info.code}`).toBeGreaterThan(5)
      }
    }
  })
})
