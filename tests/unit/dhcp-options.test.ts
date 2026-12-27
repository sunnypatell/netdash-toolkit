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
  optionInfo,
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

  it("asks how to write a sub-option that is a bare number", () => {
    expect(encodeVendor("generic", "3 4000")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/u16/),
    })
    expect(hexOf(encodeVendor("generic", "3 u16 4000"))).toBe("03020fa0")
    expect(hexOf(encodeVendor("generic", "3 text 4000"))).toBe("030434303030")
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

  it.each([
    ["37 64", "40", "64"],
    ["38 7200", "00001c20", "2h (7200 seconds)"],
    ["22 576", "0240", "576"],
    ["24 600", "00000258", "10m (600 seconds)"],
    ["20 1", "01", "On"],
    ["29 off", "00", "Off"],
    ["25 1500, 1400", "05dc0578", "1500, 1400"],
    ["117 6", "0006", "6"],
    ["93 7", "0007", "UEFI, 64-bit x86"],
    ["69 10.0.0.9", "0a000009", "10.0.0.9"],
    ["14 /tmp/core", "2f746d702f636f7265", "/tmp/core"],
    // poly, shoretel, adtran and cisco phones, and wyse thin clients
    ["144 VLAN-A=10;", "564c414e2d413d31303b", "VLAN-A=10;"],
    ["156 ftpservers=10.1.1.1", "667470736572766572733d31302e312e312e31", "ftpservers=10.1.1.1"],
    ["157 VlanID=2", "566c616e49443d32", "VlanID=2"],
    ["159 http://10.0.0.5/a", "687474703a2f2f31302e302e302e352f61", "http://10.0.0.5/a"],
    ["162 /wyse", "2f77797365", "/wyse"],
    // rfc 3361: 1 before addresses, 0 before names
    ["120 10.0.0.5", "010a000005", "10.0.0.5"],
    ["120 sip.example.com", "0003736970076578616d706c6503636f6d00", "sip.example.com"],
    ["120 010a000005", "010a000005", "10.0.0.5"],
    // raw bytes are fine as long as they fit the option
    ["37 0x40", "40", "64"],
    ["38 0x00001c20", "00001c20", "2h (7200 seconds)"],
    ["119 0x04636f727000", "04636f727000", "corp"],
  ])("writes %s in the type the rfc gives it", (line, hex, value) => {
    const [only] = must(encodeListJob(line)).options
    expect(toHex(only.data)).toBe(hex)
    expect(decodeOption(only.code, only.data)).toMatchObject({ value, problem: null })
  })

  it.each([
    ["200 64", /0x40 for the number, 0x3634 for the text/],
    ["132 100", /0x64 for the number/],
    ["53 5", /format of its own/],
    ["37 0x0040", /Expected 1 byte, but this is 2 bytes/],
    ["33 10.0.0.0", /pairs/],
    ["120 10.0.0.5, sip.example.com", /addresses or names/],
  ])("does not guess the bytes of %s", (line, error) => {
    expect(encodeListJob(line)).toMatchObject({ ok: false, error: expect.stringMatching(error) })
  })

  it("sends text for an option with a format of its own, and says what the number is for", () => {
    const { notes } = must(encodeListJob("148 agilemode=agile-cloud;"))
    expect(notes.map((item) => item.title).join()).toMatch(/registered as ".+", which has a format/)
    expect(must(encodeListJob("148 0x0a000005")).notes).toEqual([])
    expect(must(encodeListJob("200 text")).notes).toEqual([])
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
    expect(must(parseSeconds("2 months"))).toBe(2 * 30 * 86400)
    expect(must(parseSeconds("1 year"))).toBe(365 * 86400)
    expect(must(parseSeconds("1.5 hours"))).toBe(5400)
    for (const text of ["8 parsecs?", "5 potatoes", "99999999999", "-5"]) {
      expect(parseSeconds(text).ok, text).toBe(false)
    }
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 0xfffffffe }), (seconds) => {
        expect(must(parseSeconds(formatSeconds(seconds)))).toBe(seconds)
      })
    )
  })
})

describe("names and codes", () => {
  it("names every assigned option, with or without a reader for it", () => {
    expect(optionInfo(208).name).toBe("PXELINUX magic")
    expect(optionInfo(210).name).toBe("PXELINUX path prefix")
    expect(optionInfo(105).name).toBe("Unassigned or site-specific")
  })

  it("reads the codes of option 55 as the numbers they are", () => {
    expect(hexOf(encodeListJob("55 1,3,6,15"), 55)).toBe("0103060f")
    expect(hexOf(encodeListJob("55 0103060f"), 55)).toBe("0103060f")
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
    ["Set-DhcpServerv4OptionValue -ScopeId $s -OptionId 3 -Value 192.168.1.1", 3, "192.168.1.1"],
    [
      "Set-DhcpServerv4OptionValue -ScopeId $s -OptionId 42 -Value 10.10.20.30,10.10.20.31",
      42,
      "10.10.20.30, 10.10.20.31",
    ],
    ["dhcp-option=26,1400", 26, "1400"],
    ["dhcp-option=tag:vlan10,42,10.10.20.30", 42, "10.10.20.30"],
    [" option 42 ip 10.10.20.30 10.10.20.31", 42, "10.10.20.30, 10.10.20.31"],
    ["option 66 ascii 10.0.0.5", 66, "10.0.0.5"],
    ["option interface-mtu 1400;", 26, "1400"],
    ['option bootfile-name "boot\\\\x64\\\\wdsnbp.com";', 67, "boot\\x64\\wdsnbp.com"],
    ['{ "code": 26, "csv-format": true, "data": "1400" }', 26, "1400"],
    ['{ "code": 43, "csv-format": false, "data": "0104C0A8010A" }', 43, /192\.168\.1\.10/],
  ])("reads %s", (line, code, value) => {
    const { data, code: read } = must(readPaste(line))
    expect(read).toBe(code)
    const { value: shown, problem } = decodeOption(code, data)
    expect(problem).toBeNull()
    if (typeof value === "string") expect(shown).toBe(value)
    else expect(shown).toMatch(value)
  })

  it("reads its own output back for every option and server", () => {
    // these servers keep the value in a field of their own, or cannot hold it at all
    const elsewhere = new Set([1, 6, 15, 51, 61])
    const seldom = Object.entries({
      20: "1",
      22: "576",
      24: "600",
      25: "1500, 1400",
      37: "64",
      38: "7200",
      69: "10.0.0.9",
      117: "6, 44",
      120: "sip.example.com",
    }).map(([code, example]) => ({ code: Number(code), example }))
    for (const { code, example } of [...OPTIONS.filter((item) => item.example), ...seldom]) {
      if (elsewhere.has(code)) continue
      const encoded = must(encodeListJob(`${code} ${example}`))
      for (const server of SERVER_IDS) {
        const where = `${server} ${code}`
        const paste = must(readPaste(SERVERS[server].render(encoded)))
        expect(paste.code, where).toBe(code)
        expect(toHex(paste.data), where).toBe(toHex(encoded.options[0].data))
      }
    }
  })

  it("reads several options out of one config, and never picks between two values", () => {
    const pool = must(encodeListJob("3 10.0.0.1\n26 1400\n42 10.0.0.5, 10.0.0.6"))
    for (const server of ["cisco", "isc", "kea", "dnsmasq", "windows"] as const) {
      const { data, code } = must(readPaste(SERVERS[server].render(pool)))
      const read = decodeBytes(data, code)
      expect(read.how, server).toBe("field")
      expect(
        read.options.map((item) => [item.code, item.value]),
        server
      ).toEqual([
        [3, "10.0.0.1"],
        [26, "1400"],
        [42, "10.0.0.5, 10.0.0.6"],
      ])
    }
    expect(readPaste("dhcp-option=3,10.0.0.1\ndhcp-option=3,10.0.1.1")).toMatchObject({
      ok: false,
      error: expect.stringContaining("twice"),
    })
  })

  // "3=10.0.0.1 ; 6=10.0.0.53", or the reason nothing is read
  const said = (text: string) => {
    const paste = readPaste(text)
    if (!paste.ok) return paste.error
    const { options } = decodeBytes(paste.value.data, paste.value.code)
    return options.map(({ code, value }) => `${code}=${value}`).join(" ; ")
  }

  it("keeps a fortigate address pool apart from the options around it", () => {
    // the sample of the fortios 6.2 cookbook
    const sample = (dns: string) => `config system dhcp server
    edit 1
        ${dns}
        set default-gateway 192.168.1.2
        set netmask 255.255.255.0
        set interface "port1"
        config ip-range
            edit 1
                set start-ip 192.168.1.1
                set end-ip 192.168.1.1
            next
            edit 2
                set start-ip 192.168.1.3
                set end-ip 192.168.1.254
            next
        end
        set timezone-option default
        set tftp-server "172.16.1.2"
    next
end`
    expect(said(sample("set dns-service default"))).toBe(
      "3=192.168.1.2 ; 1=255.255.255.0 ; 150=172.16.1.2"
    )
    const servers = "set dns-server1 10.0.0.53\n        set dns-server2 10.0.0.54"
    expect(said(sample(servers))).toMatch(/^6=10\.0\.0\.53, 10\.0\.0\.54 ; 3=192\.168\.1\.2 ; /)
  })

  // fortios shows no type for an option left at its default, hex
  it.each([
    ["set code 26", 'set value "0578"', "26=1400"],
    ["set code 26", 'set value "05DC"', "26=1500"],
    ["set code 23", 'set value "40"', "23=64"],
    ["set code 26\nset type hex", 'set value "2328"', "26=9000"],
    ["set code 60\nset type string", 'set value "504943"', "60=504943"],
    ["set code 42\nset type ip", 'set ip "10.0.0.5" "10.0.0.6"', "42=10.0.0.5, 10.0.0.6"],
    ["set code 15", 'set value "corp.lan"', /^Option 15 has no type here, and FortiOS .* hex/],
  ])("reads the fortigate option %j with %j", (head, value, expected) => {
    const block = `config options\nedit 1\n${head}\n${value}\nnext\nend`
    const typed = block.replace(/^/gm, "FGT60F (1) # ")
    for (const paste of [block, typed]) {
      if (typeof expected === "string") expect(said(paste)).toBe(expected)
      else expect(said(paste)).toMatch(expected)
    }
  })

  it.each([
    ["option 26 value 0578", "26=1400"],
    ["option 26: 0578", "26=1400"],
    ["option 26: 05DC", "26=1500"],
    ["option 26: 1400", "26=1400"],
  ])("takes %j for hex only where it is written like hex", (line, expected) => {
    expect(said(line)).toBe(expected)
  })

  it.each([
    ["#dhcp-option=3,1.2.3.4\ndhcp-option=3,10.0.0.1", "3=10.0.0.1"],
    ["#dhcp-option=3,1.2.3.4\n#dhcp-option=option:router,1.2.3.4", /^Every line .* comment/],
    ["dhcp-option=19,0   # option ip-forwarding off", "19=Off"],
    ["/* option routers 10.0.0.9; */ option routers 10.0.0.1;", "3=10.0.0.1"],
    ["dhcp-option=3,10.0.0.1\ndhcp-option-force=3,10.0.0.2", /^Option 3 is in there twice/],
    ["dhcp-option=3,10.0.0.1\ndhcp-option=option:router,10.0.0.1", "3=10.0.0.1"],
    [
      `add name=lan code=6 value="'10.0.0.1'"\nadd name=guest code=6 value="'8.8.8.8'"`,
      /^Option 6 is in there twice with different values/,
    ],
  ])("reads only the lines that count in %j", (text, expected) => {
    if (typeof expected === "string") expect(said(text)).toBe(expected)
    else expect(said(text)).toMatch(expected)
  })

  it("reads a vendor's own options inside option 43, or leaves them out by name", () => {
    const space = `option space ubnt;
option ubnt.unifi-address code 1 = ip-address;`
    const value = "option ubnt.unifi-address 201.10.7.31;  ### controller ###"
    const routers = "option routers 10.10.10.2;"
    const carried = `${space}\nclass "ubnt" {\n  vendor-option-space ubnt;\n}\n${value}\n${routers}`
    expect(said(carried)).toBe("43=UniFi controller: 201.10.7.31 ; 3=10.10.10.2")
    const loose = `${space}\n${value}\n${routers}`
    expect(said(loose)).toBe("3=10.10.10.2")
    expect(must(readPaste(loose)).left).toMatch(/^Left out: ubnt\.unifi-address \(a part of/)
    const kea = `{"name": "unifi-address", "space": "ubnt", "code": 1, "data": "10.0.0.5"}`
    expect(said(kea)).toMatch(/does not give the bytes for ubnt\.unifi-address/)
    const compared = `option arch code 93 = unsigned integer 16;
if option arch = 00:07 {
  filename "bootx64.efi";
}`
    expect(said(compared)).toBe("Nothing here gives a DHCP option a value.")
  })

  it.each([
    "option 43 hex-string 0104c0a8010a",
    "option 43 {\n    hex-string 0104c0a8010a;\n}",
    "$value = 0x01,0x04,0xC0,0xA8,0x01,0x0A\nSet-DhcpServerv4OptionValue -OptionId 43 -Value $value",
    "Set-DhcpServerv4OptionValue -OptionId 43 -Value ([byte[]](1,4,192,168,1,10))",
    "Set-DhcpServerv4OptionValue -OptionId 43 -Value 1,4,192,168,1,10",
    "DHCP option 43 value: 0104c0a8010a",
    "Vendor-Option (43), length 6: 0104 c0a8 010a",
    `"code": 43, "data": "01:04:c0:a8:01:0a"`,
  ])("finds the option 43 bytes in %j", (text) => {
    expect(said(text)).toBe("43=UniFi controller: 192.168.1.10")
  })

  it("reads option 77 with its lengths (rfc 3004) or as plain text", () => {
    expect(said("option 77 hex 0469505845")).toBe("77=iPXE")
    expect(said("option 77 ascii iPXE")).toBe("77=iPXE")
  })

  it("takes a lone line break in option 252 for a value left empty on purpose", () => {
    for (const text of ['dhcp-option=252,"\\n"', "option 252 hex 0a"]) {
      const { data, code } = must(readPaste(text))
      expect(decodeBytes(data, code).options[0], text).toMatchObject({
        value: expect.stringMatching(/empty/i),
        problem: null,
      })
    }
  })

  it("reads a dnsmasq line the way dnsmasq does", () => {
    // option 66 is a name to it, so colon hex goes out letter by letter
    expect(said("dhcp-option=66,31:30:2e:31")).toBe("66=31:30:2e:31")
    expect(said("dhcp-option=vendor:PXEClient,1,0.0.0.0")).toBe(
      "43=Sub-option 1: 00 00 00 00 (0.0.0.0 as addresses)"
    )
    expect(said("dhcp-option=58,1h")).toBe("58=1h (3600 seconds)")
    const times = must(encodeListJob("58 1 hour\n59 2 hours"))
    expect(SERVERS.dnsmasq.render(times)).toBe("dhcp-option=58,3600\ndhcp-option=59,7200")
  })

  it("gives a number the width dnsmasq gives it", () => {
    const sent = (line: string) => toHex(must(readPaste(`dhcp-option=${line}`)).data)
    expect(sent("38,7200")).toBe("00001c20")
    expect(sent("option:tcp-keepalive,7200")).toBe("00001c20")
    expect(sent("22,68")).toBe("0044")
    expect(sent("93,7")).toBe("0007")
    // it has no width for this one, and two bytes are too few for the client
    expect(sent("24,600")).toBe("0258")
  })

  it("knows that a dnsmasq line without a value turns the option off", () => {
    expect(readPaste("dhcp-option=3")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^This turns option 3 off/),
    })
    expect(must(readPaste("dhcp-option=option:router\ndhcp-option=6,10.0.0.53"))).toMatchObject({
      code: 6,
      left: expect.stringMatching(/^This turns option 3 off/),
    })
    expect(must(readPaste("dhcp-option=80"))).toMatchObject({ code: 80, data: new Uint8Array() })
  })

  it("says which formats it reads when a config is none of them", () => {
    const junos =
      "set access address-assignment pool P1 family inet dhcp-attributes router 10.0.0.1"
    const eos = "dhcp server\n   subnet 10.0.10.0/24\n      default-gateway 10.0.10.1"
    const tcpdump = `10.0.0.1.67 > 10.0.0.9.68: BOOTP/DHCP, Reply, length 300, Flags [none]
\t  Magic Cookie 0x63825363
\t    Default-Gateway (3), length 4: 192.168.1.1
\t    Domain-Name (15), length 8: "corp.lan"`
    const older = `\t    Domain-Name Option 15, length 8: "corp.lan"`
    for (const config of [junos, eos, tcpdump, older]) {
      expect(readPaste(config)).toMatchObject({
        ok: false,
        error: expect.stringMatching(/in a form this page can read. It reads hex, packet dumps/),
      })
    }
  })

  it("does not take digits without an option number for hex", () => {
    for (const text of ["value 1400", "lease 10 12 30"])
      expect(readPaste(text).ok, text).toBe(false)
    expect(readPaste("option 26")).toMatchObject({ error: expect.stringMatching(/Option 26/) })
  })

  it("answers a long paste of escaped quotes or of one letter at once", () => {
    const start = performance.now()
    expect(readPaste('\\"name\\": '.repeat(10_000)).ok).toBe(false)
    expect(readPaste(`v=DKIM1; p=${"A".repeat(100_000)}`).ok).toBe(false)
    expect(performance.now() - start).toBeLessThan(1000)
  })

  it("says so when an option that holds text has bytes that are not", () => {
    expect(decodeOption(12, bytesOf("c0a80101"))).toMatchObject({
      value: "c0 a8 01 01",
      problem: expect.stringContaining("not text"),
    })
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

  it.each([
    [
      "tcpdump -X",
      `12:00:01.123456 IP 10.0.0.1.67 > 255.255.255.255.68: BOOTP/DHCP, Reply, length 300
\t0x0000:  6382 5363 3501 0536 04c0 a801 01ff 0000  c.Sc5..6........
\t0x0010:  0000 0000 0000 0000 0000 0000 0000 0000  ................
\t0x0020:  0000 0000 0000 0000 0000 0000 0000 0000  ................
\t0x0030:  0000 0000 0000                           beef..`,
    ],
    [
      "hexdump -C",
      `00000000  63 82 53 63 35 01 05 36  04 c0 a8 01 01 ff 00 00  |c.Sc5..6........|
00000010  00 00 00 00 00 00 00 00  00 00 00 00 00 00 00 00  |................|
*
00000030  00 00 00 00 00 00                                 |......|
00000036`,
    ],
    [
      "Format-Hex",
      `           Path: C:\\offer.bin

           00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F

00000000   63 82 53 63 35 01 05 36 04 C0 A8 01 01 FF 00 00  cSc5..6.À¨.....
00000010   00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00  ................
00000020   00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00  ................
00000030   00 00 00 00 00 00                                ......`,
    ],
    [
      "od -x",
      `0000000 8263 6353 0135 3605 c004 01a8 ff01 0000
0000020 0000 0000 0000 0000 0000 0000 0000 0000
*
0000060 0000 0000 0000
0000066`,
    ],
    [
      "od -Ax -x",
      `000000 8263 6353 0135 3605 c004 01a8 ff01 0000
000010 0000 0000 0000 0000 0000 0000 0000 0000
*
000030 0000 0000 0000
000036`,
    ],
    [
      "od -t x4",
      `0000000 63538263 36050135 01a8c004 0000ff01
0000020 00000000 00000000 00000000 00000000
*
0000060 00000000 00000000
0000066`,
    ],
    [
      "xxd -c 32",
      `00000000: 6382 5363 3501 0536 04c0 a801 01ff 0000 0000 0000 0000 0000 0000 0000 0000 0000  c.Sc5..6........................
00000020: 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000                           ......................`,
    ],
    [
      "a cisco capture",
      `0
  0000:  63825363 35010536 04C0A801 01FF0000   c.Sc5..6........
  0010:  00000000 00000000 00000000 00000000   ................
  0020:  00000000 00000000 00000000 00000000   ................
  0030:  00000000 0000                         ......`,
    ],
  ])("reads what %s prints, with the lines around the bytes", (_, dump) => {
    const { data, code, left } = must(readPaste(dump))
    expect(toHex(data)).toBe(`638253633501053604c0a80101ff${"00".repeat(40)}`)
    expect(left).toBeUndefined()
    expect(decodeBytes(data, code)).toMatchObject({
      problem: null,
      options: [
        { code: 53, value: "ACK" },
        { code: 54, value: "192.168.1.1" },
      ],
    })
  })

  it("reads the first of several packets in one dump, and says so", () => {
    const packet = (type: string) => `IP 0.0.0.0.68 >\n\t0x0000:  6382 5363 3501 ${type}ff`
    const { data, left } = must(readPaste(`${packet("01")}\n${packet("03")}`))
    expect(toHex(data)).toBe("63825363350101ff")
    expect(left).toMatch(/only the first/)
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

  it("quotes a windows boot path the way each server reads it", () => {
    const boot = must(encodeBootJob("", "boot\\x64\\wdsnbp.com"))
    expect(SERVERS.isc.render(boot)).toContain('option bootfile-name "boot\\\\x64\\\\wdsnbp.com";')
    expect(SERVERS.windows.render(boot)).toContain('-Value "boot\\x64\\wdsnbp.com"')
    const odd = must(encodeListJob('67 é"$x`'))
    expect(SERVERS.isc.render(odd)).toContain('option bootfile-name "\\303\\251\\"$x`";')
    expect(SERVERS.windows.render(must(encodeListJob('67 a"$x`')))).toContain('-Value "a`"`$x``"')
  })

  it("says where kea and ios need something else than the value itself", () => {
    const note = (server: "kea" | "cisco", text: string) =>
      SERVERS[server].note?.(must(encodeListJob(text)))
    expect(SERVERS.kea.note?.(unifi)).toMatch(/^Merge this into Dhcp4\. .*classes/)
    expect(note("kea", "43 0x0104c0a8010a")).toMatch(/option-def in Dhcp4/)
    expect(note("kea", "3 10.0.0.1")).toMatch(/one entry of subnet4/)
    expect(SERVERS.cisco.render(must(encodeListJob("51 90 seconds")))).toContain("lease 0 0 2")
    expect(note("cisco", "51 90 seconds")).toMatch(/rounded up/)
  })

  it("defines the numbers a server does not know", () => {
    const boot = must(encodeBootJob("10.0.0.5", ""))
    expect(SERVERS.isc.render(boot)).toContain("option option-150 code 150 = array of ip-address;")
    expect(SERVERS.windows.render(boot)).toContain(
      '-OptionId 150 -Name "TFTP server addresses" -Type IPv4Address -MultiValued'
    )
    // dnsmasq sends colon hex for option 66 letter by letter, so the name stays in quotes
    expect(SERVERS.dnsmasq.render(boot)).toContain('dhcp-option=66,"10.0.0.5"')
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
