import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { additionalOf, quoteTxt } from "@/electron/network/dns"
import { Failure, errnosOf, toFailure } from "@/electron/network/failure"
import { originQuery, pathLength, readOrigin } from "@/electron/network/icmp"
import { echoCommand, readEcho, type EchoSpec } from "@/electron/network/icmp-output"
import {
  neighbourKind,
  normalizeMac,
  readBsdArp,
  readBsdNdp,
  readBsdRouters,
  readIpNeighbours,
  readIpRouters,
  readLsof,
  readNetstat,
  readProcArp,
  readProcRouters,
  readProcSockets,
  readTasklist,
  readWindowsArp,
  readWindowsNdp,
  readWindowsRouters,
  tidyPorts,
} from "@/electron/network/local-output"
import { wayOut } from "@/electron/network/local"
import { bannerText, connectTimeout, stateOf } from "@/electron/network/scan"
import { STARTTLS_STEPS } from "@/electron/network/tls"
import { phrase, referralIn } from "@/electron/network/whois"

vi.mock("electron", () => ({}))

const fixture = (name: string) => readFileSync(join(__dirname, "../fixtures", name), "utf8")
const spec: EchoSpec = { ip: "192.0.2.1", family: 4, timeoutMs: 1000 }

describe("echoCommand", () => {
  it("asks for one probe with this system's own flags", () => {
    const line = (platform: string, extra = {}) => {
      const { tool, args } = echoCommand(platform, { ...spec, ...extra })
      return [tool, ...args].join(" ")
    }
    expect(line("win32", { ttl: 5 })).toBe("ping -n 1 -w 1500 -i 5 192.0.2.1")
    expect(line("win32", { size: 1472 })).toBe("ping -n 1 -w 1500 -f -l 1472 192.0.2.1")
    expect(line("linux", { ttl: 5 })).toBe("ping -n -c 1 -W 1 -t 5 192.0.2.1")
    expect(line("linux", { size: 1472 })).toBe("ping -n -c 1 -W 1 -M do -s 1472 192.0.2.1")
    // -t is a timeout there, and -m is the hop limit
    expect(line("darwin", { ttl: 5 })).toBe("ping -n -c 1 -W 1000 -m 5 192.0.2.1")
    expect(line("darwin", { ip: "2001:db8::1", family: 6, ttl: 5 })).toBe(
      "ping6 -n -v -c 1 -h 5 2001:db8::1"
    )
  })

  it.each(["win32", "linux", "darwin"])("ends with the address on %s", (platform) => {
    expect(echoCommand(platform, { ...spec, ttl: 1, size: 1 }).args.at(-1)).toBe(spec.ip)
  })
})

describe("readEcho on windows", () => {
  // the console codepage is read one character per byte, so every word arrives mangled
  const read = (lines: string[], ip = spec.ip) =>
    readEcho(
      "win32",
      { stdout: Buffer.from(["", ...lines, ""].join("\r\n")).toString("latin1"), stderr: "" },
      ip
    )

  it.each([
    ["english", "Reply from 8.8.8.8: bytes=32 time=12ms TTL=57", 12, 57],
    ["english, under 1 ms", "Reply from 8.8.8.8: bytes=32 time<1ms TTL=128", 1, 128],
    ["german", "Antwort von 8.8.8.8: Bytes=32 Zeit=11ms TTL=57", 11, 57],
    ["french", "Réponse de 8.8.8.8 : octets=32 temps=6 ms TTL=58", 6, 58],
    ["russian", "Ответ от 8.8.8.8: число байт=32 время=37мс TTL=55", 37, 55],
    ["chinese", "回覆自 8.8.8.8: 位元組=32 時間=2ms TTL=54", 2, 54],
    ["japanese", "8.8.8.8 からの応答: バイト数 =32 時間 =7ms TTL=55", 7, 55],
  ])("reads a reply in %s", (_language, line, ms, ttl) => {
    expect(read(["Pinging 8.8.8.8 with 32 bytes of data:", line], "8.8.8.8")).toEqual({
      kind: "reply",
      from: "8.8.8.8",
      ms,
      ttl,
    })
  })

  it("reads an ipv6 reply, which has no hop limit in it", () => {
    const line = "Antwort von 2001:db8::3: Zeit=18ms"
    expect(read(["Ping wird ausgeführt für 2001:db8::3:", line], "2001:db8::3")).toEqual({
      kind: "reply",
      from: "2001:db8::3",
      ms: 18,
    })
  })

  it.each([
    "Reply from 198.51.100.9: TTL expired in transit.",
    "Antwort von 198.51.100.9: Die Gültigkeitsdauer wurde bei der Übertragung überschritten.",
    "Reply from 198.51.100.9: Destination net unreachable.",
    "Reply from 198.51.100.9: Packet needs to be fragmented but DF set.",
  ])("knows who answered on the way: %s", (line) => {
    expect(read(["Pinging 192.0.2.1 with 32 bytes of data:", line])).toEqual({
      kind: "notice",
      from: "198.51.100.9",
    })
  })

  it("keeps the system's words when nobody else is named", () => {
    const words = (line: string) => read(["Pinging 192.0.2.1 with 32 bytes of data:", line])
    expect(words("Request timed out.")).toEqual({ kind: "local", text: "Request timed out." })
    expect(words("PING: transmit failed. General failure.")).toMatchObject({ kind: "local" })
  })

  it("waits for a whole line before reading it", () => {
    const partial = "\r\nPinging 192.0.2.1 with 32 bytes of data:\r\nReply from 192.0.2.1: byt"
    expect(readEcho("win32", { stdout: partial, stderr: "" }, spec.ip)).toBeNull()
    expect(readEcho("win32", { stdout: "", stderr: "" }, spec.ip)).toBeNull()
  })

  it("reads whole recorded runs", () => {
    const first = (name: string) =>
      readEcho("win32", { stdout: fixture(name), stderr: "" }, "192.0.2.1")
    const reply = { kind: "reply", from: "192.0.2.1", ms: 12, ttl: 57 }
    expect(first("ping-windows.txt")).toEqual(reply)
    expect(first("ping-windows-de.txt")).toEqual(reply)
  })
})

describe("readEcho on linux and macos", () => {
  const read = (stdout: string, stderr = "", platform = "linux") =>
    readEcho(platform, { stdout, stderr }, spec.ip)

  it("reads whole recorded runs", () => {
    expect(read(fixture("ping-linux.txt"))).toMatchObject({ kind: "reply" })
    expect(read(fixture("ping-macos.txt"), "", "darwin")).toMatchObject({ ms: 10.484, ttl: 59 })
  })

  it.each([
    ["linux", "From 198.51.100.9 icmp_seq=1 Time to live exceeded"],
    ["macos", "92 bytes from 198.51.100.9: Time to live exceeded"],
    ["linux", "From 198.51.100.9 icmp_seq=1 Destination Host Unreachable"],
    ["busybox", "From 198.51.100.9: Packet filtered"],
  ])("knows who answered on the way on %s", (_system, line) => {
    expect(read(`PING 192.0.2.1 (192.0.2.1) 56(84) bytes of data.\n${line}\n`)).toEqual({
      kind: "notice",
      from: "198.51.100.9",
    })
  })

  it("keeps the size a router or this device names", () => {
    expect(read("From 198.51.100.9 icmp_seq=1 Frag needed and DF set (mtu = 1420)\n")).toEqual({
      kind: "notice",
      from: "198.51.100.9",
      mtu: 1420,
    })
    expect(read("", "ping: local error: message too long, mtu=1500\n")).toEqual({
      kind: "local",
      text: "local error: message too long, mtu=1500",
      mtu: 1500,
    })
  })

  it("reads a refusal to send, and nothing into silence", () => {
    expect(read("", "ping: connect: Network is unreachable\n")).toMatchObject({ kind: "local" })
    expect(read("PING 192.0.2.1 (192.0.2.1) 56(84) bytes of data.\n")).toBeNull()
  })
})

describe("trace", () => {
  const row = (ip: string | null, reached = false) => ({ ip, reached })

  it("ends at the target, or where one router keeps answering for it", () => {
    expect(pathLength([row("a"), row(null), row("t", true), row("t", true)])).toBe(3)
    expect(pathLength([row("a"), row("b"), row("b"), row("b"), row(null)])).toBe(2)
    expect(pathLength([row("a"), row(null), row(null)])).toBe(1)
    expect(pathLength([row(null), row(null)])).toBe(0)
  })

  it("asks for the network of an address and reads the first number back", () => {
    expect(originQuery("192.0.2.9")).toBe("9.2.0.192.origin.asn.cymru.com")
    expect(originQuery("2001:db8::1")).toMatch(/^1\.0\.0.*\.8\.b\.d\.0\.1\.0\.0\.2\.origin6\.asn/)
    expect(readOrigin(["64500 64501 | 192.0.2.0/24 | US | arin | 2023-12-28"])).toBe(64500)
    expect(readOrigin([])).toBeUndefined()
  })
})

describe("neighbours", () => {
  it("writes every mac address one way", () => {
    expect(normalizeMac("8:0:27:1a:2b:3c")).toBe("08:00:27:1a:2b:3c")
    expect(normalizeMac("AA-BB-CC-DD-EE-FF")).toBe("aa:bb:cc:dd:ee:ff")
    expect(normalizeMac("aabb.ccdd.eeff")).toBe("aa:bb:cc:dd:ee:ff")
  })

  it("tells group addresses from machines", () => {
    expect(neighbourKind("192.0.2.255", "ff:ff:ff:ff:ff:ff")).toBe("broadcast")
    expect(neighbourKind("224.0.0.22", "01:00:5e:00:00:16")).toBe("multicast")
    expect(neighbourKind("ff02::1", "33:33:00:00:00:01")).toBe("multicast")
    expect(neighbourKind("192.0.2.1", "00:11:22:33:44:55")).toBe("unicast")
  })

  it("reads windows arp in any language, named by interface", () => {
    const names = new Map([["192.168.1.10", "Ethernet"]])
    const english = readWindowsArp(fixture("arp-windows.txt"), names)
    expect(english.map(({ ip, interface: on, kind }) => [ip, on, kind])).toEqual([
      ["192.168.1.1", "Ethernet", "unicast"],
      ["192.168.1.41", "Ethernet", "unicast"],
      ["224.0.0.22", "Ethernet", "multicast"],
      ["10.0.0.1", "10.0.0.5", "unicast"],
    ])
    const german = readWindowsArp(fixture("arp-windows-de.txt"), names)
    expect(german).toEqual(english.slice(0, 2))
  })

  it("reads windows neighbour discovery and skips entries with no mac yet", () => {
    const text = [
      "",
      "Schnittstelle 12: Ethernet 2",
      "",
      "Internetadresse                               Physische Adresse  Typ",
      "--------------------------------------------  -----------------  -----------",
      "FE80::1                                       00-11-22-33-44-55  Erreichbar (Router)",
      "fe80::2                                       00-00-00-00-00-00  Nicht erreichbar",
      "fe80::3                                                          Unvollständig",
    ].join("\r\n")
    expect(readWindowsNdp(text)).toEqual([
      { ip: "fe80::1", mac: "00:11:22:33:44:55", interface: "Ethernet 2", kind: "unicast" },
    ])
  })

  it("reads the linux kernel's table and iproute2", () => {
    const table = [
      "IP address       HW type     Flags       HW address            Mask     Device",
      "192.168.1.1      0x1         0x2         00:11:22:33:44:55     *        eth0",
      "192.168.1.77     0x1         0x0         00:00:00:00:00:00     *        eth0",
    ].join("\n")
    expect(readProcArp(table)).toEqual([
      { ip: "192.168.1.1", mac: "00:11:22:33:44:55", interface: "eth0", kind: "unicast" },
    ])
    const neigh =
      "fe80::1 dev eth0 lladdr 00:11:22:33:44:55 router REACHABLE\nfe80::9 dev eth0 FAILED\n"
    expect(readIpNeighbours(neigh).map((entry) => entry.ip)).toEqual(["fe80::1"])
  })

  it("reads macos arp and ndp, which drop leading zeros", () => {
    const entries = readBsdArp(fixture("arp-macos.txt"))
    expect(entries).toHaveLength(3)
    expect(entries[2]).toMatchObject({ ip: "192.168.1.75", mac: "76:fd:04:27:a4:7b" })
    const ndp = [
      "Neighbor                 Linklayer Address  Netif Expire    St Flgs Prbs",
      "fe80::1%en0              8:0:27:1a:2b:3c      en0 23h59m58s S  R",
      "fe80::2%en0              (incomplete)         en0 permanent R",
    ].join("\n")
    expect(readBsdNdp(ndp)).toEqual([
      { ip: "fe80::1", mac: "08:00:27:1a:2b:3c", interface: "en0", kind: "unicast" },
    ])
  })
})

describe("routers", () => {
  it("takes the cheapest default route on windows, whatever on-link is called", () => {
    const text = [
      "          0.0.0.0          0.0.0.0      192.168.1.1     192.168.1.20     35",
      "          0.0.0.0          0.0.0.0         10.0.0.1         10.0.0.5     25",
      "          0.0.0.0          0.0.0.0   Auf Verbindung         10.8.0.2      1",
      "        127.0.0.0        255.0.0.0   Auf Verbindung        127.0.0.1    331",
      // the persistent routes at the end have no interface, and may no longer apply
      "          0.0.0.0          0.0.0.0      172.16.0.1       1",
    ].join("\r\n")
    expect(readWindowsRouters(text)).toEqual([
      { gateway: "10.0.0.1", on: "10.0.0.5" },
      { gateway: "192.168.1.1", on: "192.168.1.20" },
    ])
    expect(readWindowsRouters(" 12    281 ::/0                     fe80::1\r\n")).toEqual([
      { gateway: "fe80::1" },
    ])
    expect(readWindowsRouters("")).toEqual([])
  })

  it("reads the linux route table and macos route", () => {
    const table = [
      "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask",
      "eth0\t00000000\t0101A8C0\t0003\t0\t0\t100\t00000000",
      "eth0\t0001A8C0\t00000000\t0001\t0\t0\t100\t00FFFFFF",
    ].join("\n")
    expect(readProcRouters(table)).toEqual([{ gateway: "192.168.1.1", on: "eth0" }])
    expect(readIpRouters("default via fe80::1 dev eth0 proto ra metric 100\n")).toEqual([
      { gateway: "fe80::1", on: "eth0" },
    ])
    const bsd = (gateway: string) =>
      `   route to: default\ndestination: default\n    gateway: ${gateway}\n  interface: en0\n`
    expect(readBsdRouters(bsd("192.168.1.1"))).toEqual([{ gateway: "192.168.1.1", on: "en0" }])
    expect(readBsdRouters(bsd("index: 17 utun4"))).toEqual([])
  })

  it("names the router only when the traffic really leaves through it", async () => {
    const routers = [{ gateway: "192.168.1.1", on: "192.168.1.20" }]
    const from = (v4: string | null | undefined, v6: string | null | undefined = null) =>
      wayOut(routers, async (type) => (type === "udp4" ? v4 : v6))
    expect(await from("192.168.1.20")).toEqual({ address: "192.168.1.20", gateway: "192.168.1.1" })
    // a vpn takes the traffic and leaves the default route where it was
    expect(await from("10.8.0.2")).toEqual({ address: "10.8.0.2" })
    expect(await from(null, "2001:db8::2")).toEqual({ address: "2001:db8::2" })
    expect(await from(null)).toBeNull()
    expect(await from(undefined)).toBeUndefined()
  })
})

describe("listening ports", () => {
  it("reads netstat by the shape of a row, since the state column is translated", () => {
    const text = [
      "  TCP    0.0.0.0:135            0.0.0.0:0              ABHÖREN         1020",
      "  TCP    [::1]:5432             [::]:0                 ABHÖREN         77",
      "  TCP    192.168.1.20:50000     198.51.100.9:443       HERGESTELLT     5000",
      "  UDP    0.0.0.0:5353           *:*                                    2200",
    ].join("\r\n")
    expect(readNetstat(text)).toEqual([
      { protocol: "tcp", address: "0.0.0.0", port: 135, pid: 1020 },
      { protocol: "tcp", address: "::1", port: 5432, pid: 77 },
      { protocol: "udp", address: "0.0.0.0", port: 5353, pid: 2200 },
    ])
  })

  it("reads program names that hold commas and quotes", () => {
    const names = readTasklist('"a ""b"", c.exe","77","Console","1","5,000 K"\r\n')
    expect(names.get(77)).toBe('a "b", c.exe')
  })

  it("reads the linux socket tables", () => {
    const tcp = [
      "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
      "   0: 0100007F:1538 00000000:0000 0A 00000000:00000000 00:00000000 00000000   999        0 4242 1",
      "   1: 0100007F:1538 0100007F:9C40 01 00000000:00000000 00:00000000 00000000   999        0 4243 1",
      "   2: 00000000000000000000000001000000:0016 00000000000000000000000000000000:0000 0A 0:0 0:0 0 0 0 4244 1",
      "   3: 00000000000000000000000000000000:0050 00000000000000000000000000000000:0000 0A 0:0 0:0 0 0 0 4245 1",
    ].join("\n")
    expect(readProcSockets(tcp, "tcp")).toEqual([
      { protocol: "tcp", address: "127.0.0.1", port: 5432, inode: "4242" },
      { protocol: "tcp", address: "::1", port: 22, inode: "4244" },
      { protocol: "tcp", address: "::", port: 80, inode: "4245" },
    ])
  })

  it("reads lsof and leaves out sockets that are talking to someone", () => {
    const text =
      "p501\ncnode\nf20\nPTCP\nn*:3000\nf21\nPUDP\nn[::1]:5353\nf22\nn1.2.3.4:5->6.7.8.9:1\n"
    expect(readLsof(text)).toEqual([
      { protocol: "tcp", address: "*", port: 3000, pid: 501, process: "node" },
      { protocol: "udp", address: "::1", port: 5353, pid: 501, process: "node" },
    ])
  })

  it("drops repeats and puts them in port order, loopback last", () => {
    const at = (address: string, port: number) => ({ protocol: "tcp", address, port }) as const
    const tidy = tidyPorts([at("127.0.0.1", 80), at("0.0.0.0", 80), at("::", 22), at("::", 22)])
    expect(tidy.map((entry) => `${entry.address} ${entry.port}`)).toEqual([
      ":: 22",
      "0.0.0.0 80",
      "127.0.0.1 80",
    ])
  })
})

describe("scan", () => {
  const refusal = (code: string) => Object.assign(new Error(code), { code })

  it("tells a refusal from silence and from no route", () => {
    expect(stateOf(refusal("ECONNREFUSED"))).toBe("closed")
    expect(stateOf(refusal("EHOSTUNREACH"))).toBe("unreachable")
    expect(stateOf(refusal("ETIMEDOUT"))).toBe("filtered")
    const both = Object.assign(new Error(), {
      code: "ETIMEDOUT",
      errors: [refusal("ETIMEDOUT"), refusal("ECONNREFUSED")],
    })
    expect(stateOf(both)).toBe("closed")
  })

  it("waits out the two seconds windows retries a refused port for", () => {
    expect(connectTimeout("win32", 500)).toBe(3000)
    expect(connectTimeout("linux", 500)).toBe(500)
  })

  it("shows the first readable line of a greeting", () => {
    expect(bannerText(Buffer.from("SSH-2.0-OpenSSH_9.9\r\nmore"))).toBe("SSH-2.0-OpenSSH_9.9")
    expect(bannerText(Buffer.from([0, 1, 2, 255]))).toBeUndefined()
  })
})

describe("starttls", () => {
  const talk = (name: keyof typeof STARTTLS_STEPS, replies: (string | number[])[]) =>
    STARTTLS_STEPS[name].map((step, i) => {
      const reply = replies[i]
      return step.ready(typeof reply === "string" ? Buffer.from(reply) : Buffer.from(reply))
    })

  it("follows each protocol to the point where tls starts", () => {
    const smtp = ["220 mx ready\r\n", "250-mx\r\n250-STARTTLS\r\n250 OK\r\n", "220 go\r\n"]
    expect(talk("smtp", smtp)).toEqual([true, true, true])
    expect(talk("imap", ["* OK ready\r\n", "a1 OK begin\r\n"])).toEqual([true, true])
    expect(talk("pop3", ["+OK ready\r\n", "+OK begin\r\n"])).toEqual([true, true])
    expect(talk("ftp", ["220-hi\r\n220 ready\r\n", "234 go\r\n"])).toEqual([true, true])
    expect(talk("postgres", ["S"])).toEqual([true])
    expect(talk("ldap", [[0x30, 0x0c, 2, 1, 1, 0x78, 7, 0x0a, 1, 0, 4, 0, 4, 0]])).toEqual([true])
  })

  it("waits while a multi-line answer is still coming", () => {
    expect(talk("smtp", ["220-mx\r\n", "250-mx\r\n250-STARTTLS\r\n", "22"])).toEqual([
      false,
      false,
      false,
    ])
  })

  it.each([
    ["smtp", ["220 a\r\n", "250 a\r\n", "454 no\r\n"]],
    ["imap", ["* OK\r\n", "a1 BAD no\r\n"]],
    ["pop3", ["+OK\r\n", "-ERR no\r\n"]],
    ["ftp", ["220 a\r\n", "500 no\r\n"]],
    ["postgres", ["N"]],
    ["ldap", [[0x30, 0x0c, 2, 1, 1, 0x78, 7, 0x0a, 1, 2, 4, 0, 4, 0]]],
  ] as const)("gives up when an %s server says no", (name, replies) => {
    expect(() => talk(name, replies as unknown as (string | number[])[])).toThrow(/does not offer/)
  })

  it("does not blame starttls when the server refuses to talk at all", () => {
    expect(() => talk("smtp", ["554 5.7.1 192.0.2.1 is blocked\r\n"])).toThrow(
      "The server turned this away: 554 5.7.1 192.0.2.1 is blocked."
    )
  })
})

describe("whois", () => {
  it.each([
    ["refer:        whois.verisign-grs.com\n", "whois.verisign-grs.com"],
    ["   Registrar WHOIS Server: whois.example.com\n", "whois.example.com"],
    ["ReferralServer:  whois://whois.ripe.net:43\n", "whois.ripe.net"],
    ["Registrar WHOIS Server: \nother: x\n", null],
    ["ReferralServer: rwhois://rwhois.example.net:4321/\n", null],
    // a registrar could otherwise point the app at a machine on this network
    ["whois: 192.168.1.1\n", null],
    ["whois: localhost\n", null],
    ["whois: a b;c\n", null],
  ])("follows %j to %s", (text, server) => expect(referralIn(text)).toBe(server))

  it("asks each registry in its own words", () => {
    const domain = { kind: "domain", text: "example.com" } as const
    expect(phrase("whois.verisign-grs.com", domain)).toBe("domain example.com")
    expect(phrase("whois.denic.de", domain)).toBe("-T dn,ace example.com")
    expect(phrase("whois.arin.net", { kind: "ip", text: "192.0.2.0/24" })).toBe("n + 192.0.2.0")
    expect(phrase("whois.arin.net", { kind: "asn", text: "AS64500" })).toBe("a + AS64500")
    expect(phrase("whois.example.net", domain)).toBe("example.com")
  })
})

describe("dns", () => {
  it("quotes text the way dig prints it", () => {
    expect(quoteTxt("v=spf1 -all")).toBe('"v=spf1 -all"')
    expect(quoteTxt('a"b\\c')).toBe('"a\\"b\\\\c"')
    expect(quoteTxt("é")).toBe('"\\195\\169"')
  })

  it("finds the addresses a referral carries for its servers", () => {
    const name = [3, 110, 115, 49, 3, 99, 111, 109, 0]
    const message = Buffer.from([
      ...[0, 1, 0x80, 0, 0, 1, 0, 0, 0, 1, 0, 1],
      ...[3, 99, 111, 109, 0, 0, 2, 0, 1],
      ...[3, 99, 111, 109, 0, 0, 2, 0, 1, 0, 0, 0, 60, 0, name.length, ...name],
      ...[...name, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 192, 0, 2, 53],
    ])
    expect(additionalOf(message)).toMatchObject([
      { name: "ns1.com", type: "A", data: "192.0.2.53" },
    ])
    expect(additionalOf(message.subarray(0, 14))).toEqual([])
  })
})

describe("failures", () => {
  it("prefers the most telling error of a dual-stack attempt", () => {
    const error = {
      code: "ENETUNREACH",
      errors: [{ code: "ENETUNREACH" }, { code: "ECONNREFUSED" }],
    }
    expect(errnosOf(error)).toEqual(["ENETUNREACH", "ECONNREFUSED"])
    expect(toFailure(error)).toMatchObject({ code: "refused" })
    expect(toFailure(error).message).toContain("ECONNREFUSED")
  })

  it("passes its own failures through and names a tls reason", () => {
    const own = new Failure("denied", "no")
    expect(toFailure(own)).toBe(own)
    expect(toFailure({ code: "ERR_SSL_WRONG_VERSION_NUMBER" }).message).toBe(
      "The TLS handshake failed: wrong version number."
    )
  })
})
