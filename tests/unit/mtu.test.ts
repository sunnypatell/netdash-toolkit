import { describe, expect, it } from "vitest"
import {
  IPV4_MIN_REASSEMBLY,
  IPV6_MIN_MTU,
  IP_HEADER,
  LAYER_KINDS,
  PLATFORMS,
  PRESETS,
  TCP_HEADER,
  UDP_HEADER,
  calculateStack,
  clampCommand,
  legacyStack,
  mtuProblems,
  newLayer,
  parseMtu,
  parseStack,
  pingCommands,
  stackText,
} from "@/lib/mtu"

const inside = (stack: string, link = 1500) => calculateStack(link, parseStack(stack))
const cost = (stack: string, link = 1500) => inside(stack, link).overhead

describe("header sizes", () => {
  it("matches the fixed header sizes the rfcs define", () => {
    expect(IP_HEADER).toEqual({ v4: 20, v6: 40 }) // rfc 791 s3.1, rfc 8200 s3
    expect(TCP_HEADER).toBe(20) // rfc 9293 s3.1
    expect(UDP_HEADER).toBe(8) // rfc 768
    expect(IPV6_MIN_MTU).toBe(1280) // rfc 8200 s5
    expect(IPV4_MIN_REASSEMBLY).toBe(576) // rfc 791 s3.2, rfc 1122 s3.3.2
  })
})

describe("overhead of each layer", () => {
  it.each([
    ["pppoe", 8], // rfc 2516 s7: 6 pppoe + 2 ppp
    ["mpls", 4], // rfc 3032 s2.1
    ["mpls:3", 12],
    ["gre", 24], // rfc 2784 s2.1: 20 delivery ipv4 + 4
    ["gre:key", 28], // rfc 2890
    ["gre:keyseq", 32],
    ["gre:v6", 44],
    ["gre:eth", 38],
    ["ipip", 20],
    ["ipip:v6", 40],
    ["6in4", 20],
    ["wireguard", 60], // 20 + 8 + 16 + 16
    ["wireguard:v6", 80], // wg-quick's 1420
    ["openvpn", 52], // 20 + 8 + 4 opcode and peer + 4 packet id + 16 tag
    ["l2tp", 40], // 20 + 8 + 8 l2tp + 4 ppp
    ["vxlan", 50], // rfc 7348 s5: 20 + 8 + 8 + 14
    ["vxlan:v6", 70],
    ["geneve", 50],
    ["geneve:ovn", 58], // what ovn subtracts
    ["geneve:gwlb:ip", 68], // aws gateway load balancer
  ])("%s takes %i bytes", (stack, bytes) => {
    expect(cost(stack)).toBe(bytes)
  })

  it.each([
    // the table in the aws site-to-site vpn customer gateway guide
    ["esp:gcm", 1446, 1406, 1386],
    ["esp:gcm:natt", 1438, 1398, 1378],
    ["esp:sha1", 1438, 1398, 1378],
    ["esp:sha256", 1438, 1398, 1378],
    ["esp:sha1:natt", 1422, 1382, 1362],
    ["esp:sha256:natt", 1422, 1382, 1362],
    ["esp:sha384", 1422, 1382, 1362],
    ["esp:sha384:natt", 1422, 1382, 1362],
    ["esp:sha512", 1422, 1382, 1362],
    ["esp:sha512:natt", 1406, 1366, 1346],
  ])("%s leaves %i, as AWS documents", (stack, mtu, v4, v6) => {
    expect(inside(stack)).toMatchObject({ mtu, mss: { v4, v6 } })
  })

  it("works the cipher padding out for the mtu it is given", () => {
    for (let link = 1280; link < 1600; link++) {
      for (const [stack, block, fixed] of [
        ["esp:sha1", 16, 20 + 8 + 16 + 12],
        ["esp:gcm", 4, 20 + 8 + 8 + 16],
      ] as const) {
        const { mtu } = inside(stack, link)
        const packet = (size: number) => fixed + Math.ceil((size + 2) / block) * block
        // the largest that fits, and one more byte does not
        expect(packet(mtu), `${stack} at ${link}`).toBeLessThanOrEqual(link)
        expect(packet(mtu + 1), `${stack} at ${link}`).toBeGreaterThan(link)
      }
    }
  })

  it("leaves the next ip header in the clear in transport mode", () => {
    // 20 ip + 8 esp + 8 iv + (4 gre + 1442 packet + 2 trailer) + 16 = 1500
    expect(inside("esp:transport,gre").mtu).toBe(1442)
    // tunnel mode pays for a second ip header
    expect(inside("esp,gre").mtu).toBeLessThan(1442)
  })

  it("parts add up to what the layer takes", () => {
    for (const { id } of LAYER_KINDS) {
      const { rows } = inside(id)
      const sum = rows[0].parts.reduce((total, part) => total + part.bytes, 0)
      expect(rows[0].outside ? 0 : sum, id).toBe(rows[0].cost)
    }
  })
})

describe("vlan tags", () => {
  it("grow the frame and leave the mtu alone", () => {
    expect(inside("vlan")).toMatchObject({ mtu: 1500, frame: 1522 })
    expect(inside("vlan:two")).toMatchObject({ mtu: 1500, frame: 1526 })
    expect(inside("").frame).toBe(1518)
  })

  it("come out of the mtu when the frame cannot grow, or inside a tunnel", () => {
    expect(inside("vlan:fixed").mtu).toBe(1496)
    expect(inside("vxlan,vlan").mtu).toBe(1446)
  })
})

describe("mss and stacks", () => {
  it("derives 1460 for plain IPv4 Ethernet and 1440 for IPv6", () => {
    expect(inside("")).toMatchObject({ mtu: 1500, mss: { v4: 1460, v6: 1440 } })
  })

  it("reports the classic tunnel values", () => {
    expect(inside("pppoe")).toMatchObject({ mtu: 1492, mss: { v4: 1452 } })
    expect(inside("gre")).toMatchObject({ mtu: 1476, mss: { v4: 1436 } })
    expect(inside("vxlan").mtu).toBe(1450)
    expect(inside("wireguard:v6").mtu).toBe(1420)
    expect(inside("pppoe,wireguard").mtu).toBe(1432)
  })

  it("carries the room left from one layer to the next", () => {
    const { rows, mtu } = inside("pppoe,gre,mpls")
    expect(rows.map((row) => row.leaves)).toEqual([1492, 1468, 1464])
    expect(mtu).toBe(1464)
  })
})

describe("minimums", () => {
  it("warns below 1280 because IPv6 stops, and not at 1280", () => {
    expect(mtuProblems(inside("", 1280))).toEqual([])
    expect(mtuProblems(inside("", 1279))[0]).toMatch(/1280/)
    expect(mtuProblems(inside("gre", 1300))[0]).toMatch(/IPv6 will not run/)
  })

  it("mentions IPv4 below 576, and gives up below 68", () => {
    expect(mtuProblems(inside("", 575))[0]).toMatch(/576/)
    expect(mtuProblems(inside("wireguard", 100))[0]).toMatch(/Nothing usable/)
  })

  it("reads whole bytes only", () => {
    // 9,000 used to become 9, and 1500abc 1500
    expect(parseMtu("9,000")).toEqual({ ok: true, value: 9000 })
    expect(parseMtu("1500 bytes")).toEqual({ ok: true, value: 1500 })
    for (const text of ["1500abc", "99999999", "67", "1500.5", "-1500", "0"]) {
      expect(parseMtu(text).ok, text).toBe(false)
    }
  })
})

describe("stacks in links", () => {
  it("round-trips every layer and every choice", () => {
    for (const kind of LAYER_KINDS) {
      for (const option of kind.options) {
        for (const choice of option.choices) {
          const stack = [newLayer(kind.id, { [option.id]: choice.id })]
          expect(parseStack(stackText(stack)), `${kind.id} ${choice.id}`).toEqual(stack)
        }
      }
      const ids = kind.options.flatMap((option) => option.choices.map((choice) => choice.id))
      expect(new Set(ids).size, `${kind.id} reuses a choice id`).toBe(ids.length)
    }
  })

  it("drops what it does not know", () => {
    expect(stackText(parseStack("gre:nope,not-a-thing,pppoe"))).toBe("gre,pppoe")
  })

  it("opens links from the checkbox version", () => {
    expect(stackText(legacyStack("dot1q,pppoe"))).toBe("vlan:fixed,pppoe")
    expect(calculateStack(1500, legacyStack("dot1q,pppoe")).overhead).toBe(12)
    expect(stackText(legacyStack("esp-cbc,nat-t"))).toBe("esp:sha1:natt")
    // nat-t alone wraps nothing
    expect(legacyStack("nat-t")).toEqual([])
  })

  it("has presets that all parse whole", () => {
    for (const { stack } of PRESETS) expect(stackText(parseStack(stack))).toBe(stack)
  })
})

describe("commands", () => {
  it("carries both sizes, or the mtu where the platform derives the rest", () => {
    const result = inside("wireguard:v6")
    for (const { id } of PLATFORMS) {
      const { text } = clampCommand(id, result, "wireguard")
      expect(text, id).toMatch(/1420|1380/)
      expect(text, id).not.toMatch(/undefined|NaN/)
    }
    expect(clampCommand("linux", result, "wireguard").text).toContain("wg0")
    // the pfsense field subtracts the headers itself
    expect(clampCommand("pfsense", result).text).toContain("MSS: 1420")
  })

  it("pings at the size that fills the path", () => {
    const [windows, linux, mac] = pingCommands("example.com", 1500, "v4")
    expect(windows.command).toBe("ping -4 -f -l 1472 example.com")
    expect(linux.command).toBe("ping -4 -M do -s 1472 example.com")
    expect(mac.command).toBe("ping -D -s 1472 example.com")
    // windows can only forbid fragmentation on ipv4
    expect(pingCommands("2001:db8::1", 1500, "v6").map(({ command }) => command)).toEqual([
      "ping -6 -M do -s 1452 2001:db8::1",
      "ping6 -D -s 1452 2001:db8::1",
      "tracepath -6 -n 2001:db8::1",
    ])
  })

  it("gets a jumbo ping past the 8192 bytes macos allows by itself", () => {
    const mac = (version: "v4" | "v6", mtu: number) =>
      pingCommands("host", mtu, version).find(({ os }) => os === "macOS")!.command
    expect(mac("v4", 8212)).toBe("ping -D -s 8184 host")
    expect(mac("v4", 9000)).toBe("sudo ping -D -s 8972 host")
    expect(mac("v6", 9000)).toBe("ping6 -b 65535 -D -s 8952 host")
  })

  it("keeps the ios clamp inside the 500 to 1460 the command takes", () => {
    const jumbo = clampCommand("cisco", inside("vxlan", 9000), "vxlan")
    expect(jumbo.text).toContain(" ip mtu 8950\n ipv6 mtu 8950")
    expect(jumbo.text).not.toContain("adjust-mss")
    expect(jumbo.note).toMatch(/1460/)
    expect(clampCommand("cisco", inside("gre"), "gre").text).toContain(" ip tcp adjust-mss 1436\n")
  })

  it("leaves ipv6 out of every platform where the link is too small for it", () => {
    const small = inside("gre", 1300)
    for (const { id } of PLATFORMS) {
      const { text } = clampCommand(id, small, "gre")
      expect(text, id).toMatch(/1276|1236/)
      expect(text, id).not.toMatch(/ipv6|inet6|ip6tables/)
    }
  })
})
