import { describe, expect, it } from "vitest"
import { formatBlock, parsePrefix, type Block } from "@/lib/net/cidr"
import { PLAN_SNIPPETS, planCsv, planMarkdown, terraformMap } from "@/lib/vlsm-export"
import {
  freeBlocks,
  parseRequests,
  planSentence,
  planSubnets,
  requestLine,
  type Plan,
  type PlanOptions,
  type SubnetRequest,
} from "@/lib/vlsm-utils"

function parent(text: string): Block {
  const parsed = parsePrefix(text, { 4: 24, 6: 64 })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.block
}

function plan(base: string, text: string, options?: Partial<PlanOptions>): Plan {
  const result = planSubnets(parent(base), parseRequests(text).requests, {
    growth: 0,
    gateway: "none",
    ...options,
  })
  if (!result.ok) throw new Error(result.reason)
  return result.plan
}

const one = (line: string) => {
  const { requests, problems } = parseRequests(line)
  expect(problems).toEqual([])
  const [{ at, ...rest }] = requests
  return at ? { ...rest, at: formatBlock(at) } : rest
}

describe("reading the list", () => {
  it.each<[string, object]>([
    ["Sales 50", { name: "Sales", hosts: 50 }],
    ["Main Office 500 hosts", { name: "Main Office", hosts: 500 }],
    ["Branch A: 120", { name: "Branch A", hosts: 120 }],
    ["Users - 1,000", { name: "Users", hosts: 1000 }],
    ["Floor 2 80", { name: "Floor 2", hosts: 80 }],
    ["50 Sales", { name: "Sales", hosts: 50 }],
    ["50 hosts Sales", { name: "Sales", hosts: 50 }],
    ["Links /30", { name: "Links", prefix: 30 }],
    ["DMZ needs /28", { name: "DMZ", prefix: 28 }],
    ["50", { name: "Subnet 1", hosts: 50 }],
    ["Guest\t200\tfirst floor", { name: "Guest", hosts: 200, note: "first floor" }],
    ["Guest,200,first floor", { name: "Guest", hosts: 200, note: "first floor" }],
    ["Lab 20 # moves in May", { name: "Lab", hosts: 20, note: "moves in May" }],
    ["Lab #3 20", { name: "Lab #3", hosts: 20 }],
    ['Lab "B", floor 2 50', { name: 'Lab "B", floor 2', hosts: 50 }],
    ["Old LAN 10.0.4.0/24", { name: "Old LAN", at: "10.0.4.0/24" }],
    ["Old LAN 10.0.4.0 255.255.255.0", { name: "Old LAN", at: "10.0.4.0/24" }],
    ["10.0.4.0/24 Old LAN", { name: "Old LAN", at: "10.0.4.0/24" }],
    ["Servers 2001:db8:0:5::/64", { name: "Servers", at: "2001:db8:0:5::/64" }],
    ["Old LAN 10.0.4.0/24 60", { name: "Old LAN", at: "10.0.4.0/24", hosts: 60 }],
    ["Old LAN, 60, 10.0.4.0/24", { name: "Old LAN", at: "10.0.4.0/24", hosts: 60 }],
    ["Old LAN,10.0.4.0/24,60", { name: "Old LAN", at: "10.0.4.0/24", note: "60" }],
    ["- Sales (50)", { name: "Sales", hosts: 50 }],
    // an x before a count is not a number of copies
    ["Guest users x 50", { name: "Guest users", hosts: 50 }],
    ["Floor 2 users x 40", { name: "Floor 2 users", hosts: 40 }],
    ["VLAN 10, Sales 50", { name: "VLAN 10, Sales", hosts: 50 }],
    ["Old LAN 10.0.4.0/24, 60", { name: "Old LAN", at: "10.0.4.0/24", hosts: 60 }],
  ])("%j", (line, expected) => {
    expect(one(line)).toEqual(expected)
  })

  it.each([
    "Name\tVLAN\tHosts\nSales\t10\t50\nLab\t20\t120",
    "Name,VLAN,Hosts\nSales,10,50\nLab,20,120",
    "VLAN;Name;Number of hosts\n10;Sales;50\n20;Lab;120",
    "| Name | VLAN | Hosts |\n|---|---:|---:|\n| Sales | 10 | 50 |\n| Lab | 20 | 120 |",
  ])("takes the host count from the column that %j names", (text) => {
    expect(parseRequests(text)).toEqual({
      requests: [
        { name: "Sales", hosts: 50, note: "VLAN 10" },
        { name: "Lab", hosts: 120, note: "VLAN 20" },
      ],
      problems: [],
    })
  })

  it("repeats a line and numbers the copies", () => {
    expect(parseRequests("Link /31 x3").requests.map((request) => request.name)).toEqual([
      "Link 1",
      "Link 2",
      "Link 3",
    ])
    expect(parseRequests("Desk 50 hosts x2").requests).toHaveLength(2)
    expect(parseRequests("Link /31 x 3").requests).toEqual(parseRequests("Link /31 x3").requests)
    expect(parseRequests("VLAN 10 x 50").requests).toEqual([{ name: "VLAN 10", hosts: 50 }])
    expect(parseRequests("2 x /31\n/30").requests.map((request) => request.name)).toEqual([
      "Subnet 1",
      "Subnet 2",
      "Subnet 3",
    ])
  })

  it.each([
    ["Sales", /No host count or prefix/],
    ["Sales 0", /at least 1/],
    ["Sales -5", /at least 1/],
    ["Sales 1.5", /whole number/],
    // a thousand in much of europe, and 1 to a program
    ["Sales 1.000", /without a dot/],
    ["Links /200", /not a prefix length/],
    ["Links /31 x0", /at least once/],
    ["Links /31 x9999", /up to 2,000/],
    ["Old 10.0.0.300/24", /IPv4 address/],
    ["Old 10.0.4.0/24 x2", /only be listed once/],
    ["60, 28, 12, 2", /several subnets/],
    ["60 28 12 2", /several subnets/],
    ["Sales 50, Lab 20, DMZ 10", /several subnets/],
  ])("reports %j with its line number", (line, reason) => {
    const { requests, problems } = parseRequests(`Ok 10\n\n# note\n${line}`)
    expect(requests).toHaveLength(1)
    expect(problems).toMatchObject([{ line: 4, reason: expect.stringMatching(reason) }])
  })

  it("turns a saved row back into the line it came from", () => {
    const rows: SubnetRequest[] = [
      { name: 'Lab "B", floor 2', hosts: 50, note: "second floor" },
      { name: "Rack x4", hosts: 10 },
      { name: "Unit #3", hosts: 5 },
      { name: "Link", prefix: 31 },
    ]
    expect(parseRequests(rows.map(requestLine).join("\n")).requests).toEqual(rows)
  })
})

describe("known plans", () => {
  const cidrs = (result: Plan) => result.subnets.map((subnet) => formatBlock(subnet.block))

  it("allocates descending with correct prefixes", () => {
    expect(cidrs(plan("192.168.0.0/24", "a 100\nb 50\nc 10\nd 2"))).toEqual([
      "192.168.0.0/25", // 100 hosts -> 126 usable
      "192.168.0.128/26", // 50 -> 62
      "192.168.0.192/28", // 10 -> 14
      "192.168.0.208/31", // 2 -> rfc 3021 point-to-point
    ])
  })

  it("aligns blocks to their natural boundary", () => {
    expect(cidrs(plan("10.0.0.0/20", "a 500\nb 120\nc 50\nd 10\ne 5"))).toEqual([
      "10.0.0.0/23",
      "10.0.2.0/25",
      "10.0.2.128/26",
      "10.0.2.192/28",
      "10.0.2.208/29",
    ])
  })

  it("lists the free blocks and counts them in addresses, not hosts", () => {
    const result = plan("10.0.0.0/20", "a 120\nb 50\nc 10")
    expect(result.free.map(formatBlock)).toEqual([
      "10.0.0.208/28",
      "10.0.0.224/27",
      "10.0.1.0/24",
      "10.0.2.0/23",
      "10.0.4.0/22",
      "10.0.8.0/21",
    ])
    expect(result.used).toBe(208n)
    expect(planSentence(result)).toBe(
      "3 subnets fit in 10.0.0.0/20, using 208 of 4,096 addresses (5.1%). The largest free block is 10.0.8.0/21."
    )
    expect(formatBlock(result.focus!)).toBe("10.0.0.0/24")
  })

  it("has nothing free, and never less than nothing, when the parent is full", () => {
    const result = plan("10.0.0.0/30", "a 2\nb 2")
    expect(result.free).toEqual([])
    expect(planSentence(result)).toBe("2 subnets fit in 10.0.0.0/30, using all of it.")
  })

  it("calls an existing subnet too small only when the hosts given do not fit", () => {
    const first = { growth: 0, gateway: "first" } as const
    // rfc 3021: a /31 holds two hosts, and the plan gives it no gateway
    expect(
      planSentence(plan("10.0.0.0/24", "link 10.0.0.0/31 2\nlo 10.0.0.2/32 1", first))
    ).not.toMatch(/too small/)
    expect(planSentence(plan("10.0.0.0/24", "link 10.0.0.0/31 3", first))).toMatch(
      /link is already there and too small for the hosts given\./
    )
    expect(planSentence(plan("10.0.0.0/16", "HQ 10.0.0.0/24 254", first))).toMatch(/too small/)
    expect(
      planSentence(plan("10.0.0.0/16", "HQ 10.0.0.0/24 250", { growth: 20, gateway: "first" }))
    ).toMatch(/HQ is already there and has no room for the growth\./)
  })

  it("counts ipv6 in networks", () => {
    expect(planSentence(plan("2001:db8::/48", "a 1\nb 1"))).toBe(
      "2 subnets fit in 2001:db8::/48, using 2 of 65,536 /64 networks (under 0.1%). The largest free block is 2001:db8:0:8000::/49."
    )
    // a /127 leaves no whole number of networks, and must not turn the count into addresses
    expect(planSentence(plan("2001:db8::/48", "a 1\nb 1\nlink /127"))).toMatch(
      /using about 2 of 65,536 \/64 networks/
    )
  })
})

describe("free ipv6 space", () => {
  it("names a /64 that a link has broken up instead of listing its scraps", () => {
    const linked = plan("2001:db8::/62", "a 1\nlink /127")
    expect(linked.free.length).toBeGreaterThan(60)
    const { blocks, rest } = freeBlocks(linked)
    expect(blocks.map(formatBlock)).toEqual(["2001:db8:0:2::/63"])
    expect(rest).toBe("2001:db8:0:1::/64")
    expect(planMarkdown(linked)).toContain(
      "Free: 2001:db8:0:2::/63, the rest of 2001:db8:0:1::/64 ("
    )
  })

  it("lists every block when the parent itself is smaller than a /64", () => {
    const small = plan("2001:db8::/126", "link /127")
    expect(freeBlocks(small)).toEqual({ blocks: small.free, rest: null })
  })
})

describe("exports", () => {
  // names are free text, so they reach the csv with commas, quotes and a leading =
  const messy = plan("10.0.0.0/24", 'Lab "B", floor 2 50\n=Annex 10\nLink /31', {
    gateway: "first",
  })

  it("quotes a name holding a comma or a quote, per rfc 4180", () => {
    const rows = planCsv(messy).split("\r\n")
    expect(rows[0]).toBe(
      "Name,Subnet,First address,Last address,Gateway,Broadcast,Netmask,Hosts asked,Planned for,Usable,Spare,Note"
    )
    // unescaped, the comma would add a column
    expect(rows[1]).toBe(
      '"Lab ""B"", floor 2",10.0.0.0/26,10.0.0.1,10.0.0.62,10.0.0.1,10.0.0.63,255.255.255.192,50,51,62,11,'
    )
  })

  it("keeps a name that opens with = from being read as a formula", () => {
    expect(planCsv(messy).split("\r\n")[2].startsWith("'=Annex,")).toBe(true)
  })

  it("gives a /31 no broadcast address", () => {
    expect(planCsv(messy).split("\r\n")[3]).toBe(
      "Link,10.0.0.80/31,10.0.0.80,10.0.0.81,,,255.255.255.254,,,2,,"
    )
  })

  it("escapes a pipe in markdown", () => {
    expect(planMarkdown(plan("10.0.0.0/24", "a|b 10"))).toContain("| a\\|b | 10.0.0.0/28 |")
  })

  it("writes interfaces and pools from the same gateway", () => {
    const build = (id: string) => PLAN_SNIPPETS.find((item) => item.id === id)!.build(messy)
    expect(build("svi")).toContain(
      "interface Vlan20\n description =Annex\n ip address 10.0.0.65 255.255.255.240\n"
    )
    expect(build("svi")).toContain("! Link: 10.0.0.80/31 has no gateway address")
    expect(build("dhcp")).toContain(
      "ip dhcp pool L__Annex\n network 10.0.0.64 255.255.255.240\n default-router 10.0.0.65\n"
    )
    expect(build("dhcp")).not.toContain("Link")
  })

  it("keeps terraform keys unique and free of templates", () => {
    const text = terraformMap(plan("10.0.0.0/24", "a 10\na 10\n${var.x} 10"))
    expect(text).toContain('"a" = ')
    expect(text).toContain('"a_2" = ')
    expect(text).toContain('"$${var.x}" = ')
  })

  it("does not number a repeated name into one that was typed", () => {
    const keys = terraformMap(plan("10.0.0.0/24", "Lab 50\nLab 30\nLab_2 20")).match(/"Lab\w*"/g)
    expect(keys).toEqual(['"Lab"', '"Lab_3"', '"Lab_2"'])
  })
})
