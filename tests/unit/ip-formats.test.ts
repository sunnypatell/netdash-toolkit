import { describe, expect, it } from "vitest"
import {
  MAX_IPV4_INT,
  browserReads,
  formsOf,
  howOthersRead,
  ipv4Forms,
  ipv4Relatives,
  readAddress,
  readList,
  specialUseScope,
  withFormat,
} from "@/lib/ip-formats"
import { ipv4ToInt } from "@/lib/network-utils"

const read = (text: string) => readAddress(text)?.address ?? null
const form = (address: string, id: string) =>
  formsOf(readAddress(address)!).find((item) => item.id === id)?.value

describe("reading any notation", () => {
  it.each([
    ["192.168.1.1", "192.168.1.1"],
    ["3232235777", "192.168.1.1"],
    ["-1062731519", "192.168.1.1"],
    ["0xC0A80101", "192.168.1.1"],
    ["C0A80101", "192.168.1.1"],
    ["0xc0.0xa8.0x1.0x1", "192.168.1.1"],
    ["030052000401", "192.168.1.1"],
    ["0o30052000401", "192.168.1.1"],
    ["0300.0250.01.01", "192.168.1.1"],
    ["192.168.257", "192.168.1.1"],
    ["192.11010305", "192.168.1.1"],
    ["127.1", "127.0.0.1"],
    ["11000000101010000000000100000001", "192.168.1.1"],
    ["11000000 10101000 00000001 00000001", "192.168.1.1"],
    ["0b11000000101010000000000100000001", "192.168.1.1"],
    ["c0 a8 01 01", "192.168.1.1"],
    ["\\xc0\\xa8\\x01\\x01", "192.168.1.1"],
    ["1.1.168.192.in-addr.arpa", "192.168.1.1"],
    ["192[.]168[.]1[.]1", "192.168.1.1"],
    ["192.168.1.1:8443", "192.168.1.1"],
    ["http://0x7f.1:8080/admin", "127.0.0.1"],
    ["\u2460\u2461\u2466.0.0.1", "127.0.0.1"],
    ["%31%32%37.0.0.1", "127.0.0.1"],
    ["10-0-0-1.example.internal", "10.0.0.1"],
    ["ec2-52-1-2-3.compute.amazonaws.com", "52.1.2.3"],
    ["2001:0DB8:0:0:0:0:0:1", "2001:db8::1"],
    ["[2001:db8::1]:443", "2001:db8::1"],
    ["http://[::ffff:127.0.0.1]/", "::ffff:127.0.0.1"],
    ["42540766411282592856903984951653826561", "2001:db8::1"],
    ["0x20010db8000000000000000000000001", "2001:db8::1"],
    ["20010db8000000000000000000000001", "2001:db8::1"],
    ["2001-db8--1.ipv6-literal.net", "2001:db8::1"],
    ["1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa", "2001:db8::1"],
  ])("%s is %s", (text, address) => {
    expect(read(text)).toBe(address)
  })

  it("reads unpadded groups one by one instead of gluing them together", () => {
    // both came out as a wrong address when the dots were stripped first
    expect(read("c0.a8.1.1")).toBe("192.168.1.1")
    expect(read("11000000.10101000.1.1")).toBe("192.168.1.1")
  })

  it.each([
    "",
    "notanip",
    "cafe",
    "0x",
    "256.1.1.1",
    "1.2.3.4.5",
    "v1.2.3.4",
    "10.0.0.1-10.0.0.5",
    "example.com",
    "3232235777abc",
    "0o9",
    String(1n << 128n),
    "0x1ffffffffffffffffffffffffffffffff",
  ])("refuses %j", (text) => {
    expect(readAddress(text)).toBeNull()
  })

  it("keeps the zone of a link-local address", () => {
    expect(readAddress("fe80::1%eth0")).toMatchObject({ address: "fe80::1", zone: "eth0" })
    expect(readAddress("http://[fe80::1%25eth0]/")).toMatchObject({ zone: "eth0" })
  })

  it("names the host when a url hides it behind an @", () => {
    const reading = readAddress("https://example.com@2130706433/login")!
    expect(reading.address).toBe("127.0.0.1")
    expect(reading.notes[0]).toContain("not example.com")
  })
})

describe("text with more than one meaning", () => {
  it("offers the reversed byte order for a hex dump", () => {
    const reading = readAddress("0100007F")!
    expect(reading.address).toBe("1.0.0.127")
    expect(reading.others[0]).toMatchObject({ address: "127.0.0.1" })
    expect(reading.others[0].how).toContain("/proc/net/tcp")
  })

  it("offers hex beside an eight-digit integer", () => {
    const reading = readAddress("10101010")!
    expect(reading.address).toBe("0.154.33.18")
    expect(reading.others.map(({ address }) => address)).toContain("16.16.16.16")
  })

  it("reads equipment padding as decimal and a stray zero as octal, and offers the other", () => {
    expect(readAddress("192.168.010.001")).toMatchObject({
      address: "192.168.10.1",
      others: [{ address: "192.168.8.1" }],
    })
    expect(readAddress("0177.0.0.1")).toMatchObject({
      address: "127.0.0.1",
      others: [{ address: "177.0.0.1" }],
    })
  })
})

describe("who reads it how", () => {
  const answers = (text: string) => howOthersRead(text).map(({ address }) => address)

  it("splits browsers, strict parsers and the ones that drop zeros", () => {
    expect(answers("0177.0.0.1")).toEqual(["127.0.0.1", null, "177.0.0.1"])
    expect(answers("0x7f.1")).toEqual(["127.0.0.1", null])
    expect(answers("2130706433")).toEqual(["127.0.0.1", null])
    // 8 is not an octal digit, so a browser gives up
    expect(answers("08.8.8.8")).toEqual([null, null, "8.8.8.8"])
  })

  it("has nothing to add for a plain address or a name", () => {
    for (const text of ["127.0.0.1", "::1", "1.0.0.127.in-addr.arpa"])
      expect(howOthersRead(text), text).toEqual([])
  })

  it("asks the url parser, not a copy of it", () => {
    expect(browserReads("127.1")).toBe("127.0.0.1")
    expect(browserReads("example.com")).toBe("name")
    expect(browserReads("256.1.1.1")).toBe("rejected")
    expect(browserReads("a b")).toBe("rejected")
  })
})

describe("writing", () => {
  // signed 32-bit arithmetic corrupts everything above 2147483647, so walk the whole top half
  it.each(["0.0.0.0", "127.0.0.1", "128.0.0.0", "192.168.1.1", "240.0.0.0", "255.255.255.255"])(
    "%s survives a round trip through every form",
    (address) => {
      for (const item of [...ipv4Forms(ipv4ToInt(address)), ...ipv4Relatives(ipv4ToInt(address))]) {
        if (["swapped", "mapped", "mapped-hex", "nat64", "6to4"].includes(item.id)) continue
        for (const text of item.value.split(", ")) {
          expect(read(text), `${item.id}: ${text}`).toBe(address)
        }
      }
    }
  )

  it("never emits a negative number where an unsigned one belongs", () => {
    expect(form("255.255.255.255", "integer")).toBe(String(MAX_IPV4_INT))
    expect(form("255.255.255.255", "signed")).toBe("-1")
    expect(form("128.0.0.1", "hex")).toBe("0x80000001")
    expect(form("127.0.0.1", "signed")).toBeUndefined()
  })

  it("derives the ipv6 forms of an ipv4 address", () => {
    expect(form("192.0.2.33", "mapped")).toBe("::ffff:192.0.2.33")
    expect(form("192.0.2.33", "mapped-hex")).toBe("::ffff:c000:221")
    // rfc 6052 s2.4 and rfc 3056 s2
    expect(form("192.0.2.33", "nat64")).toBe("64:ff9b::c000:221")
    expect(form("192.0.2.4", "6to4")).toBe("2002:c000:204::/48")
    expect(form("8.8.4.4", "ptr")).toBe("4.4.8.8.in-addr.arpa")
  })

  it("survives a round trip through every ipv6 form", () => {
    for (const address of ["::", "::1", "2001:db8::1", "fe80::1", "64:ff9b::c000:221"]) {
      for (const item of formsOf(readAddress(address)!)) {
        // a long run of zeros in front makes a small number an ipv4 one
        if (item.id === "integer" && address.startsWith("::")) continue
        expect(read(item.value), `${item.id}: ${item.value}`).toBe(address)
      }
    }
  })
})

describe("old links", () => {
  it("puts the base from the format parameter into the text", () => {
    expect(read(withFormat("C0A80101", "hex"))).toBe("192.168.1.1")
    expect(read(withFormat("0xC0.A8.01.01", "hex"))).toBe("192.168.1.1")
    expect(read(withFormat("30052000401", "octal"))).toBe("192.168.1.1")
    expect(read(withFormat("1010", "binary"))).toBe("0.0.0.10")
    expect(read(withFormat("11000000.10101000.1.1", "binary"))).toBe("192.168.1.1")
    expect(read(withFormat("3232235777", "decimal"))).toBe("192.168.1.1")
    expect(read(withFormat("zz", "hex"))).toBeNull()
  })
})

describe("lists", () => {
  it("reads one entry a line and finds addresses inside a log line", () => {
    const rows = readList(
      "10.0.0.1\n0x7f.1, 2001:db8::1\nFailed login from 192.0.2.7 port 22\nnope"
    )
    expect(rows.map(({ reading }) => reading?.address ?? null)).toEqual([
      "10.0.0.1",
      "127.0.0.1",
      "2001:db8::1",
      "192.0.2.7",
      null,
    ])
  })
})

describe("special-use address scopes", () => {
  it.each([
    ["10.0.0.1", "Private"],
    ["172.16.0.1", "Private"],
    ["172.32.0.1", "Public"],
    ["192.168.0.1", "Private"],
    ["100.64.0.1", "Carrier-grade NAT"],
    ["100.128.0.1", "Public"],
    ["127.0.0.1", "Loopback"],
    ["169.254.1.1", "Link-local"],
    ["192.0.2.1", "Documentation (TEST-NET-1)"],
    ["192.0.0.9", "Port Control Protocol anycast"],
    ["192.0.0.1", "IETF protocol assignments"],
    // deprecated in 2015 by rfc 7526, so no longer ordinary public space
    ["192.88.99.1", "6to4 relay anycast (deprecated)"],
    ["198.51.100.1", "Documentation (TEST-NET-2)"],
    ["203.0.113.1", "Documentation (TEST-NET-3)"],
    ["198.18.0.1", "Benchmarking"],
    ["224.0.0.1", "Multicast"],
    ["240.0.0.1", "Reserved"],
    ["255.255.255.255", "Limited broadcast"],
    ["0.0.0.0", "This network"],
    ["8.8.8.8", "Public"],
  ])("%s is %s", (address, expected) => {
    expect(specialUseScope(ipv4ToInt(address)).name).toBe(expected)
  })
})
