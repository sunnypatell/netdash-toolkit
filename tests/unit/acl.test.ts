import { describe, expect, it } from "vitest"
import { covers, parsePacket, reviewRules, testPacket, touches } from "@/lib/acl/analyse"
import type { AclKind, AclSpec, Direction, Rest } from "@/lib/acl/model"
import { decodeRules, encodeRules, parseAcl, parseRuleLine, readSavedRules } from "@/lib/acl/parse"
import {
  ACL_PLATFORMS,
  buildAcl,
  ifaceError,
  platformById,
  reviewOnPlatform,
  testOnPlatform,
} from "@/lib/acl/platforms"
import { checkRules, readEndpoints, readIcmp, readPorts } from "@/lib/acl/resolve"

function resolve(text: string) {
  const rules = text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const read = parseRuleLine(line)
      if (!read.ok) throw new Error(`${line}: ${read.reason}`)
      return read.rule
    })
  return checkRules(rules).map((checked) => {
    if (!checked.resolved) throw new Error(checked.issues.map((i) => i.message).join(" "))
    return checked.resolved
  })
}

interface Options {
  name?: string
  kind?: AclKind
  direction?: Direction
  iface?: string
  rest?: Rest
}

const specFor = (id: string, text: string, options: Options = {}): AclSpec => ({
  name: "WEB-IN",
  kind: "extended",
  direction: platformById(id)!.directions[0],
  iface: "",
  rest: "deny",
  ...options,
  rules: resolve(text),
})

function build(id: string, text: string, options: Options = {}) {
  const output = buildAcl(platformById(id)!, specFor(id, text, options))
  if (!output) throw new Error("the platform refused the name")
  return output
}

const rows = (id: string, text: string, options?: Options) =>
  build(id, text, options).text.trimEnd().split("\n")

describe("reading a rule", () => {
  const read = (line: string) => {
    const result = parseRuleLine(line)
    if (!result.ok) return result.reason
    const { action, protocol, source, sourcePort, destination, port } = result.rule
    return [action, protocol, source, sourcePort, destination, port].join("|")
  }

  it.each([
    ["allow tcp 10.0.0.0/8 any 443", "permit|tcp|10.0.0.0/8||any|443"],
    [
      "permit tcp 10.0.0.0 0.255.255.255 host 192.0.2.7 eq 443",
      "permit|tcp|10.0.0.0 0.255.255.255||192.0.2.7|443",
    ],
    ["10 deny udp any gt 1023 any range 5000 5010 log", "deny|udp|any|>1023|any|5000-5010"],
    ["allow from 10.0.0.5 to 10.0.0.6 port 22", "permit|tcp|10.0.0.5||10.0.0.6|22"],
    ["block any 10.0.0.5 tcp/445", "deny|tcp|any||10.0.0.5|445"],
    ["permit 443/tcp any 10.0.0.5", "permit|tcp|any||10.0.0.5|443"],
    ["permit icmp any any 3 4", "permit|icmp|any||any|3/4"],
    ["permit tcp any any neq smtp", "permit|tcp|any||any|!=smtp"],
    ["permit tcp any any eq www 443 8080", "permit|tcp|any||any|www,443,8080"],
    ["deny 10.0.0.0/8", "deny|ip|10.0.0.0/8||any|"],
    ["permit tcp any 10.0.0.5 established", "permit|tcp|any||10.0.0.5|"],
    ["allow tcp any 10.0.0.5:443", "permit|tcp|any||10.0.0.5|443"],
    ["allow tcp any [2001:db8::5]:443", "permit|tcp|any||2001:db8::5|443"],
    ["allow ssh from any to 10.0.0.5", "permit|tcp|any||10.0.0.5|ssh"],
    ["allow ntp any 10.0.0.5", "permit|udp|any||10.0.0.5|ntp"],
    ["permit icmp any any unreachable 3", "permit|icmp|any||any|3/3"],
    ["sequence 10 permit tcp any any eq bgp", "permit|tcp|any||any|bgp"],
  ])("%s", (line, expected) => {
    expect(read(line)).toBe(expected)
  })

  it("says why instead of widening a rule it cannot hold", () => {
    expect(read("permit tcp any object-group WEB eq 443")).toMatch(/object-group/)
    expect(read("permit tcp any any eq 443 time-range WORK")).toMatch(/time-range/)
    expect(read("permit tcp any any 443 banana")).toMatch(/banana/)
    expect(read("hello")).toMatch(/allow or deny/)
  })

  it("keeps the family a protocol word names, and takes no line that names both", () => {
    for (const word of ["icmp6", "ICMPv6", "ipv6-icmp", "58"]) {
      expect(read(`permit ${word} any any 135`)).toBe("permit|icmp|any6||any6|135")
    }
    expect(read("deny ipv6 any any")).toBe("deny|ip|any6||any6|")
    expect(read("permit ipv4 any any")).toBe("permit|ip|any4||any4|")
    expect(read("permit icmpv4 any 10.0.0.5")).toBe("permit|icmp|any||10.0.0.5|")
    expect(read("permit icmp any any")).toBe("permit|icmp|any||any|")
    expect(read("permit icmp6 10.0.0.0/8 any")).toMatch(/"icmp6" is for IPv6 only.* for IPv4/)
    expect(read("permit ipv4 any 2001:db8::5")).toMatch(/"ipv4" is for IPv4 only.* for IPv6/)
    const denied = build("nftables", "deny ipv6 any any\npermit tcp any any 443").text
    expect(denied).toMatch(/meta nfproto ipv6 drop\n +tcp dport 443 accept/)
    expect(rows("iptables", "allow icmpv6 any any 135")).toContain(
      "ip6tables -A WEB-IN -p ipv6-icmp --icmpv6-type 135 -j ACCEPT"
    )
  })

  it("keeps a trailing note", () => {
    const result = parseRuleLine("allow tcp any any 443 # public site")
    expect(result.ok && result.rule.comment).toBe("public site")
  })
})

describe("reading fields", () => {
  it("offers the prefix when a subnet mask sits where a wildcard goes", () => {
    const read = readEndpoints("10.0.0.0 255.255.255.0")
    expect(read).toMatchObject({ fix: "10.0.0.0/24" })
    expect(read.error).toMatch(/0\.0\.0\.255/)
  })

  it("never turns one host with an all-ones mask into any", () => {
    expect(readEndpoints("192.0.2.1 255.255.255.255")).toMatchObject({ fix: "192.0.2.1/32" })
  })

  it.each(["10.0.0.0/33", "10.0.0.256", "nope", "10.0.0.0/24,2001:db8::/32", "10.0.0.9-10.0.0.1"])(
    "refuses %s",
    (text) => {
      expect(readEndpoints(text).error).toBeTruthy()
    }
  )

  it("reads ports in every form", () => {
    const ports = (text: string) => {
      const read = readPorts(text)
      return read.error ?? read.ranges.map(({ from, to }) => `${from}-${to}`).join(" ")
    }
    expect(ports("80,443,8000-8100")).toBe("80-80 443-443 8000-8100")
    expect(ports(">1023")).toBe("1024-65535")
    expect(ports("lt 1024")).toBe("0-1023")
    expect(ports("!=25")).toBe("0-24 26-65535")
    expect(ports("https")).toBe("443-443")
    expect(ports("80,81,82")).toBe("80-82")
    expect(ports("")).toBe("")
    expect(ports("70000")).toMatch(/not a port/)
    expect(ports("9000-80")).toMatch(/backwards/)
    expect(ports("gt 65535")).toMatch(/No port/)
  })

  it("gives one icmp name its number in each family", () => {
    const read = readIcmp("echo", null)
    expect(read.error === undefined && read.types).toEqual({
      4: [{ type: 8, code: null }],
      6: [{ type: 128, code: null }],
    })
    expect(readIcmp("nd-ns", 4).error).toMatch(/IPv4/)
    expect(readIcmp("ping-ish", 4).error).toMatch(/not an ICMP message/)
  })

  it("reports ports on a protocol without them, and established outside tcp", () => {
    const [gre, udp] = checkRules([
      { ...rule(), protocol: "gre", port: "443" },
      { ...rule(), protocol: "udp", established: true },
    ])
    expect(gre.issues).toMatchObject([{ field: "port" }])
    expect(udp.issues).toMatchObject([{ field: "protocol" }])
  })

  it("asks what protocol 0 means, as iptables takes it for every protocol", () => {
    const [zero] = checkRules([{ ...rule(), protocol: "0" }])
    expect(zero).toMatchObject({ resolved: null, issues: [{ field: "protocol", fix: "ip" }] })
  })
})

const rule = () => {
  const read = parseRuleLine("permit tcp any any")
  if (!read.ok) throw new Error(read.reason)
  return read.rule
}

describe("importing a list", () => {
  it("reads a running config with remarks, a binding and its own last line", () => {
    const parsed = parseAcl(`
ip access-list extended OUTSIDE-IN
 remark public web
 10 permit tcp any host 192.0.2.10 eq 443
 20 deny   tcp any any range 135 139 log
 30 deny ip any any log
!
interface GigabitEthernet0/1
 ip access-group OUTSIDE-IN in`)
    expect(parsed).toMatchObject({
      name: "OUTSIDE-IN",
      kind: "extended",
      direction: "in",
      rest: "deny-log",
      unread: [],
    })
    expect(parsed.rules.map((r) => [r.action, r.port, r.comment])).toEqual([
      ["permit", "443", "public web"],
      ["deny", "135-139", ""],
    ])
  })

  it("reads show output with hit counts", () => {
    const parsed = parseAcl(`Extended IP access list 101
    10 permit tcp 10.0.0.0 0.0.0.255 any eq www (250 matches)
    20 permit icmp any any echo-reply (3 matches)
    30 deny ip any any (9 matches)`)
    expect(parsed).toMatchObject({ name: "101", rest: "deny", unread: [] })
    expect(parsed.rules).toHaveLength(2)
  })

  it("reads numbered standard lines as source only", () => {
    const parsed = parseAcl(
      "access-list 10 permit 10.1.0.0 0.0.255.255\naccess-list 10 deny any log"
    )
    expect(parsed).toMatchObject({ name: "10", kind: "standard", rest: "deny-log" })
    expect(parsed.rules[0]).toMatchObject({ source: "10.1.0.0 0.0.255.255", destination: "any" })
  })

  it("takes asa masks as subnet masks", () => {
    const parsed = parseAcl(
      "access-list OUT extended permit tcp 10.0.0.0 255.0.0.0 host 192.0.2.1 eq https"
    )
    expect(parsed.rules[0]).toMatchObject({
      source: "10.0.0.0/255.0.0.0",
      destination: "192.0.2.1",
    })
    expect(checkRules(parsed.rules)[0].issues).toEqual([])
  })

  it("reads the port words asa numbers in its own way", () => {
    const ports = (text: string) => parseAcl(text).rules.map((r) => r.port)
    const line = "access-list OUT extended permit tcp any any"
    expect(ports(`${line} eq kerberos\n${line} neq cifs\n${line} eq https`)).toEqual([
      "750",
      "!=3020",
      "https",
    ])
    expect(ports(`${line} range radius radius-acct`)).toEqual(["1645-1646"])
    expect(checkRules(parseAcl("permit tcp any any eq kerberos").rules)[0].resolved?.ports).toEqual(
      [{ from: 88, to: 88 }]
    )
  })

  it("reads the protocol words of asa, where icmp and icmp6 are two", () => {
    const line = "access-list OUT extended"
    const parsed = parseAcl(`${line} permit icmp6 any any
${line} deny icmp any any
${line} permit pptp any host 192.0.2.10
${line} permit ipsec any host 192.0.2.10
${line} permit 0 any host 192.0.2.10
${line} permit ssh any any
${line} permit icmp 2001:db8::/32 any
${line} permit ip any any`)
    expect(parsed.rules.map((r) => [r.protocol, r.source])).toEqual([
      ["icmp", "any6"],
      ["icmp", "any4"],
      ["gre", "any"],
      ["esp", "any"],
      ["ip", "any"],
    ])
    expect(parsed.rest).toBe("permit")
    expect(parsed.unread.map((item) => item.line)).toEqual([6, 7])
  })

  it("reads an asa standard list as destinations, whatever its name", () => {
    const parsed = parseAcl(`access-list 10 standard permit 10.0.0.0 255.0.0.0
access-list 10 standard deny any4`)
    expect(parsed).toMatchObject({ name: "10", kind: "extended", unread: [] })
    expect(parsed.rules).toMatchObject([
      { action: "permit", source: "any", destination: "10.0.0.0/255.0.0.0" },
      { action: "deny", source: "any", destination: "any4" },
    ])
    expect(parseAcl("access-list 10 extended permit tcp any any eq 443").kind).toBe("extended")
  })

  const order = (text: string) => parseAcl(text).rules.map((r) => `${r.action} ${r.port}`)

  it("puts a line where its number does, as the device would", () => {
    const typed = `ip access-list extended OUTSIDE-IN
 10 permit tcp any host 192.0.2.10 eq 443
 20 permit ip any any
 15 deny tcp any any eq 23`
    const twice = typed.replace("\n 15", "\n!\nip access-list extended OUTSIDE-IN\n 15")
    for (const text of [typed, twice, typed.slice(typed.indexOf("\n"))]) {
      expect(parseAcl(text)).toMatchObject({ rest: "permit", reordered: true, unread: [] })
      expect(order(text)).toEqual(["permit 443", "deny 23"])
    }
    // a line without a number goes ten below the last one
    const global = `access-list 101 permit tcp any any eq 80
access-list 101 permit tcp any any eq 81
ip access-list extended 101
 15 deny tcp any any eq 82
 permit tcp any any eq 83
 25 deny tcp any any eq 84`
    expect(order(global)).toEqual(["permit 80", "deny 82", "permit 81", "deny 84", "permit 83"])
    const shown = `IPv6 access list V6
    permit tcp any any eq 22 (3 matches) sequence 20
    deny tcp any any eq 23 sequence 10`
    expect(order(shown)).toEqual(["deny 23", "permit 22"])
    expect(parseAcl("10 permit tcp any any 80\n20 deny udp any any 53").reordered).toBe(false)
  })

  it("inserts an asa line above the one that holds its place, remarks counted", () => {
    const line = "access-list OUT"
    const list = `${line} remark web
${line} extended permit tcp any any eq 80
${line} extended permit tcp any any eq 81`
    const insert = (at: number) =>
      order(`${list}\n${line} line ${at} extended deny tcp any any eq 82`)
    expect(insert(1)).toEqual(["deny 82", "permit 80", "permit 81"])
    expect(insert(3)).toEqual(["permit 80", "deny 82", "permit 81"])
    expect(insert(4)).toEqual(["permit 80", "permit 81", "deny 82"])
  })

  const unused = (text: string) =>
    parseAcl(text).unread.map(({ line, reason }) => `${line}: ${reason}`)

  it("refuses a number that is taken, but not to an object group written out", () => {
    const taken = (header: string) => `${header}
 10 permit tcp any any eq 80
 10 permit tcp any any eq 81
 20 deny ip any any`
    expect(order(taken("ip access-list extended A"))).toEqual(["permit 80"])
    expect(unused(taken("ip access-list extended A"))).toEqual([
      "3: Number 10 is taken by a line above, and Cisco IOS refuses a second one.",
    ])
    expect(parseAcl(taken("IP access list A"))).toMatchObject({ unread: [], reordered: false })
    expect(order(taken("IP access list A"))).toEqual(["permit 80", "permit 81"])
    // what ios does for ipv4 is no answer for a list of another kind
    const six = "ipv6 access-list A\n sequence 10 permit tcp any any\n sequence 10 deny udp any any"
    expect(unused(six)).toEqual([expect.stringContaining("Devices differ")])
  })

  it("ignores a line that a cisco list already has, wherever its number would put it", () => {
    const again = (header: string) => `${header}
 10 permit ip any any
 20 deny tcp any any eq telnet
 5 deny tcp any any eq 23`
    const second = "4: The list already has this line, and Cisco IOS ignores a second one."
    expect(order(again("ip access-list extended A"))).toEqual(["permit ", "deny telnet"])
    expect(unused(again("ip access-list extended A"))).toEqual([second])
    // nx-os takes the second, which is how a rule is moved there
    expect(order(again("ip access-list A"))).toEqual(["deny 23", "permit ", "deny telnet"])
    const asa =
      "access-list OUT extended permit ip any any\naccess-list OUT extended deny udp any any"
    expect(unused(`${asa}\naccess-list OUT line 1 extended deny udp any any`)).toEqual([
      second.replace("4:", "3:").replace("IOS", "ASA"),
    ])
    const remarked = `ip access-list extended A\n remark web\n 10 permit tcp any any eq 443`
    expect(checkRules(parseAcl(remarked).rules)[0].resolved?.comment).toBe("web")
  })

  it("carries out a line that takes another one out", () => {
    const list = `ip access-list extended A
 10 permit tcp any any eq 80
 20 deny tcp any any eq 23
 30 permit ip any any`
    const after = `\n no 20\n 20 deny tcp any any range 22 23`
    expect(parseAcl(list + after)).toMatchObject({ rest: "permit", unread: [] })
    expect(order(list + after)).toEqual(["permit 80", "deny 22-23"])
    expect(order(`${list}\n no deny tcp any any eq telnet`)).toEqual(["permit 80"])
    // the next line without a number goes below what is left
    expect(order(`${list}\n no 30\n permit udp any any\n 25 deny udp any any eq 1`)).toEqual([
      "permit 80",
      "deny 23",
      "deny 1",
      "permit ",
    ])
    expect(unused(`${list}\n no 40`)).toEqual([expect.stringMatching(/^5: .*was not read here/)])
    const asa = [80, 81, 82].map((at) => `access-list OUT extended permit tcp any any eq ${at}`)
    const move = `${asa.join("\n")}\nno ${asa[1]}\naccess-list OUT line 1 extended permit tcp any any eq 81`
    expect(order(move)).toEqual(["permit 81", "permit 80", "permit 82"])
    // ios takes the whole of a numbered list away, even when one line is named
    const old = "access-list 101 permit tcp any any eq 80\naccess-list 101 permit tcp any any eq 81"
    for (const no of ["no access-list 101", "no access-list 101 permit tcp any any eq 80"]) {
      const parsed = parseAcl(`${old}\n${no}\naccess-list 101 permit tcp any any eq 82`)
      expect(parsed.rules.map((r) => r.port)).toEqual(["82"])
      expect(parsed).toMatchObject({ name: "101", others: [], unread: [] })
    }
  })

  it("lists what it skipped with its line, and names other lists", () => {
    const parsed = parseAcl(`ip access-list extended A
 permit tcp any object-group WEB eq 443
 permit udp any any eq 53
ip access-list extended B
 permit ip any any`)
    expect(parsed.unread).toMatchObject([{ line: 2 }])
    expect(parsed.rules).toHaveLength(1)
    expect(parsed.others).toEqual(["B"])
  })

  it("reads the counters nx-os and eos print after a rule", () => {
    const nxos = parseAcl(`IP access list WEB
        statistics per-entry
        10 permit tcp any 10.1.1.0/24 eq 443 [match=120]
        20 deny ip any any log [match=9]`)
    expect(nxos).toMatchObject({ name: "WEB", rest: "deny-log", unread: [] })
    expect(nxos.rules).toHaveLength(1)
    const eos = parseAcl(`IP Access List WEB
        10 permit tcp any host 10.1.1.1 eq https [match 5, 0:01:10 ago]
        Total rules configured: 1
        Configured on Ingress: Ethernet1`)
    expect(eos).toMatchObject({ unread: [] })
    expect(eos.rules).toHaveLength(1)
  })

  it("reads asa show output, and never turns an inactive or unknown line into a rule", () => {
    const parsed = parseAcl(`access-list OUT; 5 elements; name hash: 0x1a2b
access-list OUT line 1 remark web servers
access-list OUT line 2 extended permit tcp any object-group WEB eq https (hitcnt=5) 0x1
  access-list OUT line 2 extended permit tcp any host 192.0.2.10 eq https (hitcnt=5) 0x2
access-list OUT line 3 extended permit tcp any any eq ssh log informational interval 300 (hitcnt=0) 0x3
access-list OUT line 4 extended permit udp any any eq radius-acct log disable
access-list OUT line 5 extended permit ip any any (hitcnt=0) (inactive) 0x5
access-list OUT ethertype permit bpdu`)
    expect(parsed.rules.map((r) => [r.port, r.log, r.comment])).toEqual([
      ["https", false, "web servers"],
      ["ssh", true, ""],
      ["1646", false, ""],
    ])
    expect(parsed.unread.map(({ line }) => line)).toEqual([7, 8])
  })

  it("keeps an ipv6 list ipv6, and joins it to its ipv4 twin without widening either", () => {
    const six = parseAcl(`ipv6 access-list V6
 permit icmp any any 135
 permit tcp any any eq 443
 deny ipv6 any any`)
    expect(six.rest).toBe("deny")
    expect(checkRules(six.rules).map(({ resolved }) => resolved?.family)).toEqual([6, 6])

    const both = parseAcl(
      build("cisco-nxos", "permit tcp any4 any4 22\npermit udp any6 any6 53").text
    )
    expect(both).toMatchObject({ name: "WEB-IN", rest: "deny", others: [], unread: [] })
    expect(both.rules[0]).toMatchObject({ source: "any4", port: "22" })
    expect(both.rules[1]).toMatchObject({ source: "any6", port: "53" })

    const mixed = parseAcl(`ip access-list extended A
 permit tcp any any eq 22
ipv6 access-list A
 permit ipv6 any any`)
    expect(mixed.rest).toBeNull()
    expect(mixed.rules.at(-1)).toMatchObject({ protocol: "ip", source: "any6" })
  })

  it("picks the applied list only when the paste holds it, and passes over other config", () => {
    const config = (applied: string) => `hostname EDGE
interface GigabitEthernet0/1
 ip address 192.0.2.1 255.255.255.0
 ip access-group ${applied} in
!
ip access-list extended A
 permit tcp any any eq 22
ip access-list standard B
 remark first
 remark second
 permit 10.0.0.0 0.0.0.255
router ospf 1
 network 10.0.0.0 0.0.0.255 area 0`
    expect(parseAcl(config("B"))).toMatchObject({
      name: "B",
      kind: "standard",
      direction: "in",
      rules: [{ comment: "first second" }],
      others: ["A"],
      unread: [],
    })
    expect(parseAcl(config("MISSING"))).toMatchObject({ name: "A", direction: null, unread: [] })
  })

  it("survives a trip through the link, half-typed values included", () => {
    const rules = [
      { ...rule(), source: "10.0.0.", port: "80,443", log: true, comment: "a; b" },
      { ...rule(), established: true },
    ]
    const strip = (list: typeof rules) => list.map((r) => ({ ...r, id: "" }))
    expect(strip(decodeRules(encodeRules(rules)))).toEqual(strip(rules))
    expect(decodeRules("allow tcp any 10.0.0.5 443")).toMatchObject([{ destination: "10.0.0.5" }])
  })

  it("loads rules saved by the previous version", () => {
    const [saved] = readSavedRules([
      {
        id: "1",
        action: "deny",
        protocol: "tcp",
        sourceNetwork: "10.0.0.0",
        sourceWildcard: "0.0.0.255",
        destNetwork: "any",
        destWildcard: "",
        destPortOperator: "gt",
        destPort: "1023",
        log: true,
        description: "old",
      },
    ])
    expect(saved).toMatchObject({
      action: "deny",
      source: "10.0.0.0 0.0.0.255",
      destination: "any",
      port: ">1023",
      log: true,
      comment: "old",
    })
    expect(readSavedRules("nonsense")).toEqual([])
  })
})

describe("review", () => {
  const review = (text: string, rest: Rest = "deny") =>
    reviewRules(resolve(text), rest).map(({ id, severity }) => `${severity} ${id}`)

  it("finds a rule another one hides", () => {
    expect(review("deny tcp any any\npermit tcp any 10.0.0.5 443")).toEqual(["broken shadow-2"])
  })

  it("separates a repeat from a conflict", () => {
    expect(review("permit tcp 10.0.0.0/8 any 443\npermit tcp 10.1.0.0/16 any 443")).toEqual([
      "improve repeat-2",
    ])
  })

  it("does not call a partial overlap hidden", () => {
    expect(review("deny tcp 10.0.0.0/24 any 80\npermit tcp 10.0.0.0/23 any 80")).toEqual([])
    expect(review("permit tcp 10.0.0.0/8 any established\npermit tcp 10.0.0.0/8 any 443")).toEqual(
      []
    )
  })

  it("warns about any to any, and admin ports open to anyone", () => {
    expect(review("permit ip any any")).toEqual(["risk open-1"])
    expect(review("permit tcp any 10.0.0.5 22")).toEqual(["risk admin-1"])
    expect(review("permit tcp any 10.0.0.5 443")).toEqual([])
  })

  it("names the family when a rule for anywhere covers only one", () => {
    const [open] = reviewRules(resolve("permit ip any4 any4\ndeny tcp any6 any6 22"), "deny")
    expect(open.title).toBe("Rule 1 permits all IPv4 traffic from anywhere to anywhere.")
    expect(open.why).toBe("Nothing below it can block an IPv4 packet.")
    const [admin] = reviewRules(resolve("permit tcp any6 any6 22"), "deny")
    expect(admin.title).toBe("Rule 1 opens SSH (22) to any IPv6 source.")
    const [hidden] = reviewRules(resolve("deny icmp any6 any6\npermit icmp any6 any6 8"), "deny")
    expect(hidden.evidence).toContain("deny icmp any6 to any6")
  })

  it("leaves out of a warning what a rule above denies", () => {
    const titles = (text: string) => reviewRules(resolve(text), "deny").map(({ title }) => title)
    const low = "allow tcp any any 1-1023"
    const rest = "Telnet (23), Windows RPC (135), NetBIOS (139) and SMB (445) to any source"
    expect(titles(`deny tcp any any 22\n${low}`)).toEqual([`Rule 2 opens ${rest}.`])
    // a rule for each family closes the port as well as one for both
    expect(titles(`deny tcp any4 any4 22\ndeny tcp any6 any6 22\n${low}`)).toEqual([
      `Rule 3 opens ${rest}.`,
    ])
    expect(titles("deny tcp any any 22,23\nallow tcp any any 22-25")).toEqual([])
    const but = ", except what a rule above it denies."
    expect(titles("deny ip any 192.0.2.10\nallow tcp any 192.0.2.10,192.0.2.11 22")).toEqual([
      `Rule 2 opens SSH (22) to any source${but}`,
    ])
    expect(titles("deny tcp any any 22,23,3389\nallow tcp any 192.0.2.0/24")).toEqual([
      `Rule 2 opens every TCP port on 192.0.2.0/24 to any source${but}`,
    ])
    expect(titles("deny tcp any any 23\npermit ip any any")).toEqual([
      `Rule 2 permits everything from anywhere to anywhere${but}`,
    ])
    expect(titles("deny udp any any 53\nallow tcp+udp any any 22")).toEqual([
      "Rule 2 opens SSH (22) to any source.",
    ])
  })

  it("speaks of the rules the config holds, and of the family it is for", () => {
    const titles = (id: string, text: string, options?: Options) =>
      reviewOnPlatform(platformById(id)!, specFor(id, text, options)).map(({ title }) => title)
    const telnet = "deny tcp any any 22\nallow tcp any any 22-23"
    expect(titles("cisco-ios", telnet)).toEqual(["Rule 2 opens Telnet (23) to any source."])
    // a deny that the config does not hold closes nothing
    expect(titles("aws-sg", telnet)).toEqual([
      "Rule 2 opens SSH (22) and Telnet (23) to any source.",
    ])
    const again = "allow tcp 10.0.0.0/8 any 22\ndeny tcp any any 22\nallow tcp any any 22"
    const never = "Rule 3 never matches: rule 2 denies all of it first."
    expect(titles("cisco-ios", again)).toEqual([never])
    expect(titles("windows-firewall", again)).toEqual(["Rule 3 opens SSH (22) to any source."])
    // aws leaves rule 3 out as well, so it opens nothing
    expect(titles("aws-sg", again)).toEqual([never])
    const gap =
      "allow tcp 10.0.5.0 0.255.0.255 192.0.2.10 443\nallow tcp 10.1.5.0/24 192.0.2.10 443"
    expect(titles("iptables", gap)).toEqual([expect.stringContaining("Rule 2 is never reached")])
    expect(titles("pf", gap)).toEqual([])
    // the last word on ipv6 is a deny, which no policy says
    const open = { rest: "permit" } as const
    const web = "allow tcp 10.0.0.0/8 any 443"
    const every = "is blocked: every rule permits, and so does the last line."
    expect(titles("fortinet-fortios", web, open)).toEqual([`No IPv4 traffic ${every}`])
    expect(titles("fortinet-fortios", `${web}\nallow tcp ::/0 any 443`, open)).toEqual([
      `Nothing ${every}`,
    ])
    expect(titles("azure-nsg", web, open)).toEqual([`Nothing ${every}`])
    expect(titles("cisco-ios", "deny tcp any any 23")).toEqual([
      "This list allows no IPv4 traffic: every rule denies, and so does the last line.",
    ])
  })

  it("does not call a machine's own outbound rules open to others", () => {
    const own = (id: string) => platformById(id)!.sendsOut === true
    expect(ACL_PLATFORMS.filter(({ id }) => own(id)).map(({ id }) => id)).toEqual([
      "mikrotik-routeros",
      "iptables",
      "nftables",
      "aws-sg",
      "azure-nsg",
      "windows-firewall",
    ])
    const rules = resolve("permit tcp any any 22\npermit tcp any 10.0.0.5")
    expect(reviewRules(rules, "deny")).toHaveLength(2)
    expect(reviewRules(rules, "deny", { outgoing: true })).toEqual([])
  })

  it("says when a list lets nothing through, unless a rule says so itself", () => {
    const block = "deny ip 192.168.50.0/24 any"
    for (const rest of ["deny", "deny-log"] as const) {
      expect(review(block, rest)).toEqual(["risk no-permit"])
    }
    expect(review(block, "permit")).toEqual([])
    expect(review(`${block}\npermit tcp any any 443`)).toEqual([])
    expect(review(`${block}\ndeny ip any any`)).toEqual([])
    expect(review("permit tcp any 10.0.0.5 443", "permit")).toEqual(["risk no-deny"])
    expect(reviewRules(resolve(block), "deny", { partial: true })).toEqual([])
    const [group] = reviewRules(resolve(block), "deny", { allowOnly: true })
    expect(group.why).toContain("can only allow")
  })

  it("compares wildcards with gaps by their bits", () => {
    const [even, one, odd] = resolve(
      "permit ip 10.0.0.0 0.0.0.254 any\npermit ip host 10.0.0.4 any\npermit ip host 10.0.0.5 any"
    )
    expect(covers(even, one)).toBe(true)
    expect(covers(even, odd)).toBe(false)
    expect(touches(even, odd)).toBe(false)
  })

  it("sees that two halves cover the whole", () => {
    expect(
      review("permit tcp 10.0.0.0/25,10.0.0.128/25 any 443\ndeny tcp 10.0.0.0/24 any 443")
    ).toEqual(["broken shadow-2"])
  })

  it("keeps up with a long list", () => {
    const rules = resolve(
      Array.from(
        { length: 2000 },
        (_, i) => `permit tcp 10.${i >> 8}.${i & 255}.0/24 any ${1000 + i}`
      ).join("\n")
    )
    const start = performance.now()
    expect(reviewRules(rules, "deny")).toEqual([])
    expect(performance.now() - start).toBeLessThan(1000)
  })
})

describe("testing a packet", () => {
  const verdict = (text: string, packet: string, rest: Rest = "deny") => {
    const parsed = parsePacket(packet)
    if (!parsed.ok) throw new Error(parsed.error)
    const { action, rule: matched } = testPacket(resolve(text), parsed.packet, rest)
    return `${action} ${matched?.number ?? "last"}`
  }
  const list = `permit tcp 10.0.0.0/8 192.0.2.10 443
deny tcp any 192.0.2.10
permit icmp any any echo
permit tcp any any established`

  it("stops at the first match", () => {
    expect(verdict(list, "tcp 10.1.2.3 192.0.2.10 443")).toBe("permit 1")
    expect(verdict(list, "tcp 10.1.2.3 192.0.2.10 22")).toBe("deny 2")
    expect(verdict(list, "icmp 10.1.2.3 192.0.2.10")).toBe("permit 3")
    expect(verdict(list, "icmp 10.1.2.3 192.0.2.10 echo-reply")).toBe("deny last")
    expect(verdict(list, "udp 10.1.2.3 192.0.2.99 53", "permit")).toBe("permit last")
  })

  it("lets established match replies only", () => {
    expect(verdict(list, "tcp 192.0.2.1 10.0.0.9 50000")).toBe("deny last")
    expect(verdict(list, "tcp 192.0.2.1 10.0.0.9 50000 established")).toBe("permit 4")
  })

  it("reads the usual spellings and says what is missing", () => {
    expect(parsePacket("10.0.0.1:50000 -> 192.0.2.10:443")).toMatchObject({
      ok: true,
      packet: { protocol: 6, sourcePort: 50000, port: 443 },
    })
    expect(parsePacket("tcp 10.0.0.1")).toMatchObject({ ok: false })
    expect(parsePacket("tcp 10.0.0.1 10.0.0.2")).toMatchObject({
      ok: false,
      error: "Add the destination port, such as 443.",
    })
    expect(parsePacket("tcp 10.0.0.1 2001:db8::1 443")).toMatchObject({ ok: false })
    expect(parsePacket("icmpv6 10.0.0.1 10.0.0.2")).toMatchObject({ ok: false })
    expect(parsePacket("icmpv6 2001:db8::1 2001:db8::2")).toMatchObject({ ok: true })
  })

  it("reads an icmp type and its code the way a rule does", () => {
    const icmp = (text: string) => {
      const read = parsePacket(text)
      return read.ok ? read.packet.icmp : read.error
    }
    const four = "icmp 10.1.2.3 192.0.2.10"
    for (const text of ["3 4", "3/4", "type 3 code 4", "unreachable 4", "packet-too-big"]) {
      expect(icmp(`${four} ${text}`)).toEqual({ type: 3, code: 4 })
    }
    expect(icmp("icmp 2001:db8::1 2001:db8::2 unreachable 4")).toEqual({ type: 1, code: 4 })
    expect(icmp(four)).toEqual({ type: 8, code: 0 })
    expect(icmp(`${four} 3 4 5`)).toMatch(/"5" does not fit/)
    expect(icmp(`${four} 3 400`)).toMatch(/0 to 255/)
    expect(icmp(`${four} port-unreachable 4`)).toMatch(/already says the code/)
    // a name reads the same with spaces, and a reply is never the request
    const reply = { type: 0, code: 0 }
    for (const text of ["echo reply", "ping reply", "echo-reply", "established", "reply"]) {
      expect(icmp(`${four} ${text}`)).toEqual(reply)
      expect(verdict("allow icmp any any echo-reply", `${four} ${text}`)).toBe("permit 1")
    }
    expect(icmp(`${four} echo request`)).toEqual({ type: 8, code: 0 })
    expect(icmp(`${four} port unreachable`)).toEqual({ type: 3, code: 3 })
    expect(icmp("icmp 2001:db8::1 2001:db8::2 time exceeded")).toEqual({ type: 3, code: 0 })
    expect(parsePacket("udp 10.0.0.1 10.0.0.2 echo reply")).toMatchObject({
      packet: { port: 7, established: true },
    })
    expect(verdict("permit icmp any any 3 4", `${four} 3 4`)).toBe("permit 1")
    expect(verdict("permit icmp any any echo", `${four} 8 0`)).toBe("permit 1")
  })

  const answer = (id: string, text: string, packet: string, options: Options = {}) => {
    const parsed = parsePacket(packet)
    if (!parsed.ok) throw new Error(parsed.error)
    return testOnPlatform(platformById(id)!, specFor(id, text, options), parsed.packet)
  }
  const ask = (...args: Parameters<typeof answer>) => {
    const { action, rule: matched, because } = answer(...args)
    return `${action}: ${because ?? matched?.number ?? "last"}`
  }
  const said = (...args: Parameters<typeof answer>) =>
    [ask(...args), ...(answer(...args).asides ?? [])].join(" ")

  it("gives the answer of the config when a rule is left out of it", () => {
    const open = { rest: "permit" } as const
    const out = "Rule 1 matches this packet, but is not in this config."
    expect(said("aws-sg", "deny tcp any any 25", "tcp 10.0.0.1 192.0.2.10 25", open)).toBe(
      `permit: last ${out}`
    )
    const web = "tcp 198.51.100.7 192.0.2.10 443"
    const standard = { kind: "standard", name: "10" } as const
    const list = "permit tcp any 192.0.2.10 443\npermit ip 10.0.0.0/8 any"
    expect(said("cisco-ios", list, web, standard)).toBe(`deny: last ${out}`)
    expect(said("cisco-ios", list, "tcp 10.0.0.7 192.0.2.10 443", standard)).toBe(
      `permit: 2 ${out}`
    )
    expect(said("cisco-ios", list, web)).toBe("permit: 1")
    expect(said("azure-nsg", "permit gre any any", "gre 10.0.0.1 10.0.0.2")).toBe(
      `deny: last ${out}`
    )
    // rule 2 has no line either, as the list never reaches it
    const three = "deny tcp any any 22\npermit tcp 10.0.0.0/8 any 22\npermit tcp 192.168.0.0/16 any"
    expect(said("aws-sg", three, "tcp 10.1.1.1 192.0.2.10 22")).toBe(
      "deny: last Rules 1, 2 match this packet, but are not in this config."
    )
    const all = "deny ip 0.0.0.0/0 any\npermit tcp any any 443"
    expect(said("aws-sg", all, web, open)).toBe(`permit: 2 ${out}`)
    expect(said("aws-sg", all, "tcp 10.1.1.1 192.0.2.10 22", open)).toBe(
      "deny: 1 Rule 1 has no line of its own, but because of it the last line leaves out IPv4."
    )
    // the group denies this by itself, whatever the rule says
    const six = "deny ipv6 any any\nallow tcp any any 443"
    expect(said("aws-sg", six, "tcp 2001:db8::1 2001:db8::2 80")).toBe(`deny: last ${out}`)
    expect(said("aws-sg", six, "tcp 2001:db8::1 2001:db8::2 443")).toBe(`permit: 2 ${out}`)
    expect(
      said(
        "windows-firewall",
        "permit tcp 10.0.0.0/8 any 3389\ndeny tcp any any 3389",
        "tcp 192.168.1.1 192.0.2.10 3389",
        open
      )
    ).toMatch(/^deny: 2 .*no config yet/)
  })

  it("agrees with what the notes say an nsg and windows leave alone", () => {
    const six = "icmp 2001:db8::1 2001:db8::2"
    for (const list of ["permit icmp any any", "deny ip any any"]) {
      expect(ask("azure-nsg", list, six)).toBe("null: an NSG cannot filter ICMP for IPv6.")
    }
    const router = "icmp fe80::1 ff02::1 router-advertisement"
    const dhcp = "udp 192.168.1.1:67 192.168.1.20 68"
    const past = "Rule 1 matches this packet, but this config lets it past that rule."
    for (const [list, packet, stopped] of [
      ["deny icmp any any", router, six],
      ["deny udp any any", dhcp, "udp 192.168.1.1:67 192.168.1.20 69"],
    ]) {
      const open = { rest: "permit" } as const
      expect(said("windows-firewall", list, packet, open)).toContain(`permit: last ${past}`)
      expect(said("windows-firewall", list, stopped, open)).toBe("deny: 1")
      expect(said("windows-firewall", list, packet)).toMatch(
        /^deny: last Rule 1 matches this packet.* An allow rule that is already on this computer/
      )
    }
    // the default block is that rule here, and it gives way to the allow rules on the machine
    expect(said("windows-firewall", "deny ip any any", dhcp, { rest: "permit" })).toBe(
      "deny: 1 An allow rule that is already on this computer can still let it in."
    )
  })

  it("says which traffic a cloud or a host config never filters", () => {
    const web = "allow tcp any any 443"
    const out = { direction: "out" } as const
    for (const packet of [
      "udp 10.0.0.5 169.254.169.253 53",
      "tcp 10.0.0.5 169.254.169.254 80",
      "udp fd00:ec2::123 2001:db8::5 50000",
      "udp 2001:db8::5 fd00:0ec2::0253 53",
    ]) {
      expect(ask("aws-sg", web, packet, out)).toMatch(
        /^null: a security group does not filter traffic to or from (?:the )?(?:Amazon|instance)/
      )
    }
    expect(ask("aws-sg", web, "udp 10.0.0.5 169.254.1.1 53", out)).toBe("deny: last")
    expect(ask("azure-nsg", web, "udp 10.0.0.5 168.63.129.16 53", out)).toMatch(
      /^null: by default an NSG does not filter traffic to 168\.63\.129\.16/
    )
    // a health probe comes from there, and the rules can stop it
    expect(ask("azure-nsg", web, "tcp 168.63.129.16 10.0.0.5 80")).toBe("deny: last")
    // the server is the cloud's, so a request that comes in is for one of your own
    for (const id of ["aws-sg", "azure-nsg"]) {
      for (const packet of ["udp 0.0.0.0:68 255.255.255.255 67", "udp 10.0.0.5 10.0.0.1 67"]) {
        expect(ask(id, web, packet, out)).toMatch(/^null: .*does not filter .*DHCP\.$/)
        expect(ask(id, web, packet)).toBe("deny: last")
      }
      expect(ask(id, web, "udp 10.0.0.1:67 10.0.0.5 68")).toMatch(/^null/)
      expect(ask(id, web, "udp 10.9.0.1:67 10.0.0.5 67", out)).toBe("deny: last")
    }
    const own = "tcp 127.0.0.1 127.0.0.1 5432"
    for (const id of ["iptables", "nftables", "pf"]) {
      expect(ask(id, web, own, { direction: "in" })).toMatch(/^null: this config does not touch/)
      expect(ask(id, web, own.replaceAll("127.0.0.1", "::1"), { direction: "in" })).toMatch(/^null/)
    }
    expect(ask("iptables", web, own, { direction: "in", iface: "lo" })).toBe("deny: last")
    // from elsewhere the address is spoofed, and a rule against that is there to be tested
    const bogon = "deny ip 127.0.0.0/8 any\nallow ip any any"
    for (const id of ["iptables", "nftables", "pf"]) {
      const spoofed = "tcp 127.0.0.1 192.0.2.10 80"
      expect(ask(id, bogon, spoofed, { direction: "in", iface: "eth0" })).toBe("deny: 1")
      expect(ask(id, bogon, "tcp 198.51.100.7 127.0.0.1 22", { direction: "in" })).toBe("permit: 2")
    }
    expect(ask("nftables", bogon, own, { direction: "forward" })).toBe("deny: 1")
    expect(ask("cisco-ios", web, own)).toBe("deny: last")
  })

  it("lets an asa reply through by itself for tcp, udp and sctp only", () => {
    const web = "allow tcp any 192.0.2.10 443"
    const reply = (protocol: string) => said("cisco-asa", web, `${protocol} established`)
    for (const protocol of ["tcp 8.8.8.8:443 192.0.2.5 50000", "udp 8.8.8.8:53 192.0.2.5 50000"]) {
      expect(reply(protocol)).toMatch(/^permit: ASA lets replies through/)
    }
    expect(reply("sctp 8.8.8.8 192.0.2.5")).toMatch(/^permit: ASA/)
    for (const message of ["", " echo-reply"]) {
      expect(reply(`icmp 8.8.8.8 192.0.2.5${message}`)).toBe(
        "deny: last ASA lets a ping reply through without a rule only when ICMP inspection is turned on."
      )
    }
    expect(reply("gre 1.1.1.1 192.0.2.5")).toBe(
      "deny: last ASA lets replies through without a rule for TCP, UDP and SCTP only."
    )
    const ping = "icmp 8.8.8.8 192.0.2.5 echo-reply established"
    expect(said("cisco-asa", "allow icmp any any echo-reply", ping)).toBe("permit: 1")
    expect(ask("paloalto-panos", web, ping)).toMatch(/^permit: PAN-OS/)
  })

  it("gives the answer of the platform for a reply, and for a family its config leaves out", () => {
    const web = "permit tcp any 192.0.2.10 443"
    const reply = "tcp 203.0.113.5 443 192.0.2.10 50000 established"
    const stateless = ACL_PLATFORMS.filter((platform) => !platform.stateful)
    expect(stateless.map(({ id }) => id)).toEqual([
      "cisco-ios",
      "cisco-nxos",
      "arista-eos",
      "juniper-junos",
    ])
    for (const { id, stateful } of ACL_PLATFORMS) {
      expect(ask(id, web, reply)).toBe(
        stateful
          ? `permit: ${stateful} lets replies through for every connection it allowed.`
          : "deny: last"
      )
      const ping = ["echo reply", "ping reply", "echo-reply", "reply", "0"].map((message) =>
        ask(id, web, `icmp 8.8.8.8 192.0.2.10 ${message}`)
      )
      expect(new Set(ping)).toEqual(
        new Set([stateful && id !== "cisco-asa" ? ping[0] : "deny: last"])
      )
      expect(ping[0].startsWith("permit")).toBe(!!stateful && id !== "cisco-asa")
      // the config says the same about a rule written for replies
      const [note] = build(
        id,
        "permit tcp any any established\npermit tcp any any 443"
      ).notes.filter((line) => line.includes("is not written"))
      expect(note?.includes(`${stateful} already lets replies through`) ?? false).toBe(!!stateful)
    }

    const telnet = "tcp 2001:db8::1 2001:db8::2 23"
    const open = { rest: "permit" } as const
    // a security group cannot hold these denies
    for (const { id, otherFamily } of ACL_PLATFORMS.filter((platform) => !platform.allowOnly)) {
      expect(ask(id, "deny tcp any any 23", telnet, open)).toMatch(
        otherFamily === "passes"
          ? /^permit: this config covers IPv4 only and IPv6 traffic passes/
          : otherFamily === "denied"
            ? /^deny: this config covers IPv4 only and FortiOS denies IPv6/
            : /^deny: 1$/
      )
      expect(ask(id, "deny tcp ::/0 any 23", telnet, open)).toBe("deny: 1")
    }
    // the discovery lines go in above the deny that would drop them, and no rule writes them
    const solicit = "icmp fe80::1 2001:db8::5 nd-ns"
    const six = "permit tcp any 2001:db8::5 443\ndeny icmp any any"
    for (const { id, discovery } of ACL_PLATFORMS) {
      const found = ask(id, six, solicit, { direction: "in" })
      const typed = ask(id, `deny icmp any any nd-ns\n${six}`, solicit, { direction: "in" })
      if (id === "azure-nsg") {
        expect([found, typed].every((text) => text.startsWith("null"))).toBe(true)
        continue
      }
      if (discovery) expect(found).toMatch(/^permit: this config lets IPv6 neighbour discovery/)
      else expect(found).toBe(id === "windows-firewall" ? "deny: last" : "deny: 2")
      expect(typed).toBe("deny: 1")
    }
    expect(ask("cisco-ios", six, "icmp fe80::1 2001:db8::5 router-advertisement")).toBe("deny: 2")
    expect(ask("cisco-ios", "permit ip any any", telnet, { kind: "standard" })).toMatch(
      /^permit: this/
    )
  })
})

const MIXED = `permit tcp 10.0.0.0/8 192.0.2.10 80,443 log # web
deny udp 10.1.0.0/16 any 53
permit icmp 10.0.0.0/8 any echo`

describe("cisco ios", () => {
  it("writes a named extended list with wildcards and sequence numbers", () => {
    expect(rows("cisco-ios", MIXED)).toEqual([
      "ip access-list extended WEB-IN",
      " remark web",
      " 10 permit tcp 10.0.0.0 0.255.255.255 host 192.0.2.10 eq 80 log",
      " 20 permit tcp 10.0.0.0 0.255.255.255 host 192.0.2.10 eq 443 log",
      " 30 deny udp 10.1.0.0 0.0.255.255 any eq 53",
      " 40 permit icmp 10.0.0.0 0.255.255.255 any 8",
      " 50 deny ip any any",
      "exit",
    ])
    expect(build("cisco-ios", MIXED).apply).toBe(
      "interface GigabitEthernet0/1\n ip access-group WEB-IN in\n"
    )
  })

  it("writes numbered lists in the global form", () => {
    expect(rows("cisco-ios", "permit tcp any 192.0.2.10 >1023 # high", { name: "101" })).toEqual([
      "access-list 101 remark high",
      "access-list 101 permit tcp any host 192.0.2.10 gt 1023",
      "access-list 101 deny ip any any",
    ])
  })

  it("writes a standard list from sources alone and refuses the rest", () => {
    const options = { kind: "standard", name: "MGMT" } as const
    expect(rows("cisco-ios", "permit 10.0.0.0/24\ndeny 10.0.1.5", options)).toEqual([
      "ip access-list standard MGMT",
      " 10 permit 10.0.0.0 0.0.0.255",
      " 20 deny host 10.0.1.5",
      " 30 deny any",
      "exit",
    ])
    const refused = build("cisco-ios", "permit tcp 10.0.0.0/24 any 22", options)
    expect(refused.problems).toMatchObject([{ number: 1 }])
    expect(refused.text).not.toContain("10.0.0.0")
  })

  it("checks a number against the kind of list", () => {
    const ios = platformById("cisco-ios")!
    expect(ios.nameError("10", "standard")).toBeNull()
    expect(ios.nameError("10", "extended")).toMatch(/standard ACL number/)
    expect(ios.nameError("101", "extended")).toBeNull()
    expect(ios.nameError("900", "extended")).toMatch(/100-199 or 2000-2699/)
    expect(ios.nameError("WEB IN", "extended")).toBeTruthy()
  })

  it("keeps neq, lt and gapped wildcards exact", () => {
    expect(
      rows(
        "cisco-ios",
        "permit tcp any neq 25 any lt 1024\npermit ip 10.0.0.1 0.0.255.0 any"
      ).slice(1, 3)
    ).toEqual([" 10 permit tcp any neq 25 any lt 1024", " 20 permit ip 10.0.0.1 0.0.255.0 any"])
  })

  it("puts ipv6 in a list of its own and keeps neighbour discovery alive", () => {
    const output = rows("cisco-ios", "permit tcp 2001:db8::/32 2001:db8::5 443")
    expect(output).toEqual([
      "ipv6 access-list WEB-IN",
      " permit tcp 2001:db8::/32 host 2001:db8::5 eq 443",
      " permit icmp any any nd-na",
      " permit icmp any any nd-ns",
      " deny ipv6 any any",
      "exit",
    ])
  })

  it("numbers the protocols an ipv6 list has no word for", () => {
    const list =
      "permit ospf ::/0 any\npermit gre ::/0 any\npermit esp ::/0 any\npermit pim ::/0 any"
    const words = (id: string) =>
      rows(id, list).flatMap((line) => /permit (\S+) any any$/.exec(line)?.[1] ?? [])
    expect(words("cisco-ios").slice(0, 4)).toEqual(["89", "47", "esp", "103"])
    expect(words("cisco-nxos").slice(0, 4)).toEqual(["89", "47", "esp", "103"])
    expect(words("arista-eos").slice(0, 4)).toEqual(["ospf", "47", "50", "103"])
    expect(build("cisco-ios", "permit ospf any any").text).toContain("permit ospf any any")
  })

  it.each(["cisco-ios", "cisco-nxos", "arista-eos"])(
    "never gives %s one name for a list of each family",
    (id) => {
      const { text, apply } = build(
        id,
        "permit tcp any 10.0.0.5 443\npermit tcp any 2001:db8::5 443"
      )
      const headers = text.split("\n").filter((line) => /access-list/.test(line))
      expect(headers[0]).toMatch(/^ip access-list (extended )?WEB-IN$/)
      expect(headers[1]).toBe("ipv6 access-list WEB-IN-V6")
      expect(apply).toContain("WEB-IN-V6 in")
    }
  )
})

describe("nx-os, eos and asa", () => {
  it("numbers every nx-os line and writes prefixes", () => {
    expect(rows("cisco-nxos", MIXED)).toEqual([
      "ip access-list WEB-IN",
      "  10 remark web",
      "  20 permit tcp 10.0.0.0/8 192.0.2.10/32 eq 80 log",
      "  30 permit tcp 10.0.0.0/8 192.0.2.10/32 eq 443 log",
      "  40 deny udp 10.1.0.0/16 any eq 53",
      "  50 permit icmp 10.0.0.0/8 any 8",
      "  60 deny ip any any",
      "exit",
    ])
  })

  it("writes eos extended and standard lists", () => {
    expect(rows("arista-eos", MIXED).slice(0, 4)).toEqual([
      "ip access-list WEB-IN",
      "   10 remark web",
      "   20 permit tcp 10.0.0.0/8 host 192.0.2.10 eq 80 log",
      "   30 permit tcp 10.0.0.0/8 host 192.0.2.10 eq 443 log",
    ])
    expect(rows("arista-eos", "permit 10.0.0.0/24", { kind: "standard" })).toEqual([
      "ip access-list standard WEB-IN",
      "   10 permit 10.0.0.0/24",
      "   20 deny any",
      "exit",
    ])
  })

  it("gives asa subnet masks, and leaves replies to its state table", () => {
    const output = build("cisco-asa", `${MIXED}\npermit tcp any any established`)
    expect(output.text.trimEnd().split("\n")).toEqual([
      "access-list WEB-IN remark web",
      "access-list WEB-IN extended permit tcp 10.0.0.0 255.0.0.0 host 192.0.2.10 eq 80 log",
      "access-list WEB-IN extended permit tcp 10.0.0.0 255.0.0.0 host 192.0.2.10 eq 443 log",
      "access-list WEB-IN extended deny udp 10.1.0.0 255.255.0.0 any4 eq 53",
      "access-list WEB-IN extended permit icmp 10.0.0.0 255.0.0.0 any4 8",
      "access-list WEB-IN extended deny ip any any",
    ])
    expect(output.apply).toBe("access-group WEB-IN in interface outside\n")
    expect(output.notes[0]).toMatch(/Rule 4 is not written/)
    expect(build("cisco-asa", "deny tcp any any established").problems).toHaveLength(1)
  })
})

describe("junos", () => {
  it("writes one term per rule with a last term", () => {
    const from = "set firewall family inet filter WEB-IN term"
    expect(rows("juniper-junos", MIXED)).toEqual([
      `${from} rule-1 from source-address 10.0.0.0/8`,
      `${from} rule-1 from destination-address 192.0.2.10/32`,
      `${from} rule-1 from protocol tcp`,
      `${from} rule-1 from destination-port 80`,
      `${from} rule-1 from destination-port 443`,
      `${from} rule-1 then log`,
      `${from} rule-1 then accept`,
      `${from} rule-2 from source-address 10.1.0.0/16`,
      `${from} rule-2 from protocol udp`,
      `${from} rule-2 from destination-port 53`,
      `${from} rule-2 then discard`,
      `${from} rule-3 from source-address 10.0.0.0/8`,
      `${from} rule-3 from protocol icmp`,
      `${from} rule-3 from icmp-type 8`,
      `${from} rule-3 then accept`,
      `${from} last then discard`,
      "edit firewall family inet filter WEB-IN",
      'annotate term rule-1 "web"',
      "top",
    ])
    expect(build("juniper-junos", MIXED, { iface: "xe-0/0/1.20" }).apply).toContain(
      "set interfaces xe-0/0/1 unit 20 family inet filter input WEB-IN"
    )
  })

  it("splits icmp types that carry codes, so codes do not mix", () => {
    const output = rows("juniper-junos", "permit icmp 10.0.0.0/8 any 3/4,11/0")
    expect(output).toContain(
      "set firewall family inet filter WEB-IN term rule-1-1 from icmp-code 4"
    )
    expect(output).toContain(
      "set firewall family inet filter WEB-IN term rule-1-2 from icmp-type 11"
    )
  })

  it("uses the except form, and next-header for ipv6", () => {
    expect(build("juniper-junos", "permit tcp 10.0.0.0/8 any neq 25").text).toContain(
      "from destination-port-except 25"
    )
    const v6 = build("juniper-junos", "permit tcp 2001:db8::/32 any 443").text
    expect(v6).toContain("family inet6 filter WEB-IN term rule-1 from next-header tcp")
    expect(v6).toContain("term neighbor-discovery from icmp-type 135")
  })
})

describe("pan-os and fortios", () => {
  it("defines pan-os services before the rules that use them", () => {
    expect(rows("paloalto-panos", MIXED, { iface: "untrust" })).toEqual([
      "set service WEB-IN-1-tcp protocol tcp port 80,443",
      "set service WEB-IN-2-udp protocol udp port 53",
      'set rulebase security rules WEB-IN-1 from untrust to any source 10.0.0.0/8 destination 192.0.2.10/32 application any service WEB-IN-1-tcp action allow log-end yes description "web"',
      "set rulebase security rules WEB-IN-2 from untrust to any source 10.1.0.0/16 destination any application any service WEB-IN-2-udp action deny log-end no",
      "set rulebase security rules WEB-IN-3 from untrust to any source 10.0.0.0/8 destination any application ping service any action allow log-end no",
      "set rulebase security rules WEB-IN-last from untrust to any source any destination any application any service any action deny log-end no",
    ])
  })

  it("gives an icmp type its own pan-os application, never ping", () => {
    const output = build("paloalto-panos", "permit icmp 10.0.0.0/8 any 3/4").text
    expect(output).toContain("default ident-by-icmp-type type 3 code 4")
    expect(output).toContain("application icmp-3-4 ")
    expect(output).not.toContain("ping")
  })

  it("writes fortios objects, services and policies", () => {
    const output = build("fortinet-fortios", "permit tcp 10.0.0.0/8 >1023 any 443 log", {
      iface: "wan1",
    })
    expect(output.text).toBe(`config firewall address
    edit "net-10.0.0.0_8"
        set subnet 10.0.0.0 255.0.0.0
    next
end
config firewall service custom
    edit "WEB-IN-1"
        set tcp-portrange 443:1024-65535
    next
end
config firewall policy
    edit 0
        set name "WEB-IN-1"
        set srcintf "wan1"
        set dstintf "any"
        set action accept
        set srcaddr "net-10.0.0.0_8"
        set dstaddr "all"
        set schedule "always"
        set service "WEB-IN-1"
        set logtraffic all
    next
end
`)
    expect(output.notes.join(" ")).toMatch(/implicit deny/)
    expect(platformById("fortinet-fortios")!.nameError("A".repeat(31), "extended")).toBeTruthy()
  })
})

describe("linux and bsd", () => {
  it("keeps iptables rules in a chain of their own", () => {
    expect(rows("iptables", MIXED, { rest: "deny-log" })).toEqual([
      "iptables -N WEB-IN",
      "iptables -A WEB-IN -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT",
      "iptables -A WEB-IN -p tcp -s 10.0.0.0/8 -d 192.0.2.10/32 -m multiport --dports 80,443 -j LOG --log-prefix 'WEB-IN-1: '",
      "iptables -A WEB-IN -p tcp -s 10.0.0.0/8 -d 192.0.2.10/32 -m multiport --dports 80,443 -m comment --comment 'web' -j ACCEPT",
      "iptables -A WEB-IN -p udp -s 10.1.0.0/16 --dport 53 -j DROP",
      "iptables -A WEB-IN -p icmp -s 10.0.0.0/8 --icmp-type 8 -j ACCEPT",
      "iptables -A WEB-IN -j LOG --log-prefix 'WEB-IN-last: '",
      "iptables -A WEB-IN -j DROP",
    ])
    expect(build("iptables", MIXED).apply).toBe("iptables -I INPUT 1 ! -i lo -j WEB-IN\n")
    expect(build("iptables", MIXED, { iface: "eth0", direction: "out" }).apply).toBe(
      "iptables -I OUTPUT 1 -o eth0 -j WEB-IN\n"
    )
  })

  it("splits a multiport match at fifteen ports", () => {
    const ports = Array.from({ length: 20 }, (_, i) => 1000 + i * 2).join(",")
    const output = rows("iptables", `permit tcp any any ${ports}`)
    const lists = output.flatMap((line) => /--dports (\S+)/.exec(line)?.[1].split(",") ?? [])
    expect(output.filter((line) => line.includes("multiport"))).toHaveLength(2)
    expect(lists).toHaveLength(20)
  })

  it("refuses a chain name iptables already has, which would change a live chain", () => {
    const { nameError } = platformById("iptables")!
    for (const name of ["INPUT", "OUTPUT", "FORWARD", "DROP", "ACCEPT", "LOG", "TEE"]) {
      expect(nameError(name, "extended")).toMatch(/has its own/)
    }
    for (const name of ["WEB-IN", "INPUT-WEB", "input"]) {
      expect(nameError(name, "extended")).toBeNull()
    }
    expect(build("iptables", "permit tcp any any 443").notes.join(" ")).toContain(
      "If WEB-IN already exists"
    )
  })

  it("keeps an nftables comment to the 128 bytes nft takes, on a whole character", () => {
    const comment = (text: string) =>
      /comment "([^"]*)"/.exec(build("nftables", `permit tcp any any 443 # ${text}`).text)![1]
    const bytes = (text: string) => new TextEncoder().encode(text).length
    expect(comment("a".repeat(300))).toBe("a".repeat(128))
    expect(comment("\u0434".repeat(100))).toBe("\u0434".repeat(64))
    expect(comment(`a${"\u{1f600}".repeat(40)}`)).toBe(`a${"\u{1f600}".repeat(31)}`)
    expect(bytes(comment(`"\\${"\u65e5".repeat(60)}`))).toBeLessThanOrEqual(128)
  })

  it("keeps iptables log prefixes inside the kernel's 29 characters", () => {
    const output = build("iptables", "permit tcp any any 443 log", { name: "A".repeat(28) }).text
    expect(/--log-prefix '([^']*)'/.exec(output)![1].length).toBeLessThanOrEqual(29)
  })

  it("writes an nftables table that replaces itself", () => {
    expect(rows("nftables", MIXED, { iface: "eth0" })).toEqual([
      "table inet acl_web_in",
      "delete table inet acl_web_in",
      "table inet acl_web_in {",
      "    chain acl {",
      "        ct state established,related accept",
      '        ip saddr 10.0.0.0/8 ip daddr 192.0.2.10/32 tcp dport { 80, 443 } log prefix "WEB-IN-1: " accept comment "web"',
      "        ip saddr 10.1.0.0/16 udp dport 53 drop",
      "        ip saddr 10.0.0.0/8 icmp type 8 accept",
      "        icmpv6 type { nd-router-solicit, nd-router-advert, nd-neighbor-solicit, nd-neighbor-advert } accept",
      "        drop",
      "    }",
      "",
      "    chain input {",
      "        type filter hook input priority 0; policy accept;",
      '        iifname "eth0" jump acl',
      "    }",
      "}",
    ])
  })

  it.each([
    ["cisco-ios", / nd-ns$/, /^deny icmp any any$/],
    ["cisco-nxos", / nd-ns$/, / deny icmp any any$/],
    ["arista-eos", / neighbor-solicitation$/, / deny icmpv6 any any$/],
    ["juniper-junos", / icmp-type 135$/, /rule-2 then discard$/],
    ["mikrotik-routeros", /icmp-options=135/, /action=drop protocol=icmpv6$/],
    ["iptables", /--icmpv6-type 135 -j ACCEPT$/, /-p ipv6-icmp -j DROP$/],
    ["nftables", /nd-neighbor-solicit/, /ipv6-icmp } drop$/],
    ["pf", /icmp6-type { 133, 134, 135, 136 }$/, /^block .* icmp6 from any to any$/],
  ])("%s lets neighbour discovery through above a deny that would drop it", (id, permit, deny) => {
    for (const rest of ["deny", "permit"] as const) {
      const options = { rest, direction: "in" } as const
      const list = "permit tcp any 2001:db8::5 443\ndeny icmp any any"
      const output = build(id, list, options)
      // the rule for both families is in the ipv4 list too, which comes first
      const at = (match: RegExp) =>
        output.text.split("\n").findLastIndex((line) => match.test(line.trim()))
      expect(at(permit)).toBeGreaterThan(-1)
      expect(at(permit)).toBeLessThan(at(deny))
      expect(output.notes.join(" ")).toContain("above rule 2")
      // one line written out, or a network denied whole, is taken at its word
      for (const other of [
        "deny icmp any any nd-ns",
        "deny ip 2001:db8:bad::/48 any",
        "deny ip 2001:db8:bad::/48 any\npermit ip any any",
        "deny ip 2001:db8:1::66 any\npermit tcp 2001:db8:1::/64 any 22",
      ]) {
        expect(build(id, other, options).notes.join(" ")).not.toContain("neighbour discovery")
      }
      // the link itself, and a network the list lets in, both need it
      for (const near of [
        "permit tcp any 2001:db8::5 443\ndeny ip fe80::/10 any",
        "permit tcp 2001:db8:1::/64 any 22\ndeny icmp 2001:db8:1::/64 any",
        "permit tcp any 2001:db8::5 443\ndeny icmp 2001:db8:1::/64 any",
      ]) {
        expect(build(id, near, options).notes.join(" ")).toContain("above rule 2")
      }
      // two rules that never meet mean the same in either order
      const reversed = "deny icmp 2001:db8:1::/64 any\npermit tcp 2001:db8:1::/64 any 22"
      expect(build(id, reversed, options).notes.join(" ")).toContain("above rule 1")
      // the last line can be what lets the network in
      const alone = build(id, "deny icmp 2001:db8:1::/64 any", options).notes.join(" ")
      expect(alone.includes("above rule 1")).toBe(rest === "permit")
    }
  })

  it("matches ah for ipv6 with the module, as ip6tables never sees it as a protocol", () => {
    expect(rows("iptables", "permit ah 10.0.0.0/8 any\npermit ah ::/0 any")).toEqual(
      expect.arrayContaining([
        "iptables -A WEB-IN -p ah -s 10.0.0.0/8 -j ACCEPT",
        "ip6tables -A WEB-IN -m ah -j ACCEPT",
      ])
    )
  })

  it("drops a prefix inside another, which nftables calls a conflict", () => {
    expect(build("nftables", "permit tcp 10.0.0.0/8,10.1.0.0/16 any 22").text).toContain(
      "ip saddr 10.0.0.0/8 tcp dport 22 accept"
    )
  })

  it("writes pf rules that stop at the first match", () => {
    expect(rows("pf", "permit tcp any any 443", { direction: "out" })[0]).toBe(
      "pass in on ! lo0 all"
    )
    expect(rows("pf", MIXED, { iface: "em0", rest: "deny-log" })).toEqual([
      "pass out on em0 all",
      "# web",
      "pass in log quick on em0 inet proto tcp from 10.0.0.0/8 to 192.0.2.10/32 port { 80, 443 }",
      "block in quick on em0 inet proto udp from 10.1.0.0/16 to any port 53",
      "pass in quick on em0 inet proto icmp from 10.0.0.0/8 to any icmp-type 8",
      "pass in quick on em0 inet6 proto icmp6 from any to any icmp6-type { 133, 134, 135, 136 }",
      "block in log quick on em0 all",
    ])
  })

  it("writes routeros filters, with an address list where there are several", () => {
    expect(
      rows(
        "mikrotik-routeros",
        "permit tcp 10.0.0.0/24,10.0.5.0/24 any 80,443\npermit icmp 10.0.0.0/8 any 8"
      )
    ).toEqual([
      "/ip firewall address-list",
      "add list=WEB-IN-1-src address=10.0.0.0/24",
      "add list=WEB-IN-1-src address=10.0.5.0/24",
      "/ip firewall filter",
      "add chain=forward action=accept connection-state=established,related",
      "add chain=forward action=accept src-address-list=WEB-IN-1-src protocol=tcp dst-port=80,443",
      "add chain=forward action=accept src-address=10.0.0.0/8 protocol=icmp icmp-options=8:0-255",
      "add chain=forward action=drop",
    ])
  })
})

describe("clouds and windows", () => {
  it("writes security group permissions the cli accepts", () => {
    const output = build("aws-sg", "permit tcp 10.0.0.0/8 any 443 # web\npermit icmp any any echo")
    expect(JSON.parse(output.text)).toEqual([
      {
        IpProtocol: "tcp",
        FromPort: 443,
        ToPort: 443,
        IpRanges: [{ CidrIp: "10.0.0.0/8", Description: "web" }],
      },
      { IpProtocol: "icmp", FromPort: 8, ToPort: -1, IpRanges: [{ CidrIp: "0.0.0.0/0" }] },
      { IpProtocol: "icmpv6", FromPort: 128, ToPort: -1, Ipv6Ranges: [{ CidrIpv6: "::/0" }] },
    ])
    expect(output.apply).toBe(
      "aws ec2 authorize-security-group-ingress --group-id sg-0123456789abcdef0 --ip-permissions file://WEB-IN.json\n"
    )
  })

  it("names an aws permission once, as the api refuses a second one", () => {
    const output = build(
      "aws-sg",
      "permit tcp any 192.0.2.10 443 # web\npermit tcp any 192.0.2.11 443 # api\npermit tcp 10.0.0.0/8 any 443"
    )
    const ranges = (JSON.parse(output.text) as Array<{ IpRanges?: { CidrIp: string }[] }>).flatMap(
      (item) => item.IpRanges?.map(({ CidrIp }) => CidrIp) ?? []
    )
    expect(ranges).toEqual(["0.0.0.0/0", "10.0.0.0/8"])
  })

  it("leaves out an aws deny only when nothing later lets the traffic in", () => {
    const safe = build("aws-sg", "permit tcp 10.0.0.0/8 any 443\ndeny tcp any any 22")
    expect(safe.problems).toEqual([])
    expect(safe.notes.join(" ")).toMatch(/Rule 2 needs no line/)
    const unsafe = build("aws-sg", "deny tcp 10.1.0.0/16 any 443\npermit tcp 10.0.0.0/8 any 443")
    expect(unsafe.problems).toMatchObject([{ number: 1 }])
  })

  it("never opens an aws group past a rule that denies everything", () => {
    const cidrs = (list: string) => {
      const { text, problems } = build("aws-sg", list, { rest: "permit" })
      expect(problems).toEqual([])
      return text
        .match(/"(?:IpProtocol|CidrIp|CidrIpv6)": "[^"]+"/g)
        ?.map((row) => row.split('"')[3])
    }
    expect(cidrs("permit tcp any any 443\ndeny ip any any")).toEqual(["tcp", "0.0.0.0/0", "::/0"])
    expect(cidrs("permit tcp any any 443\ndeny ip 0.0.0.0/0 any\ndeny ip ::/0 any")).toEqual([
      "tcp",
      "0.0.0.0/0",
      "::/0",
    ])
    // the other family still gets what the last line says
    expect(cidrs("deny ip 0.0.0.0/0 any")).toEqual(["-1", "::/0"])
  })

  it("does not call aws traffic denied when an earlier rule lets it in, or open when one denies it", () => {
    const shown = build("aws-sg", "permit tcp any any 443\ndeny tcp any any 443")
    expect(shown.problems).toEqual([])
    expect(shown.notes.join(" ")).not.toContain("Rule 2")
    const hidden = build("aws-sg", "deny tcp any any 22\npermit tcp 10.0.0.0/8 any 22")
    expect([hidden.text, hidden.problems]).toEqual(["", []])
    // there is no file to save then
    expect(hidden.notes.join(" ")).not.toContain("Save")
    expect(shown.notes[0]).toContain("Save the rules as WEB-IN.json")
  })

  it("tells aws to revoke the outbound default only when that blocks something", () => {
    const notes = (list: string, rest: Rest) =>
      build("aws-sg", list, { direction: "out", rest }).notes.join(" ")
    const revoke = "Revoke that rule, or nothing is blocked."
    expect(notes("permit tcp any any 443", "deny")).toContain(revoke)
    expect(notes("deny ip ::/0 any", "permit")).toContain(revoke)
    for (const text of [
      notes("permit tcp any any 443", "permit"),
      notes("permit ip any any", "deny"),
    ]) {
      expect(text).not.toContain(revoke)
      expect(text).toContain("add nothing to it")
    }
  })

  it("counts aws rules for each family, as the limit does", () => {
    const list = (count: number) =>
      Array.from(
        { length: count },
        (_, i) => `permit tcp 10.0.${i}.0/24 any 443\npermit tcp 2001:db8:${i}::/48 any 443`
      ).join("\n")
    expect(build("aws-sg", list(40)).notes.join(" ")).not.toContain("holds 60")
    expect(build("aws-sg", list(61)).notes.filter((note) => note.includes("holds 60"))).toEqual([
      expect.stringContaining("This is 61 IPv4 rules"),
      expect.stringContaining("This is 61 IPv6 rules"),
    ])
  })

  it("says an azure icmp rule for any to any leaves ipv6 out", () => {
    const notes = (list: string) => build("azure-nsg", list).notes.join(" ")
    expect(notes("deny icmp any any")).toContain("Rule 1 covers ICMP for IPv4 only")
    expect(notes("deny icmp 10.0.0.0/8 any")).not.toContain("ICMP for IPv4 only")
  })

  it("gives azure rules a priority each and a deny at the end", () => {
    const output = rows("azure-nsg", "permit tcp+udp 10.0.0.0/8 192.0.2.10 53")
    expect(output).toEqual([
      "az network nsg rule create --resource-group my-resource-group --nsg-name WEB-IN --name WEB-IN-1-tcp --priority 100 --direction Inbound --access Allow --protocol Tcp --source-address-prefixes 10.0.0.0/8 --source-port-ranges '*' --destination-address-prefixes 192.0.2.10/32 --destination-port-ranges 53",
      "az network nsg rule create --resource-group my-resource-group --nsg-name WEB-IN --name WEB-IN-1-udp --priority 110 --direction Inbound --access Allow --protocol Udp --source-address-prefixes 10.0.0.0/8 --source-port-ranges '*' --destination-address-prefixes 192.0.2.10/32 --destination-port-ranges 53",
      "az network nsg rule create --resource-group my-resource-group --nsg-name WEB-IN --name WEB-IN-last --priority 4096 --direction Inbound --access Deny --protocol '*' --source-address-prefixes '*' --source-port-ranges '*' --destination-address-prefixes '*' --destination-port-ranges '*'",
    ])
    expect(
      build("azure-nsg", "permit icmp any any echo\npermit gre any any").problems
    ).toHaveLength(2)
  })

  it("puts the far end in RemoteAddress either way on windows", () => {
    expect(rows("windows-firewall", "permit tcp 10.0.0.0/8 any 443 # it's web")).toEqual([
      "New-NetFirewallRule -Group 'WEB-IN' -DisplayName 'WEB-IN 1' -Direction Inbound -Action Allow -Protocol TCP -RemoteAddress 10.0.0.0/8 -LocalPort 443 -Description 'it''s web'",
    ])
    expect(rows("windows-firewall", "permit udp any 192.0.2.53 53", { direction: "out" })).toEqual([
      "New-NetFirewallRule -Group 'WEB-IN' -DisplayName 'WEB-IN 1' -Direction Outbound -Action Allow -Protocol UDP -RemoteAddress 192.0.2.53/32 -RemotePort 53",
    ])
  })

  it("refuses a windows deny that would also stop an earlier permit", () => {
    const output = build(
      "windows-firewall",
      "permit tcp 10.0.0.5 any 443\ndeny tcp 10.0.0.0/24 any 443\npermit tcp 10.0.0.0/8 any 443"
    )
    expect(output.problems).toMatchObject([{ number: 2 }])
    expect(output.text).not.toContain("Block")
  })

  it.each(["deny", "permit"] as const)(
    "keeps a wide windows block off what the computer needs, with the rest on %s",
    (rest) => {
      const icmp = build("windows-firewall", "deny icmp any any", { rest })
      expect(icmp.text).toMatch(/-Protocol ICMPv4$/m)
      expect(icmp.text).toMatch(/-Protocol ICMPv6 -IcmpType 128$/m)
      expect(icmp.notes.join(" ")).toMatch(/Rule 1: on IPv6 this stops only ping/)
      const udp = (list: string, direction: Direction = "in") =>
        build("windows-firewall", list, { rest, direction }).text.trimEnd()
      expect(udp("deny udp any any")).toMatch(/-LocalPort 0-67,69-545,547-65535$/)
      expect(udp("deny udp any any neq 53", "out")).toMatch(
        /-RemotePort 0-52,54-66,68-546,548-65535$/
      )
      expect(udp("deny udp any any 67-68")).toMatch(/-LocalPort 67-68$/)
      expect(udp("deny icmp any any nd-ns")).toMatch(/-IcmpType 135$/)
      // each family gives up only its own port, and a far network none
      expect(udp("deny udp ::/0 any")).toMatch(/-LocalPort 0-545,547-65535$/)
      expect(udp("deny udp 0.0.0.0/0 any")).toMatch(/-LocalPort 0-67,69-65535$/)
      expect(udp("deny udp 10.0.0.0/8 any")).toMatch(/-RemoteAddress 10.0.0.0\/8$/)
      // a network the last line lets in may be on this link
      expect(udp("deny icmp 2001:db8:bad::/48 any")).toMatch(
        rest === "permit" ? /2001:db8:bad::\/48 -IcmpType 128$/ : /2001:db8:bad::\/48$/
      )
      expect(udp("deny icmp fe80::/10 any")).toMatch(/-IcmpType 128$/)
      expect(udp("deny icmp 2001:db8:1::/64 any\npermit tcp 2001:db8:1::/64 any 22")).toMatch(
        /2001:db8:1::\/64 -IcmpType 128$/m
      )
      expect(build("windows-firewall", "deny ip fe80::/10 any", { rest }).notes.join(" ")).toMatch(
        /Rule 1: this also stops IPv6 from finding neighbours/
      )
    }
  )

  it.each([
    ["permit icmp any any nd-ns\npermit icmp any any nd-na\ndeny icmp any any", 3],
    ["permit udp any any 68\ndeny udp any any", 2],
    ["permit udp any any 68\ndeny tcp+udp any any", 2],
    ["permit icmp any any 8\ndeny icmp ::/0 any", 2],
  ])("writes a windows block that stops nothing an earlier rule permits: %s", (list, number) => {
    for (const rest of ["deny", "permit"] as const) {
      const output = build("windows-firewall", list, { rest })
      expect(output.problems).toEqual([])
      expect(output.text).toMatch(new RegExp(`'WEB-IN ${number}[^']*' .*-Action Block`))
    }
  })

  it("writes a windows block for one address, which the default block is no match for", () => {
    const block = (list: string, direction: Direction) =>
      rows("windows-firewall", list, { direction })
    expect(block("deny ip any 192.168.1.10", "in")).toEqual([
      expect.stringMatching(/-Action Block -Protocol Any -LocalAddress 192.168.1.10\/32$/),
    ])
    expect(block("deny ip 192.168.1.0/24 any", "out")).toEqual([
      expect.stringMatching(/-Action Block -Protocol Any -LocalAddress 192.168.1.0\/24$/),
    ])
  })

  it("says a windows block is missing where another allow rule could still let traffic in", () => {
    const output = build(
      "windows-firewall",
      "permit tcp 10.0.0.0/8 any 3389\ndeny tcp any any 3389"
    )
    expect(output.text).not.toContain("Block")
    expect(output.problems).toEqual([])
    expect(output.notes.join(" ")).toMatch(/Rule 2: not written.*unless an allow rule/)
    expect(output.notes.join(" ")).toContain("Get-NetFirewallRule -Enabled True -Direction Inbound")
    expect(output.notes.join(" ")).not.toContain("already denied")
  })

  it("writes no windows config that would only open the computer, or only cut it off", () => {
    const nothing = (list: string, options: Options) => {
      const { text, apply, notes, problems } = build("windows-firewall", list, options)
      expect([text, apply, notes]).toEqual(["", undefined, []])
      expect(problems).toHaveLength(1)
    }
    nothing("deny tcp 10.0.0.0 0.0.255.0 any 445", { rest: "permit" })
    nothing("permit tcp 10.0.0.0/8 any 3389\ndeny tcp any any 3389", { rest: "permit" })
    nothing("permit tcp any 10.0.0.1 0.0.255.0 443", { direction: "out" })
    // the default does what this rule asked
    const same = build("windows-firewall", "deny tcp 10.0.0.0 0.0.255.0 any 445")
    expect(same.text).toContain("-DefaultInboundAction Block")
  })

  it("makes a windows deny for everything the default, not a block that beats every allow", () => {
    const alone = build("windows-firewall", "deny ip any any")
    expect(alone.text).toMatch(/^Set-NetFirewallProfile .* -DefaultInboundAction Block\n$/)
    expect(alone.apply).toBeUndefined()
    expect(alone.notes.join(" ")).toMatch(/Rule 1: no line is needed.*unless an allow rule/)
    const hidden = build("windows-firewall", "permit ip any any\ndeny ip any any")
    expect(hidden.notes.join(" ")).not.toContain("Rule 2")
    const last = build("windows-firewall", "permit tcp any any 443\ndeny ip any any log", {
      rest: "permit",
    })
    expect(last.text).not.toContain("Block")
    expect(last.problems).toEqual([])
    expect(last.apply).toContain("-DefaultInboundAction Block -LogBlocked True")
  })

  it("turns windows logging on for what was asked, and off again when undone", () => {
    const rules = "permit tcp any any 443\ndeny tcp any any 445 log"
    const logged = build("windows-firewall", rules, { rest: "deny-log" })
    expect(logged.apply).toContain("-LogBlocked True")
    expect(logged.notes.at(-1)).toMatch(/-DefaultInboundAction Block -LogBlocked False$/)
    const plain = build("windows-firewall", rules)
    expect(plain.notes.at(-1)).not.toContain("Log")
    expect(plain.notes.join(" ")).toContain("Set-NetFirewallProfile -LogBlocked True.")
  })

  it("puts the windows default back when the rules are undone", () => {
    const output = build("windows-firewall", "deny tcp any any 445", { rest: "permit" })
    expect(output.text).toContain("-Action Block")
    expect(output.apply).toContain("-DefaultInboundAction Allow")
    expect(output.notes.at(-1)).toContain("-DefaultInboundAction Block")
  })
})

describe("a list for each family", () => {
  const split = ACL_PLATFORMS.filter((platform) => platform.otherFamily).map(({ id }) => id)
  const FOUR =
    /^(ip access-list |set firewall family inet |\/ip firewall filter|iptables -N| +set srcaddr )/m
  const SIX =
    /^(ipv6 access-list |set firewall family inet6 |\/ipv6 firewall filter|ip6tables -N| +set srcaddr6 )/m

  it.each(split)("%s keeps the ipv4 part of any to any once a rule names ipv6", (id) => {
    const both = build(id, "permit tcp any any 443\npermit tcp 2001:db8::/32 any 8080")
    expect(both.text).toMatch(FOUR)
    expect(both.text).toMatch(SIX)
    expect(both.notes.join(" ")).not.toMatch(/IPv[46] (list|only)/)
  })

  it.each(split)("%s says which family its config leaves out, whatever the last line", (id) => {
    for (const rest of ["deny", "permit"] as const) {
      const four = build(id, "permit tcp any any 443", { rest, direction: "in" })
      const six = build(id, "permit tcp 2001:db8::/32 any 443", { rest, direction: "in" })
      expect(four.text).not.toMatch(SIX)
      expect(six.text).not.toMatch(FOUR)
      expect(four.notes.join(" ")).toMatch(/IPv6 traffic (passes it by|that no policy allows)/)
      expect(six.notes.join(" ")).toMatch(/IPv4 traffic (passes it by|that no policy allows)/)
      expect(`${four.notes} ${six.notes}`).not.toContain("Everything else is blocked")
    }
  })
})

describe("every platform", () => {
  const hostile = "x\nno access-list 1 '; reboot \" \u2019; $(id) \\"

  it.each(ACL_PLATFORMS.map((platform) => [platform.id, platform] as const))(
    "%s keeps a hostile comment on its own line and names no tool",
    (_id, platform) => {
      const [resolved] = resolve("permit tcp 10.0.0.0/8 any 443")
      const spec: AclSpec = {
        name: "WEB-IN",
        kind: "extended",
        direction: platform.directions[0],
        iface: "",
        rest: "deny",
        rules: [{ ...resolved, comment: hostile }],
      }
      const dirty = buildAcl(platform, spec)!.text
      const clean = buildAcl(platform, { ...spec, rules: [{ ...resolved, comment: "x" }] })!.text
      expect(dirty.split("\n")).toHaveLength(clean.split("\n").length)
      expect(dirty).not.toMatch(/^\s*no access-list/m)
      expect(dirty).not.toMatch(/toolkit|toolbox|netdash|generated/i)
    }
  )

  it.each(ACL_PLATFORMS.map((platform) => [platform.id, platform] as const))(
    "%s either writes a gapped wildcard exactly or says it cannot",
    (id, platform) => {
      const output = build(id, "permit tcp 10.0.0.1 0.0.255.0 any 443")
      const exact =
        /10\.0\.0\.1[ /]0\.0\.255\.0|10\.0\.0\.1\/255\.255\.0\.255|& 255\.255\.0\.255 == 10\.0\.0\.1/
      expect(exact.test(output.text) || output.problems.length === 1).toBe(true)
      expect(platform.label).toBeTruthy()
    }
  )

  it("refuses an interface that would add words to a command", () => {
    expect(ifaceError("GigabitEthernet0/1")).toBeNull()
    expect(ifaceError("Gi0/1; reload")).toBeTruthy()
    expect(ifaceError("eth0\nreboot")).toBeTruthy()
  })
})
