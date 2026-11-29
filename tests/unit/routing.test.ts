import { describe, expect, it } from "vitest"
import {
  administrativeDistances,
  buildEigrpConfig,
  buildOspfConfig,
  buildStaticRoutesConfig,
  defaultEigrpConfig,
  defaultOspfConfig,
  emptyStaticRoute,
  evaluateNetworkStatement,
  evaluateStaticRoute,
  isInterfaceName,
  longestPrefixMatch,
  parseRoutingTable,
  summarizePrefixList,
  validateAreaId,
  validateOspfProcessId,
  validateRouterId,
  type OSPFArea,
  type StaticRoute,
} from "@/lib/routing"

const route = (overrides: Partial<StaticRoute> = {}): StaticRoute => ({
  ...emptyStaticRoute,
  ...overrides,
})

describe("ospf and eigrp network statements", () => {
  it("turns a prefix into the wildcard mask the network command wants", () => {
    const result = evaluateNetworkStatement("192.168.1.0/24")
    expect(result).toMatchObject({ isValid: true, network: "192.168.1.0", wildcard: "0.0.0.255" })
  })

  it("normalises a host address onto its network and says so", () => {
    const result = evaluateNetworkStatement("10.1.1.37/24")
    expect(result.network).toBe("10.1.1.0")
    expect(result.warnings).toContain("Normalized network to 10.1.1.0/24")
  })

  it("accepts a wildcard mask directly", () => {
    expect(evaluateNetworkStatement("172.16.0.0", "0.0.255.255")).toMatchObject({
      isValid: true,
      network: "172.16.0.0",
      wildcard: "0.0.255.255",
    })
  })

  it("rejects a wildcard that is not a contiguous run of bits", () => {
    const result = evaluateNetworkStatement("10.0.0.0", "0.255.0.255")
    expect(result.isValid).toBe(false)
    // pinned to the message: netmaskToPrefix throws, and the branch below it is unreachable
    expect(result.error).toBe("Subnet mask must have contiguous 1 bits")
  })

  it("warns when no wildcard is given rather than guessing silently", () => {
    const result = evaluateNetworkStatement("10.0.0.0")
    expect(result.wildcard).toBe("0.0.0.0")
    expect(result.warnings.join(" ")).toMatch(/host-specific/)
  })

  it("rejects junk", () => {
    expect(evaluateNetworkStatement("").isValid).toBe(false)
    expect(evaluateNetworkStatement("not-an-ip").isValid).toBe(false)
    expect(evaluateNetworkStatement("10.0.0.0/33").isValid).toBe(false)
  })
})

describe("static route validation", () => {
  it("accepts a dotted mask, a prefix, and CIDR in the destination", () => {
    expect(
      evaluateStaticRoute(
        route({ destination: "10.0.0.0", mask: "255.0.0.0", nextHop: "192.168.1.1" })
      )
    ).toMatchObject({
      isValid: true,
      destination: "10.0.0.0",
      mask: "255.0.0.0",
    })
    expect(
      evaluateStaticRoute(route({ destination: "10.0.0.0", mask: "8", nextHop: "192.168.1.1" }))
        .mask
    ).toBe("255.0.0.0")
    expect(
      evaluateStaticRoute(route({ destination: "10.0.0.0/8", nextHop: "192.168.1.1" })).mask
    ).toBe("255.0.0.0")
  })

  it("requires a next hop or an exit interface", () => {
    const result = evaluateStaticRoute(route({ destination: "10.0.0.0", mask: "255.0.0.0" }))
    expect(result.isValid).toBe(false)
    expect(result.error).toMatch(/next hop or exit interface/)
  })

  it("warns when the next hop is inside the destination prefix", () => {
    // a route whose next hop can only be resolved by itself never resolves
    const result = evaluateStaticRoute(
      route({ destination: "10.0.0.0", mask: "255.0.0.0", nextHop: "10.0.0.1" })
    )
    expect(result.isValid).toBe(true)
    expect(result.warnings.join(" ")).toMatch(/recurses through itself/)
  })

  it("does not warn about recursion on a default route", () => {
    const result = evaluateStaticRoute(
      route({ destination: "0.0.0.0", mask: "0.0.0.0", nextHop: "192.168.1.1" })
    )
    expect(result.warnings.join(" ")).not.toMatch(/recurses/)
  })

  it("warns that permanent and track cannot both apply", () => {
    const result = evaluateStaticRoute(
      route({
        destination: "10.0.0.0",
        mask: "255.0.0.0",
        nextHop: "192.168.1.1",
        permanent: true,
        track: "100",
      })
    )
    expect(result.warnings.join(" ")).toMatch(/mutually exclusive/)
  })

  it("rejects a bad next hop and a bad mask", () => {
    expect(
      evaluateStaticRoute(
        route({ destination: "10.0.0.0", mask: "255.0.0.0", nextHop: "999.1.1.1" })
      ).isValid
    ).toBe(false)
    expect(
      evaluateStaticRoute(
        route({ destination: "10.0.0.0", mask: "255.0.255.0", nextHop: "1.1.1.1" })
      ).isValid
    ).toBe(false)
  })
})

describe("ip route command generation", () => {
  const generate = (routes: StaticRoute[]) =>
    buildStaticRoutesConfig(routes, routes.map(evaluateStaticRoute))

  it("puts the exit interface before the next hop, per the ip route syntax", () => {
    const config = generate([
      route({
        destination: "10.0.0.0",
        mask: "255.0.0.0",
        interface: "GigabitEthernet0/0",
        nextHop: "192.168.1.1",
      }),
    ])
    expect(config).toContain("ip route 10.0.0.0 255.0.0.0 GigabitEthernet0/0 192.168.1.1")
  })

  it("omits the default administrative distance and writes any other", () => {
    expect(
      generate([route({ destination: "10.0.0.0", mask: "255.0.0.0", nextHop: "1.1.1.1" })])
    ).toContain("ip route 10.0.0.0 255.0.0.0 1.1.1.1\n")
    expect(
      generate([
        route({
          destination: "10.0.0.0",
          mask: "255.0.0.0",
          nextHop: "1.1.1.1",
          adminDistance: "5",
        }),
      ])
    ).toContain("ip route 10.0.0.0 255.0.0.0 1.1.1.1 5")
  })

  it("never emits permanent and track on the same line", () => {
    const config = generate([
      route({
        destination: "10.0.0.0",
        mask: "255.0.0.0",
        nextHop: "1.1.1.1",
        permanent: true,
        track: "100",
      }),
    ])
    const command = config.split("\n").find((line) => line.startsWith("ip route"))
    expect(command).toContain("track 100")
    expect(command).not.toContain("permanent")
  })

  it("still writes permanent on its own", () => {
    expect(
      generate([
        route({ destination: "10.0.0.0", mask: "255.0.0.0", nextHop: "1.1.1.1", permanent: true }),
      ])
    ).toContain("ip route 10.0.0.0 255.0.0.0 1.1.1.1 permanent")
  })

  it("comments out an invalid route instead of emitting a broken command", () => {
    const config = generate([route({ destination: "10.0.0.0", mask: "255.0.0.0" })])
    expect(config).toMatch(/^! Skipped static route 10\.0\.0\.0/m)
    expect(config).not.toMatch(/^ip route/m)
  })
})

describe("ospf config generation", () => {
  it("writes area authentication for the backbone too", () => {
    // every area statement was skipped when the id was 0, so area 0 authentication produced nothing
    const config = buildOspfConfig(
      {
        ...defaultOspfConfig,
        areas: [{ id: "0", type: "standard", authentication: true }],
        networks: [],
      },
      []
    )
    expect(config).toContain("area 0 authentication")
  })

  it("never makes the backbone a stub, which ospf forbids", () => {
    const config = buildOspfConfig(
      {
        ...defaultOspfConfig,
        areas: [{ id: "0", type: "stub", authentication: false }],
        networks: [],
      },
      []
    )
    expect(config).not.toContain("area 0 stub")
  })

  it("writes stub, totally stub and nssa for non-backbone areas", () => {
    const config = buildOspfConfig(
      {
        ...defaultOspfConfig,
        networks: [],
        areas: [
          { id: "1", type: "stub", authentication: false },
          { id: "2", type: "totally-stub", authentication: false },
          { id: "3", type: "nssa", authentication: false },
        ],
      },
      []
    )
    expect(config).toContain("area 1 stub\n")
    expect(config).toContain("area 2 stub no-summary")
    expect(config).toContain("area 3 nssa")
  })

  it("refuses to emit router ospf with no process id", () => {
    const config = buildOspfConfig({ ...defaultOspfConfig, processId: "" }, [])
    expect(config).not.toMatch(/^router ospf\s*$/m)
    expect(config).toMatch(/Process ID is required/)
  })

  it("emits validated network statements and comments the rest", () => {
    const networks = [
      { address: "192.168.1.0/24", wildcardMask: "", area: "0" },
      { address: "nope", wildcardMask: "", area: "1" },
    ]
    const config = buildOspfConfig(
      { ...defaultOspfConfig, networks },
      networks.map((n) => evaluateNetworkStatement(n.address, n.wildcardMask))
    )
    expect(config).toContain(" network 192.168.1.0 0.0.0.255 area 0")
    expect(config).toMatch(/^! Skipped network nope/m)
  })
})

describe("ospf identity is validated before it is written", () => {
  const build = (overrides: Partial<typeof defaultOspfConfig>) =>
    buildOspfConfig({ ...defaultOspfConfig, networks: [], ...overrides }, [])

  it("never writes a router-id that is not an ipv4-format value", () => {
    for (const routerId of ["not-an-ip", "192.0.2", "192.0.2.256", "192.0.2.1; router bgp 1"]) {
      const config = build({ routerId })
      expect({ routerId, emitted: /^ router-id/m.test(config) }).toEqual({
        routerId,
        emitted: false,
      })
      expect(config).toContain(`! Skipped router-id "${routerId}"`)
    }
  })

  it("refuses router-id 0.0.0.0, which ios reserves", () => {
    const config = build({ routerId: "0.0.0.0" })
    expect(config).not.toMatch(/^ router-id/m)
    expect(config).toMatch(/0\.0\.0\.0 is reserved/)
  })

  it("still writes a valid router-id, trimmed", () => {
    expect(build({ routerId: " 192.0.2.1 " })).toContain(" router-id 192.0.2.1\n")
  })

  it("never writes router ospf with a process id outside 1-65535", () => {
    for (const processId of ["0", "65536", "abc", "1.5", "-1", "1 vrf x"]) {
      const config = build({ processId })
      expect({ processId, emitted: /^router ospf/m.test(config) }).toEqual({
        processId,
        emitted: false,
      })
      expect(config).toMatch(/Process ID must be a whole number from 1 to 65535/)
    }
    expect(build({ processId: "65535" })).toMatch(/^router ospf 65535$/m)
  })

  it("comments out a network statement whose area id is not an ospf area", () => {
    const networks = [{ address: "192.0.2.0/24", wildcardMask: "", area: "backbone" }]
    const config = buildOspfConfig(
      { ...defaultOspfConfig, networks },
      networks.map((n) => evaluateNetworkStatement(n.address, n.wildcardMask))
    )
    expect(config).not.toMatch(/area backbone/)
    expect(config).toMatch(/^! Skipped network 192\.0\.2\.0\/24: area "backbone"/m)
  })
})

describe("ospf area authentication writes the keys it depends on", () => {
  const build = (areas: OSPFArea[]) =>
    buildOspfConfig({ ...defaultOspfConfig, networks: [], areas }, [])

  it("puts the simple password on every listed interface", () => {
    const config = build([
      {
        id: "0",
        type: "standard",
        authentication: true,
        authMode: "simple",
        authKey: "s3cret",
        authInterfaces: "GigabitEthernet0/0, GigabitEthernet0/1",
      },
    ])
    expect(config).toContain("interface GigabitEthernet0/0\n ip ospf authentication-key s3cret\n!")
    expect(config).toContain("interface GigabitEthernet0/1\n ip ospf authentication-key s3cret\n!")
    expect(config).toContain(" area 0 authentication\n")
  })

  it("writes message-digest on the area and the md5 key on the interface", () => {
    const config = build([
      {
        id: "10",
        type: "standard",
        authentication: true,
        authMode: "message-digest",
        authKey: "k3y-md5",
        authKeyId: "7",
        authInterfaces: "Serial0/0/0",
      },
    ])
    expect(config).toContain(" area 10 authentication message-digest\n")
    expect(config).toContain("interface Serial0/0/0\n ip ospf message-digest-key 7 md5 k3y-md5\n!")
  })

  it("rejects keys ios would truncate or refuse, and says which limit", () => {
    const simple = build([
      {
        id: "0",
        type: "standard",
        authentication: true,
        authMode: "simple",
        authKey: "nine-char",
        authInterfaces: "GigabitEthernet0/0",
      },
    ])
    expect(simple).not.toMatch(/^ ip ospf authentication-key/m)
    expect(simple).toMatch(/up to 8 characters/)

    const md5 = build([
      {
        id: "0",
        type: "standard",
        authentication: true,
        authMode: "message-digest",
        authKey: "fine",
        authKeyId: "256",
        authInterfaces: "GigabitEthernet0/0",
      },
    ])
    expect(md5).not.toMatch(/^ ip ospf message-digest-key/m)
    expect(md5).toMatch(/key ID must be 1-255/)
  })

  it("says what is missing instead of writing a lone area authentication", () => {
    const noKey = build([{ id: "0", type: "standard", authentication: true }])
    expect(noKey).toContain(" area 0 authentication\n")
    expect(noKey).toMatch(/no key is set/)

    const noInterfaces = build([
      { id: "0", type: "standard", authentication: true, authMode: "simple", authKey: "s3cret" },
    ])
    expect(noInterfaces).toMatch(
      /ip ospf authentication-key s3cret" under every interface in area 0/
    )
  })

  it("skips interface names that are not interface names", () => {
    const config = build([
      {
        id: "0",
        type: "standard",
        authentication: true,
        authMode: "simple",
        authKey: "s3cret",
        authInterfaces: "GigabitEthernet0/0, not an interface!",
      },
    ])
    expect(config).toContain("interface GigabitEthernet0/0\n")
    expect(config).toMatch(/Skipped interface "not an interface!"/)
  })
})

describe("ospf area types and passive interfaces", () => {
  it("treats 0.0.0.0 as the backbone too, and says why it will not stub it", () => {
    const config = buildOspfConfig(
      {
        ...defaultOspfConfig,
        networks: [],
        areas: [{ id: "0.0.0.0", type: "nssa", authentication: false }],
      },
      []
    )
    expect(config).not.toMatch(/area 0\.0\.0\.0 nssa/)
    expect(config).toMatch(/backbone cannot be a stub or NSSA/)
  })

  it("accepts dotted-decimal area ids and rejects junk ones", () => {
    const config = buildOspfConfig(
      {
        ...defaultOspfConfig,
        networks: [],
        areas: [
          { id: "0.0.0.1", type: "stub", authentication: false },
          { id: "4294967296", type: "stub", authentication: false },
        ],
      },
      []
    )
    expect(config).toContain(" area 0.0.0.1 stub\n")
    expect(config).not.toMatch(/area 4294967296 stub/)
    expect(config).toMatch(/Skipped area "4294967296"/)
  })

  it("writes passive-interface per valid name, including default", () => {
    const config = buildOspfConfig(
      {
        ...defaultOspfConfig,
        networks: [],
        passiveInterfaces: ["default", "Loopback0, Vlan10", "", "bogus name!"],
      },
      []
    )
    expect(config).toContain(" passive-interface default\n")
    expect(config).toContain(" passive-interface Loopback0\n")
    expect(config).toContain(" passive-interface Vlan10\n")
    expect(config).not.toMatch(/passive-interface bogus/)
    expect(config).toMatch(/Skipped passive-interface "bogus name!"/)
  })

  it("validates the pieces on their own for the form", () => {
    expect(validateRouterId("")).toBeNull()
    expect(validateRouterId("192.0.2.1")).toBeNull()
    expect(validateRouterId("192.0.2.300")).toMatch(/IPv4-format/)
    expect(validateOspfProcessId("1")).toBeNull()
    expect(validateOspfProcessId("")).toMatch(/required/)
    expect(validateAreaId("0")).toBeNull()
    expect(validateAreaId("4294967295")).toBeNull()
    expect(validateAreaId("area1")).toMatch(/decimal/)
    expect(isInterfaceName("GigabitEthernet 0/0")).toBe(true)
    expect(isInterfaceName("Port-channel1.100")).toBe(true)
    expect(isInterfaceName("Serial0/0/0:0")).toBe(true)
    expect(isInterfaceName("Gi0/0\nrouter bgp 1")).toBe(false)
  })
})

describe("eigrp config generation", () => {
  it("refuses to emit router eigrp with no autonomous system number", () => {
    const config = buildEigrpConfig(defaultEigrpConfig, [])
    expect(config).not.toMatch(/^router eigrp\s*$/m)
    expect(config).toMatch(/Autonomous system number is required/)
  })

  it("turns auto-summary off by default and leaves the defaults unwritten", () => {
    const config = buildEigrpConfig({ ...defaultEigrpConfig, asNumber: "100", networks: [] }, [])
    expect(config).toContain("router eigrp 100")
    expect(config).toContain(" no auto-summary")
    expect(config).not.toContain("variance")
    expect(config).not.toContain("maximum-paths")
  })

  it("refuses an as number outside 1 to 65535 instead of writing it", () => {
    for (const as of ["0", "65536", "10.5", "abc"]) {
      const config = buildEigrpConfig({ ...defaultEigrpConfig, asNumber: as, networks: [] }, [])
      expect(config, as).not.toMatch(/^router eigrp/m)
      expect(config, as).toMatch(/1 to 65535/)
    }
    expect(buildEigrpConfig({ ...defaultEigrpConfig, asNumber: " 65535 " }, [])).toContain(
      "router eigrp 65535\n"
    )
  })

  it("skips a router id ios would reject, 255.255.255.255 included", () => {
    for (const id of ["0.0.0.0", "255.255.255.255", "192.0.2"]) {
      const config = buildEigrpConfig(
        { ...defaultEigrpConfig, asNumber: "100", routerId: id, networks: [] },
        []
      )
      expect(config, id).not.toMatch(/^ eigrp router-id/m)
      expect(config, id).toMatch(/^! Skipped eigrp router-id/m)
    }
    expect(
      buildEigrpConfig(
        { ...defaultEigrpConfig, asNumber: "100", routerId: "192.0.2.1", networks: [] },
        []
      )
    ).toContain(" eigrp router-id 192.0.2.1\n")
  })

  it("writes only real interface names as passive", () => {
    const config = buildEigrpConfig(
      {
        ...defaultEigrpConfig,
        asNumber: "100",
        networks: [],
        passiveInterfaces: ["Loopback0, Vlan10", "exit", ""],
      },
      []
    )
    expect(config).toContain(" passive-interface Loopback0\n passive-interface Vlan10\n")
    expect(config).toMatch(/^! Skipped passive-interface "exit"/m)
  })

  it("writes variance and maximum-paths when they differ from the ios defaults", () => {
    const config = buildEigrpConfig(
      { ...defaultEigrpConfig, asNumber: "100", networks: [], variance: "2", maximumPaths: "8" },
      []
    )
    expect(config).toContain(" variance 2")
    expect(config).toContain(" maximum-paths 8")
  })
})

describe("summarise", () => {
  it("returns the minimal covering set for adjacent and overlapping prefixes", () => {
    const result = summarizePrefixList(
      "192.0.2.0/26\n192.0.2.64/26, 192.0.2.128/25\n192.0.2.10/32\n198.51.100.0/24"
    )
    expect(result.summary).toEqual(["192.0.2.0/24", "198.51.100.0/24"])
    expect(result.addresses).toBe(512)
    expect(result.invalid).toEqual([])
  })

  it("keeps blocks that cannot merge apart instead of over-covering them", () => {
    // 192.0.2.0/24 and 198.51.100.0/24 are not siblings, so no single /n covers only them
    expect(summarizePrefixList("192.0.2.0/24 198.51.100.0/24").summary).toHaveLength(2)
    expect(summarizePrefixList("192.0.2.0/25 192.0.2.192/26").summary).toEqual([
      "192.0.2.0/25",
      "192.0.2.192/26",
    ])
  })

  it("reads a bare address as a /32 and normalises host bits with a warning", () => {
    const result = summarizePrefixList("203.0.113.7 203.0.113.9/24")
    expect(result.prefixes).toEqual(["203.0.113.7/32", "203.0.113.0/24"])
    expect(result.warnings).toEqual(["203.0.113.9/24 has host bits set; read as 203.0.113.0/24"])
    expect(result.summary).toEqual(["203.0.113.0/24"])
  })

  it("names every token it could not use, and why", () => {
    const result = summarizePrefixList("192.0.2.0/33, 2001:db8::/32, router, 192.0.2.0/24")
    expect(result.invalid.map((i) => i.token)).toEqual(["192.0.2.0/33", "2001:db8::/32", "router"])
    expect(result.invalid[1].reason).toMatch(/IPv4 only/)
    expect(result.summary).toEqual(["192.0.2.0/24"])
  })
})

const SHOW_IP_ROUTE = `R1#show ip route
Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP
       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area
       + - replicated route, % - next hop override

Gateway of last resort is 198.51.100.1 to network 0.0.0.0

S*    0.0.0.0/0 [1/0] via 198.51.100.1
      192.0.2.0/24 is variably subnetted, 3 subnets, 3 masks
O IA     192.0.2.0/24 [110/20] via 198.51.100.2, 00:01:12, GigabitEthernet0/1
                      [110/20] via 198.51.100.6, 00:01:12, GigabitEthernet0/2
C        192.0.2.64/26 is directly connected, GigabitEthernet0/0
L        192.0.2.65/32 is directly connected, GigabitEthernet0/0
      203.0.113.0/27 is subnetted, 2 subnets
D        203.0.113.0 [90/3072] via 198.51.100.2, 1w2d, GigabitEthernet0/1
D EX     203.0.113.32 [170/3328] via 198.51.100.2, 1w2d, GigabitEthernet0/1`

describe("routing table parsing", () => {
  it("reads show ip route output and ignores the legend, gateway line and headers", () => {
    const { routes, skipped } = parseRoutingTable(SHOW_IP_ROUTE)
    expect(routes.map((r) => r.prefix)).toEqual([
      "0.0.0.0/0",
      "192.0.2.0/24",
      "192.0.2.64/26",
      "192.0.2.65/32",
      "203.0.113.0/27",
      "203.0.113.32/27",
    ])
    expect(skipped).toEqual([])
  })

  it("keeps the protocol code, distance and every equal-cost next hop", () => {
    const { routes } = parseRoutingTable(SHOW_IP_ROUTE)
    const oia = routes.find((r) => r.prefix === "192.0.2.0/24")!
    expect(oia.source).toBe("O IA")
    expect(oia.preference).toBe("[110/20]")
    expect(oia.nextHops).toEqual([
      "198.51.100.2, GigabitEthernet0/1",
      "198.51.100.6, GigabitEthernet0/2",
    ])
    expect(routes.find((r) => r.prefix === "192.0.2.64/26")!.nextHops).toEqual([
      "directly connected, GigabitEthernet0/0",
    ])
    expect(routes.find((r) => r.prefix === "203.0.113.32/27")!.source).toBe("D EX")
  })

  it("reads plain prefix lines, ip route lines and show ipv6 route's two-line entries", () => {
    const { routes, skipped } = parseRoutingTable(
      [
        "192.0.2.0/24 198.51.100.1",
        "ip route 198.51.100.0 255.255.255.0 GigabitEthernet0/0",
        "203.0.113.5/24",
        "S   2001:DB8:1::/48 [1/0]",
        "     via 2001:DB8::1",
        "192.0.2.300/24 nonsense",
      ].join("\n")
    )
    expect(routes.map((r) => [r.prefix, r.source, r.nextHops])).toEqual([
      ["192.0.2.0/24", null, ["198.51.100.1"]],
      ["198.51.100.0/24", "ip route", ["GigabitEthernet0/0"]],
      ["203.0.113.0/24", null, []],
      ["2001:db8:1::/48", "S", ["2001:DB8::1"]],
    ])
    expect(skipped).toEqual([{ line: 6, text: "192.0.2.300/24 nonsense" }])
  })
})

describe("longest prefix match", () => {
  const { routes } = parseRoutingTable(SHOW_IP_ROUTE)
  const match = (address: string) => {
    const result = longestPrefixMatch(routes, address)
    if ("error" in result) throw new Error(result.error)
    return result
  }

  it("picks the most specific route and lists every candidate by length", () => {
    const result = match("192.0.2.70")
    expect(result.best.map((r) => r.prefix)).toEqual(["192.0.2.64/26"])
    expect(result.candidates.map((r) => r.prefix)).toEqual([
      "192.0.2.64/26",
      "192.0.2.0/24",
      "0.0.0.0/0",
    ])
    expect(result.explanation).toMatch(/192\.0\.2\.64\/26 is the longest prefix/)
    expect(result.explanation).toMatch(/shorter: 192\.0\.2\.0\/24, 0\.0\.0\.0\/0/)
  })

  it("prefers the /32 local route for the router's own address", () => {
    expect(match("192.0.2.65").best[0].prefix).toBe("192.0.2.65/32")
  })

  it("falls back to the default route, and says when there is none", () => {
    expect(match("203.0.113.200").best[0].prefix).toBe("0.0.0.0/0")
    const { routes: noDefault } = parseRoutingTable("192.0.2.0/24 198.51.100.1")
    const result = longestPrefixMatch(noDefault, "203.0.113.1")
    expect("error" in result).toBe(false)
    if (!("error" in result)) {
      expect(result.best).toEqual([])
      expect(result.explanation).toMatch(/no default route \(0\.0\.0\.0\/0\)/)
    }
  })

  it("reports a tie at the same length instead of picking one silently", () => {
    const { routes: tied } = parseRoutingTable(
      "192.0.2.0/24 198.51.100.1\n192.0.2.0/24 198.51.100.5"
    )
    const result = longestPrefixMatch(tied, "192.0.2.1")
    if ("error" in result) throw new Error(result.error)
    expect(result.best).toHaveLength(2)
    expect(result.explanation).toMatch(/2 entries share \/24/)
  })

  it("matches ipv6 against ipv6 routes only", () => {
    const { routes: mixed } = parseRoutingTable(
      "2001:db8::/32 2001:db8::1\n2001:db8:1::/48 2001:db8::2\n0.0.0.0/0 192.0.2.1"
    )
    const result = longestPrefixMatch(mixed, "2001:db8:1::10")
    if ("error" in result) throw new Error(result.error)
    expect(result.candidates.map((r) => r.prefix)).toEqual(["2001:db8:1::/48", "2001:db8::/32"])
  })

  it("rejects an address it cannot read", () => {
    expect(longestPrefixMatch(routes, "192.0.2.0/24")).toEqual({
      error: "Enter one IPv4 or IPv6 address, such as 192.0.2.10 or 2001:db8::10",
    })
  })
})

describe("administrative distances", () => {
  it("matches the cisco defaults", () => {
    const byProtocol = new Map(administrativeDistances.map((d) => [d.protocol, d.distance]))
    expect(byProtocol.get("Connected Interface")).toBe(0)
    expect(byProtocol.get("Static Route")).toBe(1)
    expect(byProtocol.get("EIGRP Summary")).toBe(5)
    expect(byProtocol.get("External BGP")).toBe(20)
    expect(byProtocol.get("Internal EIGRP")).toBe(90)
    expect(byProtocol.get("IGRP")).toBe(100)
    expect(byProtocol.get("OSPF")).toBe(110)
    expect(byProtocol.get("IS-IS")).toBe(115)
    expect(byProtocol.get("RIP")).toBe(120)
    expect(byProtocol.get("EGP")).toBe(140)
    expect(byProtocol.get("ODR")).toBe(160)
    expect(byProtocol.get("External EIGRP")).toBe(170)
    expect(byProtocol.get("Internal BGP")).toBe(200)
    expect(byProtocol.get("Unknown")).toBe(255)
  })

  it("is listed most preferred first with no duplicate values", () => {
    const values = administrativeDistances.map((d) => d.distance)
    expect(values).toEqual([...values].sort((a, b) => a - b))
    expect(new Set(values).size).toBe(values.length)
  })
})
