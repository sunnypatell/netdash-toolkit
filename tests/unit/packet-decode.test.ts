import { describe, expect, it } from "vitest"
import { bitPicture, decodePacket, fieldsAt, findField } from "@/lib/packet/decode"
import { EXAMPLE_IDS, exampleFrame } from "@/lib/packet/examples"
import { ja4 } from "@/lib/packet/tls"
import type { DecodedPacket, Field, FirstLayer } from "@/lib/packet/types"
import { PACKETS } from "../fixtures/packets"

const hex = (text: string) => Uint8Array.from(Buffer.from(text.replace(/\s/g, ""), "hex"))

const every = (fields: readonly Field[]): Field[] =>
  fields.flatMap((field) => [field, ...every(field.children ?? [])])

function valueOf(packet: DecodedPacket, ...path: string[]): string | undefined {
  let list: readonly Field[] = packet.layers
  let found: Field | undefined
  for (const label of path) {
    found = list.find((field) => field.label === label)
    list = found?.children ?? []
  }
  return found?.value
}

const titles = (packet: DecodedPacket, severity: string) =>
  packet.findings.filter((finding) => finding.severity === severity).map((f) => f.title)

// a second implementation, so the decoder is not checked against itself
function checksum(...parts: Uint8Array[]): number {
  let sum = 0
  for (const part of parts) {
    for (let i = 0; i < part.length; i += 2) sum += part[i] * 256 + (part[i + 1] ?? 0)
  }
  while (sum > 0xffff) sum = (sum % 65536) + Math.floor(sum / 65536)
  return 0xffff - sum
}

const SOURCE = [10, 0, 0, 5]
const DESTINATION = [93, 184, 216, 34]

function ipv4(protocol: number, body: Uint8Array, options: number[] = []): Uint8Array {
  const packet = new Uint8Array(20 + options.length + body.length)
  const view = new DataView(packet.buffer)
  packet.set([0x45 + options.length / 4, 0])
  view.setUint16(2, packet.length)
  packet.set([64, protocol], 8)
  packet.set(SOURCE, 12)
  packet.set(DESTINATION, 16)
  packet.set(options, 20)
  view.setUint16(10, checksum(packet.subarray(0, 20 + options.length)))
  packet.set(body, 20 + options.length)
  return packet
}

const pseudo = (protocol: number, size: number) =>
  Uint8Array.from([...SOURCE, ...DESTINATION, 0, protocol, size >> 8, size & 255])

function udp(source: number, destination: number, data: Uint8Array): Uint8Array {
  const body = new Uint8Array(8 + data.length)
  const view = new DataView(body.buffer)
  view.setUint16(0, source)
  view.setUint16(2, destination)
  view.setUint16(4, body.length)
  body.set(data, 8)
  view.setUint16(6, checksum(pseudo(17, body.length), body))
  return ipv4(17, body)
}

function tcp(source: number, destination: number, data: Uint8Array, flags = 0x18): Uint8Array {
  const body = new Uint8Array(20 + data.length)
  const view = new DataView(body.buffer)
  view.setUint16(0, source)
  view.setUint16(2, destination)
  view.setUint32(4, 1000)
  view.setUint32(8, 2000)
  body.set([0x50, flags, 0x01, 0xf6], 12)
  body.set(data, 20)
  view.setUint16(16, checksum(pseudo(6, body.length), body))
  return ipv4(6, body)
}

const text = (value: string) => new TextEncoder().encode(value)

describe("real packets", () => {
  it.each(PACKETS.map((sample) => [sample.layers, sample] as const))("%s", (_, sample) => {
    const packet = decodePacket(hex(sample.hex), sample.first)
    expect(packet.layers.map((layer) => layer.label).join(" > ")).toBe(sample.layers)
    expect(packet.verdict).toBe(sample.verdict)
    expect(titles(packet, "broken")).toEqual([])
  })

  it.each(PACKETS.map((sample) => [sample.layers, sample] as const))(
    "%s needs no hint about its first layer",
    (_, sample) => {
      expect(decodePacket(hex(sample.hex)).firstLayer).toBe(sample.first)
    }
  )
})

describe("the built-in examples", () => {
  const verdicts = {
    syn: "TCP SYN from 10.0.0.5:51000 to 93.184.216.34:443, opening an HTTPS connection (MSS 1460).",
    dns: "DNS answer from 1.1.1.1:53 to 10.0.0.5:40212, www.iana.org A is 104.18.25.232 by way of www.iana.org.cdn.cloudflare.net (3 records).",
    arp: "ARP request: 10.0.0.5 asks who has 10.0.0.1.",
    dhcp: "DHCP discover: 02:00:5e:10:00:05 (laptop-7) is looking for a DHCP server, asking for 10.0.0.5.",
    tls: "TLS client hello from 10.0.0.5:51000 to 93.184.216.34:443, offering TLS 1.3 to example.com (h2, http/1.1).",
  }

  it.each(Object.entries(verdicts))("%s", (id, verdict) => {
    const packet = decodePacket(exampleFrame(id as keyof typeof verdicts))
    expect(packet.verdict).toBe(verdict)
    expect(titles(packet, "broken")).toEqual([])
  })

  it("has a frame behind every id", () => {
    expect([...Object.keys(verdicts), "several"]).toEqual([...EXAMPLE_IDS])
  })

  it("reads the options of a syn", () => {
    const packet = decodePacket(exampleFrame("syn"))
    expect(valueOf(packet, "TCP", "Options")).toBe(
      "maximum segment size, sack permitted, timestamps, window scale"
    )
    expect(valueOf(packet, "TCP", "Flags")).toBe("SYN")
    expect(valueOf(packet, "Ethernet", "Type")).toBe("0x0800 (IPv4)")
  })

  it("names the server and both fingerprints of a client hello", () => {
    const packet = decodePacket(exampleFrame("tls"))
    expect(packet.entities).toEqual(["93.184.216.34", "example.com"])
    expect(valueOf(packet, "TLS", "Record", "Client hello", "JA4")).toBe(
      "t13d0512h2_e133e205ac38_8e6e362c5eac"
    )
    expect(valueOf(packet, "TLS", "Record", "Client hello", "JA3")).toBe(
      "828604367ef63daa7f97b8d02c96cac5"
    )
  })
})

describe("protocols without a capture", () => {
  // rfc 5769 test vectors, fingerprint included
  it("stun request and answer", () => {
    const ask = decodePacket(
      udp(
        50000,
        3478,
        hex(
          `000100582112a442b7e7a701bc34d686fa87dfae802200105354554e207465737420636c69656e74
           002400046e0001ff80290008932ff9b151263b36000600096576746a3a68367659202020
           000800149aeaa70cbfd8cb56781ef2b5b2d3f249c1b571a280280004e57a3bcf`
        )
      )
    )
    expect(ask.info).toBe("STUN binding request")
    expect(valueOf(ask, "STUN", "Fingerprint")).toBe("correct")
    const answer = decodePacket(
      udp(
        3478,
        50000,
        hex(
          `0101003c2112a442b7e7a701bc34d686fa87dfae8022000b7465737420766563746f7220
           002000080001a147e112a643000800142b91f599fd9e90c38c7489f92af9ba53f06be7d7
           80280004c07d4c96`
        )
      )
    )
    expect(answer.info).toBe("STUN binding success, the client appears as 192.0.2.1:32853")
  })

  // rfc 9001 a.2
  it("quic long header", () => {
    const packet = decodePacket(
      udp(50000, 443, hex(`c000000001088394c8f03e5157080000449e${"ab".repeat(1182)}`))
    )
    expect(packet.info).toBe("QUIC initial packet, QUIC v1, connection 8394c8f03e515708")
  })

  it("quic version negotiation", () => {
    const packet = decodePacket(
      udp(443, 50000, hex("80000000000008f067a5502a4262b5000000016b3343cf"))
    )
    expect(packet.info).toBe("QUIC version negotiation packet")
  })

  it("wireguard handshake", () => {
    const packet = decodePacket(udp(51820, 51820, hex(`0100000028a5f1c3${"07".repeat(140)}`)))
    expect(packet.info).toBe("WireGuard handshake initiation")
  })

  it("snmp, with its readable community string", () => {
    const packet = decodePacket(
      udp(
        40000,
        161,
        hex(
          "302902010104067075626c6963a01c02041a2b3c4d020100020100300e300c06082b060102010101000500"
        )
      )
    )
    expect(packet.info).toBe("SNMPv2c get request, 1.3.6.1.2.1.1.1.0 (sysDescr)")
    expect(titles(packet, "risk")).toHaveLength(1)
  })

  it("http, with credentials in clear text", () => {
    const packet = decodePacket(
      tcp(
        50000,
        80,
        text(
          "GET /admin HTTP/1.1\r\nHost: example.com\r\nAuthorization: Basic dXNlcjpwYXNz\r\n\r\n"
        )
      )
    )
    expect(packet.info).toBe("HTTP GET request for example.com/admin")
    expect(titles(packet, "risk")).toEqual([
      "This request carries a user name and password in clear text.",
    ])
  })

  it("http, with a token in clear text", () => {
    const request = "GET / HTTP/1.1\r\nHost: example.com\r\nAuthorization: Bearer abc\r\n\r\n"
    const [finding] = decodePacket(tcp(50000, 80, text(request))).findings
    expect(finding).toMatchObject({ severity: "risk", evidence: "Authorization: Bearer" })
  })

  it("names the service a connection is for", () => {
    const syn = (port: number) => decodePacket(tcp(50000, port, new Uint8Array(), 0x02)).info
    expect(syn(443)).toBe("TCP SYN, opening an HTTPS connection")
    expect(syn(8080)).toBe("TCP SYN, opening an HTTP connection")
    expect(syn(6379)).toBe("TCP SYN, opening a Redis connection")
    expect(syn(5060)).toBe("TCP SYN, opening a SIP connection")
    expect(syn(5672)).toBe("TCP SYN, opening an AMQP connection")
  })

  it("tls server hello and alert", () => {
    const hello = hex(
      `160303003a020000360303${"5a".repeat(32)}00130100000e
       002b00020304003300040017aaaa`
    )
    expect(decodePacket(tcp(443, 50000, hello)).info).toContain("TLS server hello")
    expect(decodePacket(tcp(443, 50000, hex("15030300020228"))).info).toContain("alert")
  })

  it("tls, the second client hello after a retry", () => {
    const record = exampleFrame("tls").subarray(66)
    const both = Uint8Array.from([0x14, 3, 3, 0, 1, 1, ...record])
    expect(decodePacket(tcp(50000, 443, both)).info).toBe(
      "TLS change cipher spec and client hello, offering TLS 1.3 to example.com (h2, http/1.1)"
    )
  })

  it("tells a hello split over segments from one the capture cut", () => {
    const frame = exampleFrame("tls")
    const split = decodePacket(tcp(50000, 443, frame.subarray(66, 200)))
    expect(split.verdict).toMatch(/, for example\.com\. The rest is in the next segment\.$/)
    const cut = decodePacket(frame.subarray(0, 200))
    expect(cut.verdict).toMatch(/, for example\.com\. The bytes stop inside the TLS header\.$/)
    expect(titles(cut, "info").join()).not.toContain("next TCP segment")
  })

  it("ipv4 options", () => {
    const packet = decodePacket(ipv4(1, hex("0800f7ff00000000"), [0x94, 4, 0, 0]))
    expect(valueOf(packet, "IPv4", "Options")).toBe("router alert")
    expect(titles(packet, "broken")).toEqual([])
  })
})

describe("checksums and lengths", () => {
  const good = tcp(50000, 80, text("hello"))
  const change = (packet: Uint8Array, at: number, value: number) => {
    const copy = packet.slice()
    copy[at] = value
    return copy
  }

  it("says when they are right", () => {
    expect(titles(decodePacket(good), "ok")).toEqual([
      "Checksums are correct: IPv4 header and TCP.",
    ])
  })

  it("says when one is wrong, what it should be, and that offload is the usual reason", () => {
    const [finding] = decodePacket(change(good, 41, 0x58)).findings
    expect(finding).toMatchObject({ severity: "broken", title: "The TCP checksum is wrong." })
    expect(finding.evidence).toMatch(/0x[0-9a-f]{4}.*0x[0-9a-f]{4}/)
    expect(finding.why).toMatch(/checksum offload/)
  })

  it("recognises a checksum left for the network card", () => {
    // the card is handed the sum of the pseudo header alone
    const partial = 0xffff - checksum(pseudo(6, good.length - 20))
    const packet = change(change(good, 36, partial >> 8), 37, partial & 255)
    expect(titles(decodePacket(packet), "broken")).toEqual([])
    expect(titles(decodePacket(packet), "info")).toEqual([
      "The TCP checksum was left for the network card to fill in.",
    ])
  })

  it("does not judge a checksum over bytes that are missing", () => {
    const packet = decodePacket(good.subarray(0, 43))
    expect(titles(packet, "broken")).toEqual([])
    expect(valueOf(packet, "TCP", "Checksum")).toContain("not checked")
  })

  it("flags a header length shorter than a header", () => {
    expect(titles(decodePacket(change(good, 0, 0x43), "ip"), "broken").length).toBeGreaterThan(0)
  })

  it("flags an ip version that contradicts the frame", () => {
    const packet = decodePacket(change(exampleFrame("syn"), 14, 0x65))
    expect(packet.firstLayer).toBe("ethernet")
    expect(titles(packet, "broken")).toContain(
      "The version field is 6, but an IPv4 header has 4 there."
    )
  })

  it("flags a udp length that does not match", () => {
    const packet = decodePacket(change(udp(1000, 2000, text("abcd")), 25, 200))
    expect(titles(packet, "broken").length).toBeGreaterThan(0)
  })
})

// built with scapy, which works out its own checksums and fragments
describe("packets that are fine must not be called broken", () => {
  it.each([
    [
      "ipv4",
      `45000064424220004011fe32080808080a000005003580e800793d5f00078180000100010000000007657861
       6d706c6503636f6d0000100001076578616d706c6503636f6d00001000010000003c003d3c78787878787878
       787878787878787878787878`,
    ],
    [
      "ipv6",
      `6000000000602c402001486048600000000000000000888820010db800000000000000000000000111000001
       00000009003580e8010571da000781800001000100000000076578616d706c6503636f6d0000100001076578
       616d706c6503636f6d00001000010000003c00c9c8787878787878787878787878787878787878787878787878
       787878`,
    ],
  ])("a dns answer cut by %s fragmentation", (_, bytes) => {
    const packet = decodePacket(hex(bytes), "ip")
    expect(titles(packet, "broken")).toEqual([])
    expect(packet.verdict).toContain("for example.com TXT. The rest is in later fragments.")
  })

  it.each([
    ["with a pseudo header (rfc 5798)", "7607"],
    ["without one (rfc 9568)", "6098"],
  ])("a vrrpv3 checksum %s", (_, sum) => {
    const packet = decodePacket(
      hex(`4500002000010000ff70d1580a000002e0000012310164010064${sum}0a000001`)
    )
    expect(titles(packet, "ok")).toEqual(["Checksums are correct: IPv4 header and VRRP."])
  })

  it("a udp checksum left out over ipv6", () => {
    const packet = decodePacket(
      hex(`60000000000a114020010db8000000000000000000000001260628000220000100000000000000010fa0270f
           000a00006869`)
    )
    expect(packet.findings).toEqual([])
    expect(valueOf(packet, "UDP", "Checksum")).toBe("0x0000, not used")
  })

  it("an ipv6 packet with nothing in it, padded by ethernet", () => {
    const packet = decodePacket(
      hex(`001b213c9df802005e10000586dd6000000000003b4020010db800000000000000000000000120010db80000
           00000000000000000002000000000000`)
    )
    expect(packet.verdict).toBe("IPv6 packet with no payload from 2001:db8::1 to 2001:db8::2.")
    expect(packet.findings).toEqual([])
  })

  it("an hsrp advertisement, which is no hello", () => {
    const packet = decodePacket(udp(1985, 1985, hex("00030001000e020000000001 6f000000")))
    expect(titles(packet, "broken")).toEqual([])
    expect(packet.verdict).toContain("HSRP advertisement")
    expect(packet.verdict).toContain("interface passive")
  })

  it("bgp prefixes that each carry a path number", () => {
    const body = "0010 00000014 18080200 00000015 18080201 0000 0000000a 18060200"
    const message = hex(body)
    const head = hex(`${"ff".repeat(16)} 00${(19 + message.length).toString(16)} 02`)
    const keepalive = hex(`${"ff".repeat(16)} 0013 04`)
    const packet = decodePacket(
      tcp(179, 40000, Uint8Array.from([...keepalive, ...head, ...message]))
    )
    expect(titles(packet, "broken")).toEqual([])
    expect(packet.verdict).toMatch(/^BGP update from /)
    expect(packet.verdict).toContain(
      "announcing 6.2.0.0/24 (path 10), withdrawing 8.2.0.0/24 (path 20), 8.2.1.0/24 (path 21)"
    )
  })

  it("bootp whose vendor area is not dhcp options", () => {
    const body = new Uint8Array(300)
    body.set([1, 1, 6])
    body.set(hex("53633501 0a363304"), 236)
    const packet = decodePacket(udp(68, 67, body))
    expect(titles(packet, "broken")).toEqual([])
    expect(packet.verdict).toContain("BOOTP request")
  })

  it("an ethernet frame captured with its frame check", () => {
    const packet = decodePacket(
      hex(
        `001b213c9df802005e10000508004500001c00010000400166d60a0000050a0000060800f7ff00000000${"00".repeat(18)}0230265b`
      )
    )
    expect(titles(packet, "ok")[0]).toContain("Ethernet frame check")
  })
})

describe("what wraps what", () => {
  it("names the inner vlan first", () => {
    const packet = decodePacket(
      hex(`001b213c9df802005e10000588a80064810000c808004500001c00010000400166d60a0000050a0000060800
           f7ff00000000`)
    )
    expect(packet.verdict).toMatch(/, on VLAN 200 inside VLAN 100\.$/)
  })

  it("names the inner tunnel first", () => {
    const packet = decodePacket(
      hex(`4500004c00010000400476a901010101010101024500003800010000402f7290020202010202020220000800
           000000074500001c00010000400166d60a0000050a0000060800f7ff00000000`)
    )
    expect(packet.verdict).toMatch(
      /inside GRE \(key 7\) from 2\.2\.2\.1 to 2\.2\.2\.2, inside IP in IP from 1\.1\.1\.1 to 1\.1\.1\.2\.$/
    )
  })
})

describe("dns answers with no answer in them", () => {
  const question = "076578616d706c6503636f6d0000010001"
  const ns = "c00c000200010000003c0005026e73c00c"
  const message = (flags: string, counts: string, records = "") =>
    decodePacket(udp(53, 50000, hex(`0001${flags}0001${counts}${question}${records}`))).info

  it("tells no record, a referral, a truncated answer and a reason apart", () => {
    expect(message("8180", "000000000000")).toBe(
      "DNS answer for example.com A, with no records of that type"
    )
    expect(message("8100", "000000010000", ns)).toBe(
      "DNS answer for example.com A, referring to ns.example.com"
    )
    expect(message("8380", "000000000000")).toBe(
      "DNS answer for example.com A, cut off before any record"
    )
    expect(message("8182", "000000000001", "00002904d0000000000006000f00020007")).toBe(
      "DNS answer for example.com A: SERVFAIL, the server could not answer (signature expired)"
    )
  })
})

describe("bytes that stop early", () => {
  const frames = [
    ...EXAMPLE_IDS.filter((id) => id !== "several").map((id) => exampleFrame(id)),
    ...PACKETS.map((sample) => hex(sample.hex)),
  ]

  it("decodes up to the cut, wherever it falls", () => {
    for (const frame of frames) {
      for (let size = 0; size <= frame.length; size++) {
        const packet = decodePacket(frame.subarray(0, size))
        expect(packet.verdict).not.toBe("")
        for (const field of every(packet.layers)) expect(field.end).toBeLessThanOrEqual(size)
      }
    }
  })

  it("names the header they stop in", () => {
    const packet = decodePacket(exampleFrame("syn").subarray(0, 40), "ethernet")
    expect(packet.verdict).toContain("The bytes stop inside the TCP header.")
    expect(titles(packet, "info")).toContain(
      "The bytes stop inside the TCP header: Sequence number needs 2 more bytes."
    )
    expect(packet.layers.map((layer) => layer.label)).toEqual(["Ethernet", "IPv4", "TCP"])
  })

  it("has a sentence for nothing at all", () => {
    expect(decodePacket(new Uint8Array()).verdict).toBe("There are no bytes to decode.")
    expect(decodePacket(hex("ff")).verdict).toContain("1 byte that does not start like")
  })
})

describe("hostile bytes", () => {
  const LAYERS: Array<FirstLayer | "auto"> = [
    "auto",
    "ethernet",
    "sll",
    "sll2",
    "ip",
    "ppp",
    "loopback",
    "tcp",
    "udp",
    "dns",
    "tls",
  ]
  // the same bytes on every run, so a failure can be repeated
  let seed = 0x2f6e2b1
  const random = (below: number) => {
    seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9
    seed ^= seed >>> 13
    return (seed >>> 0) % below
  }

  const check = (bytes: Uint8Array, first: FirstLayer | "auto") => {
    const packet = decodePacket(bytes, first)
    for (const field of every(packet.layers)) {
      if (field.start < 0 || field.end > bytes.length || field.start > field.end) {
        throw new Error(`${field.label} covers ${field.start} to ${field.end} of ${bytes.length}`)
      }
    }
  }

  it("never throws on random bytes, from any first layer", () => {
    for (let round = 0; round < 6000; round++) {
      const bytes = Uint8Array.from({ length: random(200) }, () => random(256))
      check(bytes, LAYERS[round % LAYERS.length])
    }
  })

  it("never throws on real packets with bytes flipped", () => {
    for (let round = 0; round < 12000; round++) {
      const { hex: source, first } = PACKETS[random(PACKETS.length)]
      const bytes = hex(source)
      for (let flips = 1 + random(4); flips > 0; flips--) bytes[random(bytes.length)] = random(256)
      check(bytes.subarray(0, random(4) ? bytes.length : random(bytes.length)), first)
    }
  })

  it("gives up on headers nested without end", () => {
    const depth = 60
    const packet = hex(
      Array.from({ length: depth }, (_, i) => {
        const size = ((depth - i) * 20).toString(16).padStart(4, "0")
        return `4500${size}00000000400400000a0000050a000006`
      }).join("")
    )
    expect(titles(decodePacket(packet, "ip"), "broken")).toContain(
      "Stopped after 40 headers inside each other."
    )
  })

  it("does not follow a dns name around in circles", () => {
    const packet = decodePacket(udp(53, 50000, hex("123481800001000000000000c00c00010001")))
    expect(packet.layers.map((layer) => layer.label)).toContain("DNS")
  })
})

describe("the tree and the bytes", () => {
  const packet = decodePacket(exampleFrame("syn"))

  it("finds a field by its id", () => {
    for (const field of every(packet.layers)) expect(findField(packet.layers, field.id)).toBe(field)
    expect(findField(packet.layers, "9.9")).toBeNull()
  })

  it("covers every byte", () => {
    for (let at = 0; at < packet.bytes.length; at++) {
      expect(fieldsAt(packet.layers, at).length).toBeGreaterThan(0)
    }
  })

  it("offers each half of a shared byte", () => {
    const fields = fieldsAt(packet.layers, 14)
    expect(fields.map((field) => field.label)).toEqual(["Version", "Header length"])
    expect(fields.map((field) => bitPicture(packet.bytes, field))).toEqual([
      "0100 ....",
      ".... 0101",
    ])
  })

  it("offers flags as a whole before each one", () => {
    const labels = fieldsAt(packet.layers, 47).map((field) => field.label)
    expect(labels.slice(0, 2)).toEqual(["Flags", "CWR"])
    expect(labels).toContain("SYN")
  })
})

describe("fingerprints", () => {
  // the worked example in the ja4 specification
  it("ja4", () => {
    const hello = {
      version: 0x0303,
      name: "example.com",
      protocols: ["h2", "http/1.1"],
      versions: [0x0304, 0x0303],
      suites: [
        0x1301, 0x1302, 0x1303, 0xc02b, 0xc02f, 0xc02c, 0xc030, 0xcca9, 0xcca8, 0xc013, 0xc014,
        0x009c, 0x009d, 0x002f, 0x0035,
      ],
      extensions: [
        0x001b, 0x0000, 0x0033, 0x0010, 0x4469, 0x0017, 0x002d, 0x000d, 0x0005, 0x0023, 0x0012,
        0x002b, 0xff01, 0x000b, 0x000a, 0x0015,
      ],
      groups: [],
      formats: [],
      signatures: [0x0403, 0x0804, 0x0401, 0x0503, 0x0805, 0x0501, 0x0806, 0x0601],
    }
    expect(ja4(hello)).toBe("t13d1516h2_8daaf6152771_e5627efa2ab1")
  })
})
