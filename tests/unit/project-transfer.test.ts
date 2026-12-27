import { describe, expect, it } from "vitest"
import { itemLink } from "@/lib/projects/item-link"
import type { Project, ProjectItem } from "@/lib/projects/model"
import { projectReport } from "@/lib/projects/report"
import { matchesProject, matchingItems } from "@/lib/projects/search"
import {
  describeImport,
  exportJson,
  fileSlug,
  planImport,
  readImport,
} from "@/lib/projects/transfer"
import { OSPF_PLATFORMS } from "@/lib/routing/ospf"
import { planOspf } from "@/lib/routing/plan"
import { parsePorts, parseVlans } from "@/lib/vlan/parse"
import { VLAN_PLATFORMS } from "@/lib/vlan/platforms"

const item = (over: Partial<ProjectItem> = {}): ProjectItem => ({
  id: "i1",
  type: "subnet",
  name: "Office LAN",
  data: {},
  createdAt: Date.UTC(2026, 11, 1, 17),
  ...over,
})
const project = (over: Partial<Project> = {}): Project => ({
  id: "p1",
  name: "Site A",
  description: "",
  items: [item()],
  tags: ["lab"],
  createdAt: 1,
  updatedAt: 1000,
  ...over,
})

describe("export and import", () => {
  it("round-trips a project, without who owns it or sees it", () => {
    const entry = {
      email: "ben@example.com",
      permission: "view" as const,
      addedAt: 1,
      addedBy: "a",
    }
    const text = exportJson([
      project({ ownerId: "ada", ownerEmail: "ada@example.com", sharedWith: { ben: entry } }),
    ])
    expect(text).not.toMatch(/example\.com|ada|ben/)
    expect(readImport(text)).toEqual([project()])
  })

  it("reads the older formats: a bare list, one project, and no dates", () => {
    expect(readImport(JSON.stringify([project()]))).toHaveLength(1)
    expect(readImport(JSON.stringify(project()))).toHaveLength(1)
    const [bare] = readImport('{"projects":[{"name":"x","items":[{"name":"y"}]}]}')
    expect(bare.createdAt).toBeGreaterThan(0)
    expect(bare.items[0].createdAt).toBeGreaterThan(0)
  })

  it.each([
    ["not json", "not json", /not JSON/],
    ["another json file", '{"name":"package","version":"1"}', /No projects/],
    ["an empty list", '{"projects":[]}', /No projects/],
    ["null", "null", /No projects/],
  ])("refuses %s", (_name, text, message) => {
    expect(() => readImport(text)).toThrow(message)
  })

  it("changes nothing the second time", () => {
    const first = planImport([project()], [])
    expect(first.outcome).toEqual({ added: 1, updated: 0, unchanged: 0 })
    const again = planImport([project()], first.projects)
    expect(again.projects).toEqual([])
    expect(describeImport(again.outcome)).toBe("1 already here")
  })

  it("puts back what an older backup has, without undoing newer work", () => {
    const here = project({ name: "Renamed", updatedAt: 5000, items: [item({ id: "new" })] })
    const { projects, outcome } = planImport([project()], [here])
    expect(outcome.updated).toBe(1)
    expect(projects[0].name).toBe("Renamed")
    expect(projects[0].items.map((i) => i.id).sort()).toEqual(["i1", "new"])
  })

  it("exports a shared project under its own id, not the one it has beside the user's", () => {
    const theirs = { ...project(), id: "ada-p1", projectPath: "users/ada/projects/p1" }
    expect(readImport(exportJson([theirs]))[0].id).toBe("p1")
  })

  it("names the file after the project", () => {
    expect(fileSlug("Site A / DC-1")).toBe("site-a-dc-1")
    expect(fileSlug("///")).toBe("project")
  })
})

describe("the report for a ticket", () => {
  const report = (...items: ProjectItem[]) =>
    projectReport(project({ items }), new Date(Date.UTC(2026, 11, 2, 17)))

  it("groups by tool and puts inputs before results", () => {
    const text = report(
      item({
        data: {
          result: { usable: 254, hosts: ["192.0.2.1", "192.0.2.2"] },
          input: { address: "192.0.2.0", prefix: 24 },
        },
        notes: "Agreed with the site",
        href: "/tools/subnet-calculator/?ip=192.0.2.0&prefix=24",
      }),
      item({ id: "n", type: "other", name: "Call the ISP", notes: "Ref 12" }),
      item({ id: "s", name: "Guest LAN" })
    )
    expect(text.match(/^#+ .*$/gm)).toEqual([
      "# Site A",
      "## Subnet Calculator",
      "### Office LAN",
      "### Guest LAN",
      "## Notes",
      "### Call the ISP",
    ])
    expect(text.indexOf("**Inputs**")).toBeLessThan(text.indexOf("**Results**"))
    expect(text).toContain("| Address | 192.0.2.0 |")
    expect(text).toContain("| Hosts | 192.0.2.1, 192.0.2.2 |")
    expect(text).toContain("/tools/subnet-calculator/?ip=192.0.2.0&prefix=24")
    expect(text).toContain("Agreed with the site")
  })

  it("says in one line what an address is not", () => {
    const text = report(
      item({
        data: {
          results: { isPrivate: true, isLoopback: false, isLinkLocal: false, reachable: false },
        },
      })
    )
    expect(text).toContain("| Is | private |")
    expect(text).toContain("| Is not | loopback, link local |")
    expect(text).toContain("| Reachable | no |")
  })

  it("draws a list of records as a table", () => {
    const text = report(
      item({
        data: {
          subnets: [
            { name: "A", size: 62 },
            { name: "B|C", size: 30 },
          ],
        },
      })
    )
    expect(text).toMatch(/\| Name \| Size \|\n\| --- \| --- \|\n\| A \| 62 \|\n\| B\\\|C \| 30 \|/)
  })

  it("keeps the number of a vlan, and drops the row key beside it", () => {
    const vlans = [{ id: 12, rowId: "r1", name: "Staff", subnets: ["10.0.12.0/24"] }]
    expect(report(item({ data: { vlans } }))).toContain("| 12 | Staff | 10.0.12.0/24 |")
    expect(report(item({ data: { rules: [{ id: "x1", action: "deny" }] } }))).not.toContain("x1")
  })

  it("does not present a field nobody set as an answer", () => {
    const text = report(item({ data: { time: null, port: "", seconds: 19480.51948051948 } }))
    expect(text).not.toMatch(/Time|Port|none/)
    expect(text).toContain("| Seconds | 19480.519 |")
  })

  it("links to the tool only when the address brings the settings along", () => {
    expect(report(item({ href: "/tools/subnet-calculator/" }))).not.toContain("open in")
  })

  it("keeps multi-line output in a fence it cannot break out of", () => {
    const text = report(item({ data: { config: "a\n```\nb" } }))
    expect(text).toContain("````\na\n```\nb\n````")
  })

  it("does not let a saved name become markup", () => {
    const text = report(item({ name: "<img src=x> [a](http://b) # c" }))
    expect(text).toContain("### \\<img src=x\\> \\[a\\](http://b) \\# c")
  })

  it("keeps the markdown of a note, and none of its html", () => {
    const text = report(item({ notes: "**down** \\<img src=x>" }))
    expect(text).toContain("**down** \\\\\\<img src=x\\>")
  })

  it("gives a saved report as it was, with nothing in it read as markup", () => {
    const text = report(
      item({
        type: "report",
        name: "example.com",
        href: "/tools/ssl-checker/?host=example.com",
        data: {
          summary: "Trusted until <1 March>",
          text: "Issuer: R11",
          table: "days_left,Host\r\n75,a|b\r\n",
          kept: "the first 1 of 9 rows",
        },
      })
    )
    expect(text).toContain("## SSL/TLS Checker")
    expect(text).toContain("/tools/ssl-checker/?host=example.com")
    expect(text).toContain("Trusted until \\<1 March\\>")
    expect(text).toContain("```\nIssuer: R11\n```")
    expect(text).toContain("| Days left | Host |\n| --- | --- |\n| 75 | a\\|b |")
    expect(text).toContain("Only the first 1 of 9 rows were kept.")
  })

  it("survives a report that holds something else", () => {
    const data = { summary: 7, text: ["x"], table: null }
    expect(report(item({ type: "report", data }))).toContain("### Office LAN")
  })

  it("leaves secrets out", () => {
    const text = report(
      item({
        data: { ssid: "Office", password: "hunter2", qr: "WIFI:T:WPA;S:Office;P:hunter2;;" },
      })
    )
    expect(text).toContain("Office")
    expect(text).not.toContain("hunter2")
  })

  it.each(OSPF_PLATFORMS.map(({ id }) => id))("leaves the keys of a %s config out", (os) => {
    const ospf = "Gi0/1 area 0 md5 1 k3y\nGi0/2 area 0 password pl4in"
    const generatedConfig = planOspf({ ospf, os }).config
    expect(generatedConfig).toMatch(/k3y[\s\S]*pl4in|pl4in[\s\S]*k3y/)
    const text = report(item({ type: "routing", data: { inputs: { ospf, os }, generatedConfig } }))
    expect(text).toContain("Gi0/1 area 0 md5 left out of this report")
    expect(text).not.toMatch(/k3y|pl4in/)
  })

  it("keeps the words of an acl comment, which hold no key", () => {
    const comment = "Self-service password reset portal"
    const rule = { action: "permit", protocol: "tcp", port: "443", comment }
    const generatedConfig = `-A EDGE-IN -p tcp --comment '${comment}' -j ACCEPT`
    const text = report(item({ type: "acl", data: { rules: [rule], generatedConfig } }))
    expect(text).toContain(generatedConfig)
    expect(text).toContain(`| ${comment} |`)
  })

  it.each(VLAN_PLATFORMS.map((platform) => [platform.id, platform] as const))(
    "leaves the key in a port note out of a %s config, and no quote open",
    (_, platform) => {
      const portList = "Gi1/0/1 access 10 # psk Zq9 b"
      const { vlans } = parseVlans("10 A 192.0.2.0/24")
      const built = platform.build({ vlans, ports: parsePorts(portList).ports, dns: [] })
      const config = [built.ports, built.gateways, built.dhcp].join("\n")
      const text = report(item({ type: "vlan", data: { portList, config } }))
      expect(text).toContain("# psk left out of this report")
      expect(text).not.toContain("Zq9")
      for (const line of text.split("\n")) expect(line.split('"').length % 2, line).toBe(1)
    }
  )

  it("leaves out the key an older routing item has in a field of its own", () => {
    const areas = [{ type: "stub", authKeyId: "1", authKey: "k3y" }]
    const text = report(item({ type: "routing", data: { protocol: "ospf", config: { areas } } }))
    expect(text).toContain("| stub | 1 | left out of this report |")
  })

  it.each<[ProjectItem["type"], string, Record<string, unknown>, boolean]>([
    [
      "routing",
      "tab=ospf&process=77",
      { inputs: { process: "77", ospf: "10.0.0.0/8 area 0" } },
      false,
    ],
    ["routing", "tab=ospf&process=77&ospf=", { inputs: { process: "77", ospf: "x" } }, false],
    ["routing", "tab=ospf&process=77", { inputs: { process: "77", ospf: undefined } }, true],
    ["acl", "rules=&name=A", { rules: [{ action: "deny" }] }, false],
    ["vlan", "vlans=&ports=", { vlanList: "10 A", portList: "" }, false],
    ["vlan", "vlans=10+A&ports=", { vlanList: "10 A", portList: "" }, true],
    ["vlan", "vendor=junos", { vlanList: "10 A", portList: "x" }, true],
  ])("links a %s item saved at ?%s only when that opens the item", (type, query, data, linked) => {
    const href = `${itemLink({ type })!.href}?${query}`
    const text = report(item({ type, data, href }))
    expect(text.includes("open in")).toBe(linked)
  })

  it.each([
    ["cidr-workbench/?op=merge&a=", false],
    ["cidr-workbench/?op=compare&a=192.0.2.0%2F24&b=", false],
    ["cidr-workbench/?a=192.0.2.0%2F24&b=", true],
    ["hash-generator/?mode=file", false],
    ["http-headers/?from=DE", false],
    ["http-headers/?url=example.com&from=DE", true],
    // an empty field is part of the question here
    ["network-calculator/?bandwidth=1+Gbps&loss=", true],
  ])("links a report saved at %s only when that holds what went in", (address, linked) => {
    const data = { summary: "s", text: "", table: "" }
    const text = report(item({ type: "report", data, href: `/tools/${address}` }))
    expect(text.includes("open in")).toBe(linked)
  })
})

describe("search", () => {
  const lab = project({
    description: "Core refresh",
    items: [
      item({ id: "a", data: { cidr: "10.20.0.0/16" } }),
      item({ id: "b", name: "Edge ACL", type: "acl", notes: "vendor ticket" }),
    ],
  })

  it("looks in names, notes, tags and saved results", () => {
    for (const words of [
      "site a",
      "LAB",
      "refresh",
      "10.20.0",
      "vendor",
      "acl edge",
      "subnet",
      "",
    ]) {
      expect(matchesProject(lab, words), words).toBe(true)
    }
    expect(matchesProject(lab, "10.21.0")).toBe(false)
    expect(matchesProject(lab, "vendor 10.20.0"), "two items do not make one match").toBe(false)
  })

  it("takes words from the project and from one of its items together", () => {
    expect(matchesProject(lab, "site vendor")).toBe(true)
    expect(matchingItems(lab, "site vendor")?.map((i) => i.id)).toEqual(["b"])
  })

  it("does not match the names of the fields a tool saves, and reads a backslash", () => {
    expect(matchesProject(lab, "cidr")).toBe(false)
    const user = project({ items: [item({ data: { who: "CORP\\jdoe" } })] })
    expect(matchesProject(user, "corp\\jdoe")).toBe(true)
  })

  it("narrows the items only when an item is what matched", () => {
    expect(matchingItems(lab, "vendor")?.map((i) => i.id)).toEqual(["b"])
    expect(matchingItems(lab, "core refresh")).toBeNull()
    expect(matchingItems(lab, "")).toBeNull()
  })
})
