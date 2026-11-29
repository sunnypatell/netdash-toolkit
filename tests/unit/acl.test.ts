import { describe, expect, it } from "vitest"
import {
  SAMPLE_EXTENDED_RULES,
  SAMPLE_STANDARD_RULES,
  aclErrors,
  checkACLName,
  generateACL,
  parseACLNetwork,
  parsePortRange,
  validateExtendedRule,
  validateStandardRule,
  wildcardToPrefix,
} from "@/lib/acl"
import type { ACLPlatform, ACLSpec, ExtendedACLRule, StandardACLRule } from "@/lib/acl"

const TIMESTAMP = "2026-01-01T00:00:00.000Z"

const std = (extra: Partial<StandardACLRule> = {}): StandardACLRule => ({
  id: "1",
  action: "permit",
  sourceNetwork: "any",
  ...extra,
})

const ext = (extra: Partial<ExtendedACLRule> = {}): ExtendedACLRule => ({
  id: "1",
  action: "permit",
  protocol: "tcp",
  sourceNetwork: "any",
  destNetwork: "any",
  ...extra,
})

const gen = (
  spec: Partial<ACLSpec> & { platform?: ACLPlatform } = {},
  rules: { standard?: StandardACLRule[]; extended?: ExtendedACLRule[] } = {}
): string =>
  generateACL({
    aclType: "extended",
    aclName: "101",
    platform: "cisco-ios",
    standardRules: rules.standard ?? [],
    extendedRules: rules.extended ?? [],
    timestamp: TIMESTAMP,
    ...spec,
  })

const lines = (output: string): string[] =>
  output.split("\n").filter((line) => line.trim().length > 0)

describe("parseACLNetwork", () => {
  it("emits a wildcard mask, never a subnet mask", () => {
    const parsed = parseACLNetwork("10.0.0.0/24")
    expect(parsed.wildcard).toBe("0.0.0.255")
    expect(parsed.wildcard).not.toBe("255.255.255.0")
  })

  it("treats /32 and host syntax as a host entry", () => {
    expect(parseACLNetwork("10.0.0.1/32").kind).toBe("host")
    expect(parseACLNetwork("host 10.0.0.1")).toMatchObject({ kind: "host", host: "10.0.0.1" })
  })

  it("normalizes a host bit into the network address and says so", () => {
    const parsed = parseACLNetwork("192.168.1.5/24")
    expect(parsed.network).toBe("192.168.1.0")
    expect(parsed.warnings).toContain("Normalized network to 192.168.1.0/24")
  })

  it("rejects an out-of-range prefix and junk input", () => {
    // none of these is a mask, so parseACLNetwork's prefix argument can never be non-contiguous
    expect(() => parseACLNetwork("10.0.0.0/33")).toThrow()
    expect(() => parseACLNetwork("999.1.1.1")).toThrow()
    expect(() => parseACLNetwork("")).toThrow()
  })

  it("converts a wildcard to a prefix and refuses a non-contiguous one", () => {
    expect(wildcardToPrefix("0.0.0.255")).toBe(24)
    expect(wildcardToPrefix("0.0.0.0")).toBe(32)
    expect(wildcardToPrefix("255.255.255.255")).toBe(0)
    expect(wildcardToPrefix("0.0.15.255")).toBe(20)
    // 0.255.0.255 inverts to 255.0.255.0, which is not a run of leading 1 bits
    expect(() => wildcardToPrefix("0.255.0.255")).toThrow(/contiguous/i)
  })
})

describe("cisco ios acl numbering", () => {
  it("accepts the documented standard and extended ranges", () => {
    for (const n of ["1", "99", "1300", "1999"]) {
      expect(checkACLName(n, "standard").errors).toEqual([])
    }
    for (const n of ["100", "199", "2000", "2699"]) {
      expect(checkACLName(n, "extended").errors).toEqual([])
    }
  })

  it("rejects a number that belongs to the other acl type", () => {
    expect(checkACLName("101", "standard").errors[0]).toMatch(/extended ACL number/)
    expect(checkACLName("10", "extended").errors[0]).toMatch(/standard ACL number/)
  })

  it("rejects numbers outside every valid range", () => {
    expect(checkACLName("100000", "extended").errors[0]).toMatch(/not a valid extended/)
    expect(checkACLName("700", "extended").errors[0]).toMatch(/not a valid extended/)
  })

  it("treats non-numeric input as a named acl and enforces the name rules", () => {
    expect(checkACLName("WEB-ACL", "extended")).toMatchObject({ kind: "named", errors: [] })
    expect(checkACLName("1web", "extended").errors).not.toEqual([])
    expect(checkACLName("web acl", "extended").errors).not.toEqual([])
  })

  it("warns inside the generated config when the number cannot work", () => {
    const output = gen({ aclType: "standard", aclName: "101" }, { standard: [std()] })
    expect(output).toContain("! WARNING: 101 is an extended ACL number")
  })
})

describe("cisco ios standard acl", () => {
  it("emits network plus wildcard, host, and any forms", () => {
    const output = gen(
      { aclType: "standard", aclName: "10" },
      {
        standard: [
          std({ id: "a", sourceNetwork: "192.168.1.0/24", description: "Allow internal network" }),
          std({ id: "b", sourceNetwork: "host 10.0.0.100" }),
          std({ id: "c", action: "deny", sourceNetwork: "any", log: true }),
        ],
      }
    )

    expect(output).toContain("access-list 10 permit 192.168.1.0 0.0.0.255")
    expect(output).toContain("access-list 10 permit host 10.0.0.100")
    expect(output).toContain("access-list 10 deny any log")
    expect(output).toContain("! Rule 1: Allow internal network")
  })

  it("closes with an explicit deny any and an access-group hint", () => {
    const output = gen({ aclType: "standard", aclName: "10" }, { standard: SAMPLE_STANDARD_RULES })
    // whole line, not a prefix substring: toContain also accepted "access-list 10 deny any log"
    expect(output.split("\n").map((l) => l.trim())).toContain("access-list 10 deny any")
    expect(output).not.toContain("access-list 10 deny ip any any")
    expect(output).toContain("!  ip access-group 10 in")
  })
})

describe("cisco ios extended acl", () => {
  it("emits protocol, wildcards, and the port operator in ios order", () => {
    const output = gen({}, { extended: SAMPLE_EXTENDED_RULES })
    expect(output).toContain("access-list 101 permit tcp 10.0.0.0 0.0.0.255 any eq 443")
    expect(output).toContain(
      "access-list 101 permit tcp 192.168.1.0 0.0.0.255 10.0.10.0 0.0.0.255 eq 22 established"
    )
    expect(output).toContain("access-list 101 deny tcp any 10.0.10.0 0.0.0.255 eq 22 log")
    expect(output).toContain("access-list 101 deny ip any any")
  })

  it("emits a port range even when only the range field is filled in", () => {
    const output = gen(
      {},
      { extended: [ext({ destPortOperator: "range", destPortRange: "8000-8080" })] }
    )
    expect(output).toContain("access-list 101 permit tcp any any range 8000 8080")
  })

  it("keeps source and destination port clauses on the correct side", () => {
    const output = gen(
      {},
      {
        extended: [
          ext({
            sourceNetwork: "10.0.0.0/8",
            sourcePortOperator: "gt",
            sourcePort: "1023",
            destNetwork: "host 8.8.8.8",
            destPortOperator: "eq",
            destPort: "53",
            protocol: "udp",
          }),
        ],
      }
    )
    expect(output).toContain(
      "access-list 101 permit udp 10.0.0.0 0.255.255.255 gt 1023 host 8.8.8.8 eq 53"
    )
  })

  it("maps the legacy any protocol to the ios ip keyword", () => {
    const output = gen({}, { extended: [ext({ protocol: "any" })] })
    expect(output).toContain("access-list 101 permit ip any any")
    expect(output).not.toMatch(/permit any any any/)
  })

  it("places icmp type and code after the destination and drops port clauses", () => {
    const output = gen(
      {},
      { extended: [ext({ protocol: "icmp", icmpType: "8", icmpCode: "0", destPort: "443" })] }
    )
    expect(output).toContain("access-list 101 permit icmp any any 8 0")
    expect(output).not.toContain("eq 443")
  })

  it("omits established for non-tcp protocols", () => {
    const output = gen({}, { extended: [ext({ protocol: "udp", established: true })] })
    expect(output).not.toContain("established")
  })
})

describe("cisco ios named acl", () => {
  const output = gen(
    { aclName: "WEB-ACL" },
    { extended: [ext({ destPortOperator: "eq", destPort: "443", description: "Allow HTTPS" })] }
  )

  it("uses the ip access-list block form, not numbered syntax", () => {
    expect(output).toContain("ip access-list extended WEB-ACL")
    expect(output).not.toContain("access-list WEB-ACL permit")
  })

  it("indents entries inside the block and documents them with remark", () => {
    expect(lines(output)).toContain(" remark Allow HTTPS")
    expect(lines(output)).toContain(" permit tcp any any eq 443")
    expect(lines(output)).toContain(" deny ip any any")
  })

  it("uses the standard keyword for a standard named acl", () => {
    const standard = gen(
      { aclType: "standard", aclName: "MGMT" },
      { standard: [std({ sourceNetwork: "192.168.1.0/24" })] }
    )
    expect(standard).toContain("ip access-list standard MGMT")
    expect(lines(standard)).toContain(" permit 192.168.1.0 0.0.0.255")
    expect(lines(standard)).toContain(" deny any")
  })
})

describe("juniper junos firewall filter", () => {
  it("uses prefix lengths, never wildcard masks", () => {
    const output = gen(
      { platform: "juniper-junos" },
      {
        extended: [
          ext({
            sourceNetwork: "10.0.0.0/24",
            destNetwork: "host 192.0.2.10",
            destPortOperator: "eq",
            destPort: "443",
          }),
        ],
      }
    )
    expect(output).toContain("source-address 10.0.0.0/24;")
    expect(output).toContain("destination-address 192.0.2.10/32;")
    expect(output).toContain("destination-port 443;")
    expect(output).not.toContain("0.0.0.255")
  })

  it("omits the from block entirely when a term matches everything", () => {
    const output = gen(
      { platform: "juniper-junos", aclType: "standard" },
      { standard: [std({ sourceNetwork: "any" })] }
    )
    expect(output).not.toContain("from {")
    expect(output).toContain("accept;")
  })

  it("carries log through on permit terms, not only on discard", () => {
    const output = gen(
      { platform: "juniper-junos" },
      { extended: [ext({ action: "permit", log: true })] }
    )
    expect(output).toMatch(/accept;\n\s+log;/)
  })

  it("translates gt into an explicit port range", () => {
    const gt = gen(
      { platform: "juniper-junos" },
      { extended: [ext({ destPortOperator: "gt", destPort: "1023" })] }
    )
    expect(gt).toContain("destination-port 1024-65535;")
  })

  it("keeps tcp-established, icmp-type, and a trailing discard term", () => {
    const output = gen(
      { platform: "juniper-junos" },
      {
        extended: [
          ext({ established: true }),
          ext({ id: "2", protocol: "icmp", icmpType: "8", icmpCode: "0" }),
        ],
      }
    )
    expect(output).toContain("tcp-established;")
    expect(output).toContain("icmp-type 8;")
    expect(output).toContain("icmp-code 0;")
    expect(output).toMatch(/term deny-all \{\n\s+then \{\n\s+discard;/)
  })
})

describe("palo alto pan-os security rules", () => {
  it("defines the service object it references instead of inventing a name", () => {
    const output = gen(
      { platform: "paloalto-panos" },
      { extended: [ext({ destPortOperator: "eq", destPort: "443" })] }
    )
    expect(output).toContain("set service service-tcp-443 protocol tcp port 443")
    expect(output).toContain("service [ service-tcp-443 ]")
    const serviceLine = output.indexOf("set service service-tcp-443")
    const ruleLine = output.indexOf("service [ service-tcp-443 ]")
    expect(serviceLine).toBeGreaterThan(-1)
    expect(serviceLine).toBeLessThan(ruleLine)
  })

  it("sets an application on every rule, which pan-os requires", () => {
    const output = gen(
      { platform: "paloalto-panos" },
      { extended: [ext({ destPortOperator: "eq", destPort: "443" })] }
    )
    const applications = output.match(/application any/g) ?? []
    // one for the rule, one for the trailing implicit deny
    expect(applications.length).toBe(2)
  })

  it("uses prefixes for addresses and allow/deny for actions", () => {
    const output = gen(
      { platform: "paloalto-panos" },
      { extended: [ext({ action: "deny", sourceNetwork: "10.0.0.0/24", log: true })] }
    )
    expect(output).toContain("source 10.0.0.0/24")
    expect(output).toContain("action deny")
    expect(output).toContain("log-start yes")
    expect(output).toContain('"101-deny-all" action deny')
  })
})

describe("rule validation", () => {
  it("accepts the shipped sample rules", () => {
    for (const rule of SAMPLE_STANDARD_RULES) {
      expect(validateStandardRule(rule).isValid).toBe(true)
    }
    for (const rule of SAMPLE_EXTENDED_RULES) {
      expect(validateExtendedRule(rule).isValid).toBe(true)
    }
  })

  it("flags a range operator with no usable range", () => {
    expect(validateExtendedRule(ext({ destPortOperator: "range" })).errors).toContain(
      "Invalid destination port range (1-65535)"
    )
    expect(
      validateExtendedRule(ext({ destPortOperator: "range", destPortRange: "90-80" })).errors
    ).toContain("Destination port range start must be lower than its end")
  })

  it("rejects out of range ports and icmp values", () => {
    expect(validateExtendedRule(ext({ destPort: "70000" })).isValid).toBe(false)
    expect(validateExtendedRule(ext({ protocol: "icmp", icmpType: "300" })).isValid).toBe(false)
  })

  it("warns when a field will be dropped from the generated config", () => {
    expect(validateExtendedRule(ext({ protocol: "icmp", destPort: "443" })).warnings).toContain(
      "Ports do not apply to icmp; they will be omitted"
    )
    expect(validateExtendedRule(ext({ protocol: "udp", established: true })).warnings).toContain(
      "established applies to TCP only; it will be omitted"
    )
    expect(validateExtendedRule(ext({ protocol: "tcp", icmpType: "8" })).warnings).toContain(
      "ICMP type and code apply to ICMP only; they will be omitted"
    )
  })

  it("surfaces the normalization warning from the network parser", () => {
    expect(validateStandardRule(std({ sourceNetwork: "192.168.1.5/24" })).warnings).toContain(
      "Normalized network to 192.168.1.0/24"
    )
  })
})

describe("parsePortRange", () => {
  it("accepts dash and space separated ranges and rejects the rest", () => {
    expect(parsePortRange("80-90")).toEqual([80, 90])
    expect(parsePortRange(" 80 - 90 ")).toEqual([80, 90])
    expect(parsePortRange("80")).toBeNull()
    expect(parsePortRange("80-70000")).toBeNull()
    expect(parsePortRange(undefined)).toBeNull()
  })
})

// a term's own lines, so an assertion cannot pass on a match from a neighbouring term
const junosTerm = (output: string, n: number): string | null =>
  output.match(new RegExp(`term rule-${n} \\{[\\s\\S]*?\\n {12}\\}`))?.[0] ?? null

const panRule = (output: string, n: number): string[] =>
  output.split("\n").filter((line) => line.includes(`"101-rule-${n}"`))

const panServices = (output: string): string[] =>
  output.split("\n").filter((line) => line.startsWith("set service "))

describe("generators refuse a rule they cannot parse instead of widening it", () => {
  const badSource = ext({ sourceNetwork: "10.0.0.300/24", destPortOperator: "eq", destPort: "22" })
  const badDest = ext({ destNetwork: "192.0.2.0/33", destPortOperator: "eq", destPort: "22" })

  it("junos emits no term for an unparseable source or destination", () => {
    for (const rule of [badSource, badDest]) {
      const output = gen({ platform: "juniper-junos" }, { extended: [rule] })
      expect(junosTerm(output, 1)).toBeNull()
      expect(output).toContain("Error in rule 1")
      expect(validateExtendedRule(rule, "juniper-junos").isValid).toBe(false)
    }
  })

  it("pan-os emits no rule for an unparseable source or destination", () => {
    for (const rule of [badSource, badDest]) {
      const output = gen({ platform: "paloalto-panos" }, { extended: [rule] })
      expect(panRule(output, 1)).toEqual([])
      expect(output).toContain("Error in rule 1")
      expect(validateExtendedRule(rule, "paloalto-panos").isValid).toBe(false)
    }
  })

  it("refuses an unparseable standard source on every platform", () => {
    const standard = [std({ sourceNetwork: "10.0.0.300/24" })]
    const ios = gen({ aclType: "standard", aclName: "10" }, { standard })
    expect(lines(ios).filter((l) => l.startsWith("access-list 10 permit"))).toEqual([])
    const junos = gen({ aclType: "standard", platform: "juniper-junos" }, { standard })
    expect(junosTerm(junos, 1)).toBeNull()
    const pan = gen({ aclType: "standard", platform: "paloalto-panos" }, { standard })
    expect(panRule(pan, 1)).toEqual([])
  })

  it("ios emits no rule for a port range it cannot read, instead of matching every port", () => {
    const output = gen({}, { extended: [ext({ destPortOperator: "range", destPortRange: "" })] })
    expect(lines(output).filter((l) => l.startsWith("access-list 101 permit"))).toEqual([])
    expect(output).toContain("Error in rule 1")
  })

  it("says the whole config is incomplete when any rule was refused", () => {
    for (const platform of ["cisco-ios", "juniper-junos", "paloalto-panos"] as const) {
      const output = gen({ platform }, { extended: [ext({ destPort: "22" }), badSource] })
      expect(output, platform).toMatch(/1 of 2 rules could not be generated/)
    }
  })

  it("keeps a description from breaking out of its comment or quotes", () => {
    const rule = ext({ destPort: "443", description: 'web */ "tier"\nnext' })
    const junos = gen({ platform: "juniper-junos" }, { extended: [rule] })
    expect(junos).not.toContain("web */")
    expect(junos).not.toMatch(/\nnext/)
    const pan = gen({ platform: "paloalto-panos" }, { extended: [rule] })
    expect(pan).toContain(`description "web */ 'tier' next"`)
    expect(pan).not.toMatch(/\nnext/)
    const ios = gen({ aclName: "WEB" }, { extended: [rule] })
    expect(ios).not.toMatch(/\nnext/)
  })
})

describe("port operators translate exactly or not at all", () => {
  it("junos matches neq with destination-port-except instead of dropping the port", () => {
    const output = gen(
      { platform: "juniper-junos" },
      { extended: [ext({ destPortOperator: "neq", destPort: "23" })] }
    )
    expect(junosTerm(output, 1)).toContain("destination-port-except 23;")
  })

  it("junos lt reaches port 0, as the ios lt operator does", () => {
    const output = gen(
      { platform: "juniper-junos" },
      { extended: [ext({ destPortOperator: "lt", destPort: "1024" })] }
    )
    expect(junosTerm(output, 1)).toContain("destination-port 0-1023;")
  })

  it("junos carries source port operators through", () => {
    const output = gen(
      { platform: "juniper-junos" },
      {
        extended: [
          ext({ protocol: "udp", sourcePortOperator: "gt", sourcePort: "1023" }),
          ext({ id: "2", protocol: "udp", sourcePortOperator: "neq", sourcePort: "53" }),
        ],
      }
    )
    expect(junosTerm(output, 1)).toContain("source-port 1024-65535;")
    expect(junosTerm(output, 2)).toContain("source-port-except 53;")
  })

  it("pan-os expresses gt, lt and neq as explicit port ranges, never service any", () => {
    const cases: [ExtendedACLRule["destPortOperator"], string, string][] = [
      ["gt", "1023", "1024-65535"],
      ["lt", "1024", "0-1023"],
      ["neq", "23", "0-22,24-65535"],
    ]
    for (const [destPortOperator, destPort, port] of cases) {
      const output = gen(
        { platform: "paloalto-panos" },
        { extended: [ext({ destPortOperator, destPort })] }
      )
      const [service] = panServices(output)
      expect(service).toMatch(new RegExp(`^set service (\\S+) protocol tcp port ${port}$`))
      const name = service.split(" ")[2]
      // pan-os object names take letters, digits, _ - . and space only
      expect(name).toMatch(/^[\w.-]+$/)
      expect(panRule(output, 1)).toContain(
        `set rulebase security rules "101-rule-1" service [ ${name} ]`
      )
      expect(panRule(output, 1).join("\n")).not.toContain("service any")
    }
  })

  it("pan-os pins a portless tcp or udp rule to its protocol instead of service any", () => {
    for (const protocol of ["tcp", "udp"] as const) {
      const output = gen({ platform: "paloalto-panos" }, { extended: [ext({ protocol })] })
      expect(panServices(output)).toEqual([
        `set service service-${protocol}-0-65535 protocol ${protocol} port 0-65535`,
      ])
      expect(panRule(output, 1).join("\n")).not.toContain("service any")
    }
  })

  it("pan-os keeps a gt, lt or neq source port", () => {
    const output = gen(
      { platform: "paloalto-panos" },
      {
        extended: [
          ext({
            protocol: "udp",
            sourcePortOperator: "gt",
            sourcePort: "1023",
            destPortOperator: "eq",
            destPort: "53",
          }),
        ],
      }
    )
    expect(panServices(output)).toEqual([
      "set service service-udp-53-src-1024-65535 protocol udp port 53 source-port 1024-65535",
    ])
  })

  it("pan-os refuses established, which a stateful rule would widen to new sessions", () => {
    const rule = ext({ destPort: "22", established: true })
    const output = gen({ platform: "paloalto-panos" }, { extended: [rule] })
    expect(panRule(output, 1)).toEqual([])
    expect(validateExtendedRule(rule, "paloalto-panos").errors.join(" ")).toMatch(/established/)
    expect(validateExtendedRule(rule, "cisco-ios").isValid).toBe(true)
    expect(validateExtendedRule(rule, "juniper-junos").isValid).toBe(true)
  })

  it("pan-os keeps an any address ipv4-only, as the ios and junos output are", () => {
    const output = gen({ platform: "paloalto-panos" }, { extended: [ext({ destPort: "443" })] })
    expect(panRule(output, 1)).toContain(
      'set rulebase security rules "101-rule-1" source 0.0.0.0/0'
    )
    expect(panRule(output, 1)).toContain(
      'set rulebase security rules "101-rule-1" destination 0.0.0.0/0'
    )
  })

  it("rejects an operator with no port, and a gt that matches no port", () => {
    expect(validateExtendedRule(ext({ destPortOperator: "gt" })).errors).toContain(
      "Destination port gt needs a port number"
    )
    expect(
      validateExtendedRule(ext({ sourcePortOperator: "neq", sourcePort: " " })).errors
    ).toContain("Source port neq needs a port number")
    expect(
      validateExtendedRule(ext({ destPortOperator: "gt", destPort: "65535" })).errors
    ).toContain("Destination port gt 65535 matches no port")
    const junos = gen(
      { platform: "juniper-junos" },
      { extended: [ext({ destPortOperator: "gt", destPort: "65535" })] }
    )
    expect(junosTerm(junos, 1)).toBeNull()
  })
})

describe("pan-os icmp", () => {
  it("never turns an icmp type into ping", () => {
    const rule = ext({ action: "deny", protocol: "icmp", icmpType: "3", icmpCode: "4" })
    const output = gen({ platform: "paloalto-panos" }, { extended: [rule] })
    expect(panRule(output, 1)).toEqual([])
    expect(output).not.toContain("[ ping ]")
    expect(validateExtendedRule(rule, "paloalto-panos").errors.join(" ")).toMatch(/ICMP type 3/)
  })

  it("maps echo request, and only echo request, to the ping application", () => {
    const output = gen(
      { platform: "paloalto-panos" },
      { extended: [ext({ protocol: "icmp", icmpType: "8" })] }
    )
    expect(panRule(output, 1)).toContain(
      'set rulebase security rules "101-rule-1" application [ ping ]'
    )
    for (const icmpType of ["0", "11"]) {
      const rule = ext({ protocol: "icmp", icmpType })
      expect(validateExtendedRule(rule, "paloalto-panos").isValid, icmpType).toBe(false)
    }
  })

  it("refuses icmp with no type, which app-id cannot match as a protocol", () => {
    const rule = ext({ protocol: "icmp" })
    const output = gen({ platform: "paloalto-panos" }, { extended: [rule] })
    expect(panRule(output, 1)).toEqual([])
    expect(validateExtendedRule(rule, "paloalto-panos").isValid).toBe(false)
    expect(validateExtendedRule(rule, "juniper-junos").isValid).toBe(true)
  })

  it("rejects an icmp code with no type on every platform", () => {
    expect(validateExtendedRule(ext({ protocol: "icmp", icmpCode: "4" })).errors).toContain(
      "ICMP code needs an ICMP type"
    )
  })
})

describe("network plus wildcard input", () => {
  it("parses the network and wildcard form the reference card documents", () => {
    expect(parseACLNetwork("10.0.0.0 0.0.0.255")).toMatchObject({
      kind: "network",
      network: "10.0.0.0",
      wildcard: "0.0.0.255",
      prefix: 24,
    })
    expect(parseACLNetwork("192.0.2.7  0.0.0.0")).toMatchObject({ kind: "host", host: "192.0.2.7" })
    expect(parseACLNetwork("10.0.0.0 0.0.255.0")).toMatchObject({
      kind: "network",
      wildcard: "0.0.255.0",
      prefix: undefined,
    })
  })

  it("normalizes bits the wildcard ignores and rejects a bad wildcard", () => {
    const parsed = parseACLNetwork("10.0.0.5 0.0.0.255")
    expect(parsed.network).toBe("10.0.0.0")
    expect(parsed.warnings).toContain("Normalized network to 10.0.0.0 0.0.0.255")
    expect(() => parseACLNetwork("10.0.0.0 0.0.0.256")).toThrow(/wildcard/i)
  })

  it("honours the separate sourceWildcard and destWildcard fields", () => {
    expect(parseACLNetwork("10.1.0.0", "0.0.255.255")).toMatchObject({ prefix: 16 })
    const standard = gen(
      { aclType: "standard", aclName: "10" },
      { standard: [std({ sourceNetwork: "10.1.0.0", sourceWildcard: "0.0.255.255" })] }
    )
    expect(standard).toContain("access-list 10 permit 10.1.0.0 0.0.255.255")
    const extended = gen(
      { platform: "juniper-junos" },
      { extended: [ext({ destNetwork: "198.51.100.0", destWildcard: "0.0.0.255" })] }
    )
    expect(junosTerm(extended, 1)).toContain("destination-address 198.51.100.0/24;")
  })

  it("rejects a wildcard field with no bare address to apply to", () => {
    for (const sourceNetwork of ["any", "host 192.0.2.1", "10.0.0.0/24", "10.0.0.0 0.0.0.255"]) {
      expect(
        validateStandardRule(std({ sourceNetwork, sourceWildcard: "0.0.0.255" })).isValid,
        sourceNetwork
      ).toBe(false)
    }
  })

  it("ios emits a non-contiguous wildcard as written", () => {
    const rule = std({ sourceNetwork: "10.0.0.0 0.0.255.0" })
    const output = gen({ aclType: "standard", aclName: "10" }, { standard: [rule] })
    expect(output).toContain("access-list 10 permit 10.0.0.0 0.0.255.0")
    expect(validateStandardRule(rule, "cisco-ios").isValid).toBe(true)
  })

  it("junos and pan-os convert a contiguous wildcard to a prefix", () => {
    const rule = ext({ sourceNetwork: "203.0.113.0 0.0.0.127", destPort: "443" })
    const junos = gen({ platform: "juniper-junos" }, { extended: [rule] })
    expect(junosTerm(junos, 1)).toContain("source-address 203.0.113.0/25;")
    const pan = gen({ platform: "paloalto-panos" }, { extended: [rule] })
    expect(panRule(pan, 1)).toContain(
      'set rulebase security rules "101-rule-1" source 203.0.113.0/25'
    )
  })

  it("junos and pan-os refuse a non-contiguous wildcard instead of guessing a prefix", () => {
    const rule = ext({ sourceNetwork: "10.0.0.0 0.0.255.0", destPort: "443" })
    const junos = gen({ platform: "juniper-junos" }, { extended: [rule] })
    expect(junosTerm(junos, 1)).toBeNull()
    const pan = gen({ platform: "paloalto-panos" }, { extended: [rule] })
    expect(panRule(pan, 1)).toEqual([])
    for (const platform of ["juniper-junos", "paloalto-panos"] as const) {
      expect(validateExtendedRule(rule, platform).errors.join(" ")).toMatch(/contiguous/)
    }
  })
})

describe("aclErrors", () => {
  it("counts name errors and the platform's rule errors together", () => {
    const spec = {
      aclType: "extended" as const,
      aclName: "1web",
      platform: "paloalto-panos" as const,
      standardRules: [],
      extendedRules: [ext({ protocol: "icmp" }), ext({ id: "2", destPort: "443" })],
    }
    const errors = aclErrors(spec)
    expect(errors).toHaveLength(2)
    expect(errors[1]).toMatch(/^Rule 1: /)
    expect(aclErrors({ ...spec, aclName: "101", platform: "juniper-junos" })).toEqual([])
  })
})
