import { describe, expect, it } from "vitest"
import { covers, parsePacket, reviewRules, testPacket, touches } from "@/lib/acl/analyse"
import type { AclKind, AclSpec, Direction, Rest } from "@/lib/acl/model"
import { decodeRules, encodeRules, parseAcl, parseRuleLine, readSavedRules } from "@/lib/acl/parse"
import { ACL_PLATFORMS, buildAcl, ifaceError, platformById } from "@/lib/acl/platforms"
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

function build(id: string, text: string, options: Options = {}) {
  const platform = platformById(id)!
  const spec: AclSpec = {
    name: "WEB-IN",
    kind: "extended",
    direction: platform.directions[0],
    iface: "",
    rest: "deny",
    ...options,
    rules: resolve(text),
  }
  const output = buildAcl(platform, spec)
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

  it("drops a prefix inside another, which nftables calls a conflict", () => {
    expect(build("nftables", "permit tcp 10.0.0.0/8,10.1.0.0/16 any 22").text).toContain(
      "ip saddr 10.0.0.0/8 tcp dport 22 accept"
    )
  })

  it("writes pf rules that stop at the first match", () => {
    expect(rows("pf", MIXED, { iface: "em0", rest: "deny-log" })).toEqual([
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

  it("puts the windows default back when the rules are undone", () => {
    const output = build("windows-firewall", "deny tcp any any 445", { rest: "permit" })
    expect(output.text).toContain("-Action Block")
    expect(output.apply).toContain("-DefaultInboundAction Allow")
    expect(output.notes.at(-1)).toContain("-DefaultInboundAction Block")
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
