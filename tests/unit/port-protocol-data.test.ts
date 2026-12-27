import { describe, expect, it } from "vitest"
import { ICMP_TYPES, ICMP_UNREACHABLE_CODES } from "@/lib/reference/icmp"
import { IP_PROTOCOL_NUMBERS } from "@/lib/reference/protocol-numbers"
import {
  CATEGORIZED_PORTS,
  isByConvention,
  listenerOn,
  isValidPort,
  loadRegistry,
  parsePortQuery,
  portEntry,
  PORT_CATEGORY_LABELS,
  PORT_RANGES,
  portsNamed,
  rangeOf,
  riskOf,
  searchPorts,
  searchRegistry,
  transportsOf,
} from "@/lib/reference/service-ports"
import { registeredEntry } from "@/lib/reference/tables/ports"

// internal consistency is what a test can prove offline; the iana citations are in the data modules

describe("service port table", () => {
  it("keeps every port inside the 16-bit port space", () => {
    for (const entry of CATEGORIZED_PORTS) {
      expect(isValidPort(entry.port), `${entry.service}`).toBe(true)
      expect(entry.port).toBeGreaterThanOrEqual(0)
      expect(entry.port).toBeLessThanOrEqual(65535)
    }
  })

  it("carries no duplicate port and transport pair", () => {
    const seen = new Map<string, string>()
    for (const entry of CATEGORIZED_PORTS) {
      for (const transport of transportsOf(entry.protocol)) {
        const key = `${entry.port}/${transport}`
        const previous = seen.get(key)
        expect(previous, `${key} claimed by both ${previous} and ${entry.service}`).toBeUndefined()
        seen.set(key, entry.service)
      }
    }
  })

  it("distinguishes TCP from UDP rather than lumping them together", () => {
    const protocols = new Set(CATEGORIZED_PORTS.map((entry) => entry.protocol))
    expect(protocols.has("TCP")).toBe(true)
    expect(protocols.has("UDP")).toBe(true)
    for (const entry of CATEGORIZED_PORTS) {
      expect(["TCP", "UDP", "TCP/UDP"], `${entry.port}`).toContain(entry.protocol)
    }
    // the ports that genuinely serve both, and only those, are marked TCP/UDP
    const both = CATEGORIZED_PORTS.filter((entry) => entry.protocol === "TCP/UDP").map(
      (entry) => entry.port
    )
    expect(both).toContain(53) // dns: udp queries, tcp for large answers and axfr
    expect(both).toContain(443) // http/3 runs over udp
    expect(both).not.toContain(514) // 514/tcp is shell (rsh), not syslog
    expect(both).not.toContain(123) // ntp is udp
    expect(both).not.toContain(49) // rfc 8907: udp was the older tacacs
    expect(both).not.toContain(8089)
  })

  it("marks the well known single-transport services correctly", () => {
    const find = (port: number) => CATEGORIZED_PORTS.find((entry) => entry.port === port)
    expect(find(514)?.protocol).toBe("UDP") // rfc 5426
    expect(find(69)?.protocol).toBe("UDP") // tftp
    expect(find(67)?.protocol).toBe("UDP") // bootps
    expect(find(68)?.protocol).toBe("UDP") // bootpc
    expect(find(22)?.protocol).toBe("TCP")
    expect(find(51820)?.protocol).toBe("UDP") // wireguard
  })

  it("names the registered IANA service for every row, including the awkward ones", () => {
    const ianaFor = (port: number) =>
      CATEGORIZED_PORTS.find((entry) => entry.port === port)?.ianaName

    for (const entry of CATEGORIZED_PORTS) {
      expect(entry.ianaName.length, `${entry.port} has no IANA name`).toBeGreaterThan(0)
    }

    // presenting the colloquial name as an IANA assignment is what "fabricated data" looks like
    expect(ianaFor(8443)).toBe("pcsync-https")
    expect(ianaFor(1521)).toBe("ncube-lm")
    expect(ianaFor(6443)).toBe("sun-sr-https")
    expect(ianaFor(9090)).toBe("websm")
    expect(ianaFor(3000)).toBe("hbci")
    expect(ianaFor(445)).toBe("microsoft-ds")
    expect(ianaFor(3389)).toBe("ms-wbt-server")
    expect(ianaFor(5900)).toBe("rfb")
    expect(ianaFor(500)).toBe("isakmp")
    expect(ianaFor(67)).toBe("bootps")
    expect(ianaFor(68)).toBe("bootpc")
    expect(ianaFor(465)).toBe("submissions")
  })

  it("does not claim an IANA assignment for 51820, which sits in the dynamic range", () => {
    const wireguard = CATEGORIZED_PORTS.find((entry) => entry.port === 51820)!
    expect(wireguard.ianaName).toBe("unassigned")
    expect(rangeOf(51820)?.name).toBe("Dynamic Ports")
    expect(wireguard.description).toMatch(/convention/i)
  })

  it("does not describe port 465 as deprecated, because RFC 8314 restored it", () => {
    const submissions = CATEGORIZED_PORTS.find((entry) => entry.port === 465)!
    expect(submissions.description).not.toMatch(/deprecated/i)
    expect(submissions.description).toMatch(/8314/)
  })

  it("gives every row a known category", () => {
    for (const entry of CATEGORIZED_PORTS) {
      expect(Object.keys(PORT_CATEGORY_LABELS), `${entry.port}`).toContain(entry.category)
    }
  })

  it("uses every category it advertises", () => {
    const used = new Set(CATEGORIZED_PORTS.map((entry) => entry.category))
    for (const category of Object.keys(PORT_CATEGORY_LABELS)) {
      expect(used.has(category as never), `${category} has no ports`).toBe(true)
    }
  })

  it("sorts ascending so the rendered table needs no sort of its own", () => {
    const ports = CATEGORIZED_PORTS.map((entry) => entry.port)
    expect(ports).toEqual([...ports].sort((a, b) => a - b))
  })
})

describe("port search", () => {
  const found = (text: string) => searchPorts(parsePortQuery(text)).map((entry) => entry.port)

  it.each([
    ["3389", [3389]],
    [":3389", [3389]],
    ["port 3389/tcp", [3389]],
    ["22, 443", [22, 443]],
    ["90-79", [80, 88]],
    ["80 to 90", [80, 88]],
    ["80:90", [80, 88]],
    // a docker mapping names two ports, not everything between them
    ["8080:80", [80, 8080]],
    ["10.0.0.5:3389", [3389]],
    ["https://nas.example.com:8443/login", [8443]],
  ])("reads %s as numbers", (text, ports) => {
    expect(found(text)).toEqual(ports)
  })

  it("puts the service someone named before the ones that only mention it", () => {
    expect(found("rdp")[0]).toBe(3389)
    expect(found("remote desktop")).toContain(3389)
    expect(found("postgres")).toContain(5432)
    expect(portsNamed("https")).toContain(443)
  })

  it("does not answer an iana name with a port that something else took over", () => {
    expect(portsNamed("ncube-lm")).toEqual([])
    expect(portsNamed("ms-wbt-server")).toEqual([3389])
  })

  it("sends upnp to its discovery port, and redfish to no port of its own", () => {
    expect(portsNamed("upnp")).toEqual([1900])
    expect(portsNamed("redfish")).toEqual([])
  })

  it("rejects a number no port can have", () => {
    expect(parsePortQuery("65536")).toEqual({
      kind: "invalid",
      error: "Port numbers run from 0 to 65535.",
    })
    expect(parsePortQuery("  ")).toEqual({ kind: "all" })
  })

  it("reads no port out of an ipv6 address or a prefix length", () => {
    for (const text of ["::/0", "/64", "::1", "fe80::1/64", "2001:db8:0:0:0:0:0:1", "fe80::1%eth0"])
      expect(parsePortQuery(text), text).toEqual({ kind: "text", words: [text] })
    expect(parsePortQuery("[::1]:443")).toEqual({ kind: "port", port: 443 })
    expect(parsePortQuery("38412/sctp")).toEqual({ kind: "port", port: 38412 })
  })
})

describe("services that count up from their first port", () => {
  it.each([
    [5901, "VNC display 1"],
    [5909, "VNC display 9"],
    [6063, "X11 display 63"],
    [6889, "BitTorrent"],
    [33523, "Traceroute"],
  ])("knows what runs on %i", (port, service) => {
    expect(portEntry(port)?.service).toBe(service)
    expect(searchPorts(parsePortQuery(String(port)))).toHaveLength(1)
  })

  it("stops where the service stops", () => {
    for (const port of [5899, 5910, 6064, 6880, 6890, 33433, 33524]) {
      expect(portEntry(port), `${port}`).toBeUndefined()
    }
  })

  it("counts a run once in a range, and keeps the number someone typed", () => {
    const found = (text: string) => searchPorts(parsePortQuery(text)).map((entry) => entry.port)
    expect(found("0-65535")).toHaveLength(CATEGORIZED_PORTS.length)
    expect(found("6881-6889")).toEqual([6881])
    expect(found("5900-5990")).toEqual([5900, 5938, 5984, 5985, 5986])
    // no row of its own in the range, so the first number in it answers
    expect(found("33500-33600")).toEqual([33500])
    expect(found("22,5901,6001")).toEqual([22, 5901, 6001])
    expect(found("6881-6889, 6885, 6885")).toEqual([6881, 6885])
  })

  it("expects a listener on every one but the traceroute numbers", () => {
    expect(listenerOn(5901)).toBe(portEntry(5901))
    expect(listenerOn(33434)).toBeUndefined()
    expect(listenerOn(33500)).toBeUndefined()
  })

  it("warns about every display, not only the first", () => {
    expect(riskOf(5903)).toBe(riskOf(5900))
    expect(riskOf(6001)).toBe(riskOf(6000))
  })

  it("names what iana gave each number to", async () => {
    const registry = await loadRegistry()
    for (let port = 0; port <= 65535; port++) {
      const entry = portEntry(port)
      if (!entry || CATEGORIZED_PORTS.includes(entry)) continue
      const names = searchRegistry(registry, { kind: "port", port }).map(({ name }) => name)
      expect(names.length > 0 ? names : ["unassigned"], `${port}`).toContain(entry.ianaName)
      expect(isByConvention(port), `${port}`).toBe(entry.ianaName !== "x11")
    }
  })
})

describe("what goes wrong when a port is exposed", () => {
  it("does not say echo sends more than it receives", () => {
    expect(portEntry(7)?.description).toBe("Sends back whatever it receives")
    expect(riskOf(7)).not.toMatch(/larger/)
    expect(riskOf(19)).toMatch(/larger/)
  })
})

describe("bundled IANA registry", () => {
  it("holds the rows that are not tcp or udp, and those that name no transport", async () => {
    const registry = await loadRegistry()
    const at = (port: number) => searchRegistry(registry, { kind: "port", port })
    expect(at(38412)).toMatchObject([{ name: "ng-control", transports: ["SCTP"] }])
    expect(at(3868)).toMatchObject([{ name: "diameter", transports: ["TCP", "SCTP"] }])
    expect(at(27005)).toMatchObject([{ name: "flex-lm", start: 27000, transports: [] }])
    expect(at(6514)[0].transports).toEqual(["TCP", "UDP", "DCCP"])
  })

  it("holds the ports set aside for a private service, which have no name", async () => {
    const registry = await loadRegistry()
    const nameless = registry.filter(({ name }) => !name)
    expect(nameless.map(({ start }) => start)).toEqual([24, 35, 57, 59, 75, 77, 87])
    expect(nameless[0]).toMatchObject({
      transports: ["TCP", "UDP"],
      description: "any private mail system",
    })
    expect(registeredEntry(nameless[0])).toMatchObject({
      name: "any private mail system",
      text: "Set aside by IANA for any private mail system, with no named service. No common use is known here.",
    })
  })

  it("holds no name for a port the short table calls unassigned", async () => {
    const registry = await loadRegistry()
    for (const { port, ianaName } of CATEGORIZED_PORTS) {
      if (ianaName !== "unassigned") continue
      expect(searchRegistry(registry, { kind: "port", port }), `${port}`).toEqual([])
    }
  })

  it("agrees with the short table on every name it calls official", async () => {
    const registry = await loadRegistry()
    expect(registry.length).toBeGreaterThan(6000)
    for (const entry of CATEGORIZED_PORTS.filter(({ port }) => !isByConvention(port))) {
      const names = registry
        .filter(({ start, end }) => entry.port >= start && entry.port <= end)
        .map(({ name }) => name)
      expect(names, `${entry.port}`).toContain(entry.ianaName)
    }
  })

  it("finds a port inside an assigned range, and a service by name", async () => {
    const registry = await loadRegistry()
    const at = (text: string) => searchRegistry(registry, parsePortQuery(text))
    expect(at("6050")[0]).toMatchObject({ start: 6000, end: 6063, name: "x11" })
    expect(at("49999")).toEqual([])
    expect(at("doom").map(({ start }) => start)).toContain(666)
  })
})

describe("port ranges (RFC 6335 section 6)", () => {
  it("partitions the whole port space with no gap or overlap", () => {
    expect(PORT_RANGES[0].start).toBe(0)
    expect(PORT_RANGES.at(-1)!.end).toBe(65535)
    for (let index = 1; index < PORT_RANGES.length; index++) {
      expect(PORT_RANGES[index].start).toBe(PORT_RANGES[index - 1].end + 1)
    }
  })

  it("uses the RFC 6335 boundaries", () => {
    expect(rangeOf(0)?.name).toBe("System Ports")
    expect(rangeOf(1023)?.name).toBe("System Ports")
    expect(rangeOf(1024)?.name).toBe("User Ports")
    expect(rangeOf(49151)?.name).toBe("User Ports")
    expect(rangeOf(49152)?.name).toBe("Dynamic Ports")
    expect(rangeOf(65535)?.name).toBe("Dynamic Ports")
  })
})

describe("IP protocol numbers", () => {
  it("keeps numbers unique and inside the 8-bit field", () => {
    const numbers = IP_PROTOCOL_NUMBERS.map((entry) => entry.number)
    expect(new Set(numbers).size).toBe(numbers.length)
    for (const number of numbers) {
      expect(number).toBeGreaterThanOrEqual(0)
      expect(number).toBeLessThanOrEqual(255)
    }
  })

  it("cites the current defining RFC, not an obsoleted one", () => {
    const rfcFor = (number: number) =>
      IP_PROTOCOL_NUMBERS.find((entry) => entry.number === number)?.rfc
    expect(rfcFor(6)).toBe("RFC 9293") // obsoletes rfc 793
    expect(rfcFor(112)).toBe("RFC 9568") // obsoletes rfc 5798
    expect(rfcFor(132)).toBe("RFC 9260") // obsoletes rfc 4960
    expect(rfcFor(88)).toBe("RFC 7868") // eigrp, informational
  })

  it("uses the IANA keyword rather than the colloquial name", () => {
    const nameFor = (number: number) =>
      IP_PROTOCOL_NUMBERS.find((entry) => entry.number === number)?.name
    expect(nameFor(4)).toBe("IPv4") // not "IP-in-IP"
    expect(nameFor(58)).toBe("IPv6-ICMP") // not "ICMPv6"
    expect(nameFor(89)).toBe("OSPFIGP") // not "OSPF"
    expect(nameFor(88)).toBe("EIGRP")
  })

  it("marks the IPv6 extension headers", () => {
    const extensions = IP_PROTOCOL_NUMBERS.filter((entry) => entry.ipv6ExtensionHeader).map(
      (entry) => entry.number
    )
    for (const number of [43, 44, 60]) {
      expect(extensions, `${number} should be an extension header`).toContain(number)
    }
    expect(extensions).not.toContain(6)
    expect(extensions).not.toContain(17)
  })
})

describe("ICMP types", () => {
  it("keeps types unique and inside the 8-bit field", () => {
    const types = ICMP_TYPES.map((entry) => entry.type)
    expect(new Set(types).size).toBe(types.length)
    for (const type of types) {
      expect(type).toBeGreaterThanOrEqual(0)
      expect(type).toBeLessThanOrEqual(255)
    }
  })

  it("uses the registry's own wording where it differs from common usage", () => {
    const entry = (type: number) => ICMP_TYPES.find((row) => row.type === type)!
    expect(entry(8).name).toBe("Echo")
    expect(entry(8).commonName).toBe("Echo Request")
    expect(entry(13).name).toBe("Timestamp")
    expect(entry(13).commonName).toBe("Timestamp Request")
  })

  it("marks the deprecated types and cites the RFC that deprecated them", () => {
    const deprecated = ICMP_TYPES.filter((entry) => entry.deprecated)
    expect(deprecated.map((entry) => entry.type)).toEqual([
      4, 6, 15, 16, 17, 18, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39,
    ])
    expect(ICMP_TYPES.find((entry) => entry.type === 4)!.rfc).toBe("RFC 6633")
    expect(ICMP_TYPES.find((entry) => entry.type === 30)!.rfc).toBe("RFC 6918")
    for (const entry of deprecated) {
      expect(entry.name, `${entry.type}`).toMatch(/\(Deprecated\)/)
    }
  })

  it("cites RFC 1256 for router discovery rather than RFC 792", () => {
    expect(ICMP_TYPES.find((entry) => entry.type === 9)!.rfc).toBe("RFC 1256")
    expect(ICMP_TYPES.find((entry) => entry.type === 10)!.rfc).toBe("RFC 1256")
  })

  it("includes the extended echo pair added by RFC 8335", () => {
    for (const type of [42, 43]) {
      expect(ICMP_TYPES.find((entry) => entry.type === type)?.rfc, `${type}`).toBe("RFC 8335")
    }
  })
})

describe("ICMP destination unreachable codes", () => {
  it("covers 0 to 15 with no gap", () => {
    const codes = ICMP_UNREACHABLE_CODES.map((entry) => entry.code)
    expect(codes).toEqual(Array.from({ length: 16 }, (_, index) => index))
  })

  it("uses the registry wording for the codes that are easy to paraphrase wrong", () => {
    const nameFor = (code: number) =>
      ICMP_UNREACHABLE_CODES.find((entry) => entry.code === code)!.name
    expect(nameFor(0)).toBe("Net Unreachable")
    expect(nameFor(4)).toBe("Fragmentation Needed and Don't Fragment was Set")
    expect(nameFor(9)).toBe("Communication with Destination Network is Administratively Prohibited")
    expect(nameFor(13)).toBe("Communication Administratively Prohibited")
  })

  it("cites RFC 1191 on code 4, the code that carries the next-hop MTU", () => {
    expect(ICMP_UNREACHABLE_CODES.find((entry) => entry.code === 4)!.rfc).toMatch(/1191/)
  })

  it("attributes the RFC 1812 codes to RFC 1812", () => {
    for (const code of [13, 14, 15]) {
      expect(ICMP_UNREACHABLE_CODES.find((entry) => entry.code === code)!.rfc, `${code}`).toBe(
        "RFC 1812"
      )
    }
  })
})
