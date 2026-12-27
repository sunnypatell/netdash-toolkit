import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import {
  categories,
  getToolBySlug,
  isOffline,
  offlineToolCount,
  searchTools,
  getRelatedTools,
  relatedToolTable,
  RELATED_MAX,
  tools,
} from "@/lib/tool-registry"
import { TOOL_ALIASES } from "@/lib/tool-search"
import { toolModulePath } from "../load-tool"

// architectural rules, not behaviour: anything that can drift from the registry gets a test

const repoRoot = join(__dirname, "../..")
const toolsDir = join(repoRoot, "components/tools")
const routesDir = join(repoRoot, "app/(shell)/tools")

// shared component directories under components/tools, so they have no registry entry
const SHARED_DIRS = new Set(["shared"])

const sourceOf = (slug: string) => {
  const parts: string[] = []

  const path = join(toolsDir, `${slug}.tsx`)
  if (existsSync(path)) parts.push(readFileSync(path, "utf8"))

  // both are read, never one or the other: stopping at the shell hid all 24 panel files below
  const dir = join(toolsDir, slug)
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (f.endsWith(".tsx")) parts.push(readFileSync(join(dir, f), "utf8"))
    }
  }

  return parts.length > 0 ? parts.join("\n") : null
}

const NETWORK_CALL =
  /\bfetch\s*\(|(?:=|\?\?)\s*fetch\b|\b(?:requestRaw|getJson|getText)\s*(?:<[^>()]*>)?\(|\brequest\s*<|\belectronNetwork\.|\brunDesktop\s*(?:<[^>()]*>)?\(|new (?:WebSocket|EventSource|RTCPeerConnection|XMLHttpRequest)\b/

// where the helpers are defined, plus the vendor list, which is a file on this site
const PLUMBING = new Set(["lib/net/request.ts", "lib/desktop.ts", "lib/oui/load.ts"])

// a tool that needs the network reaches it through modules, so the check walks its imports
const FOLLOWED = /^(?:components\/(?:tools|net)|lib)\//

function resolveModule(spec: string, from: string): string | null {
  const base = spec.startsWith("@/")
    ? join(repoRoot, spec.slice(2))
    : spec.startsWith(".")
      ? join(dirname(from), spec)
      : null
  if (!base) return null
  return (
    [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find(
      existsSync
    ) ?? null
  )
}

const pathOf = (file: string) => relative(repoRoot, file).replaceAll("\\", "/")

function networkCallers(entry: string): string[] {
  const seen = new Set<string>()
  const found: string[] = []
  const queue = [entry]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const src = readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, "")
    const callsRequest = /\brequest\b[^;]*from "[^"]*\/request"/.test(src)
    if (!PLUMBING.has(pathOf(file)) && (callsRequest || NETWORK_CALL.test(src)))
      found.push(pathOf(file))
    const specs = [
      ...src.matchAll(/^(?:import|export)\s+(?!type\b)[^"]*?from\s+"([^"]+)"/gm),
      ...src.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g),
    ]
    for (const [, spec] of specs) {
      const next = resolveModule(spec, file)
      if (next && FOLLOWED.test(pathOf(next))) queue.push(next)
    }
  }
  return found
}

describe("tool registry", () => {
  it("has a unique slug per tool", () => {
    const slugs = tools.map((t) => t.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it("points every tool at a component file that exists", () => {
    for (const tool of tools) {
      expect(sourceOf(tool.slug), `${tool.slug} has no component file`).not.toBeNull()
    }
  })

  it("references a category that exists", () => {
    const ids = new Set(categories.map((c) => c.id))
    for (const tool of tools) {
      expect(ids.has(tool.category), `${tool.slug} -> ${tool.category}`).toBe(true)
    }
  })

  it("gives every tool searchable keywords", () => {
    for (const tool of tools) {
      expect(tool.keywords.length, `${tool.slug} has no keywords`).toBeGreaterThan(0)
    }
  })

  it("leaves no orphaned tool component outside the registry", () => {
    // network-analyzer was unreachable for months, and a panel directory can go orphaned the same way
    const registered = new Set(tools.map((t) => t.slug))
    const onDisk = readdirSync(toolsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() || entry.name.endsWith(".tsx"))
      .map((entry) => entry.name.replace(/\.tsx$/, ""))
    const orphans = onDisk.filter((name) => !registered.has(name) && !SHARED_DIRS.has(name))
    expect(orphans, `unreachable tool components: ${orphans.join(", ")}`).toEqual([])
  })

  it("gives every tool exactly one shape on disk", () => {
    // two agents once shipped both conventions, leaving six tools whose panel directory went unread
    const both = tools
      .map((t) => t.slug)
      .filter(
        (name) => existsSync(join(toolsDir, `${name}.tsx`)) && existsSync(join(toolsDir, name))
      )
    expect(both, `both a file and a directory: ${both.join(", ")}`).toEqual([])
  })

  it("declares projectItemType for exactly the tools that save to a project", () => {
    // the registry promised persistence for 12 tools that never rendered SaveToProject
    const inSource = (slug: string) => {
      const source = sourceOf(slug) ?? ""
      if (source.includes("<SaveReport")) return "report"
      return /<SaveToProject\s[^>]*?itemType="([^"]+)"/.exec(source)?.[1]
    }
    for (const { slug, projectItemType } of tools) {
      expect(projectItemType, slug).toBe(inSource(slug))
    }
  })

  it("lets every tool with an export save too, unless there is nothing to keep", () => {
    const secrets = ["password-generator", "url-encoder"]
    const rewrites = ["data-unit-converter", "mac-formatter", "timestamp-converter"]
    const samples = ["lorem-generator", "regex-tester"]
    const references = ["cidr-reference", "port-reference", "protocol-reference", "reference-hub"]
    const cannot = tools
      .filter((t) => !t.projectItemType && sourceOf(t.slug)?.includes("<ExportMenu"))
      .map((t) => t.slug)
    expect(cannot.sort()).toEqual([...secrets, ...rewrites, ...samples, ...references].sort())
  })

  it("declares runtime.offline=false for exactly the tools that do network i/o", () => {
    // derived from the source: the dashboard advertised "100% offline" while 12 tools called fetch
    const mismatches: string[] = []
    for (const tool of tools) {
      const callers = networkCallers(toolModulePath(tool.slug))
      const doesIO = callers.length > 0
      const declaredOffline = tool.runtime?.offline !== false
      if (doesIO && declaredOffline) {
        mismatches.push(`${tool.slug}: declared offline but reaches ${callers[0]}`)
      }
      if (!doesIO && !declaredOffline) {
        mismatches.push(`${tool.slug}: declared non-offline but does no network i/o`)
      }
    }
    expect(mismatches, mismatches.join("; ")).toEqual([])
  })

  it("says where the data goes for every non-offline tool", () => {
    // a desktop-only local call reaches no third party, so the capability is the honest disclosure
    for (const tool of tools.filter((t) => t.runtime?.offline === false)) {
      const disclosed =
        (tool.runtime?.thirdParty?.length ?? 0) + (tool.runtime?.desktopOnly?.length ?? 0)
      expect(disclosed, `${tool.slug} does i/o but discloses no destination`).toBeGreaterThan(0)
    }
  })

  // arin and ripe pass the question on to whichever registry holds the address
  it.each(["lookup", "whois-lookup"])("%s names every registry an address can reach", (slug) => {
    const sent = getToolBySlug(slug)?.runtime?.thirdParty
    for (const registry of ["arin.net", "db.ripe.net", "apnic.net", "lacnic.net", "afrinic.net"]) {
      expect(sent).toContain(`rdap.${registry}`)
    }
    expect(sent).toContain("the national address registry")
  })

  it("counts offline tools honestly", () => {
    expect(offlineToolCount()).toBe(tools.filter(isOffline).length)
    expect(offlineToolCount()).toBeLessThan(tools.length)
  })

  it("finds tools by label, description, and keyword", () => {
    expect(searchTools("subnet").some((t) => t.slug === "subnet-calculator")).toBe(true)
    expect(searchTools("jwt").some((t) => t.slug === "jwt-decoder")).toBe(true)
    expect(searchTools("")).toEqual([])
  })

  it.each([
    ["my ip", "my-connection"],
    ["what is my ip", "my-connection"],
    ["what's my ip address?", "my-connection"],
    ["ip", "my-connection"],
    ["public ip", "my-connection"],
    ["ip lookup", "lookup"],
    ["geoip", "lookup"],
    ["asn", "lookup"],
    ["bgp looking glass", "lookup"],
    ["whois", "whois-lookup"],
    ["who is", "whois-lookup"],
    ["domain expiry", "whois-lookup"],
    ["dns", "dns-tools"],
    ["dns lookup", "dns-tools"],
    ["nslookup", "dns-tools"],
    ["dig", "dns-tools"],
    ["reverse dns", "dns-tools"],
    ["mx record", "dns-tools"],
    ["dns propagation", "dns-propagation"],
    ["whatsmydns", "dns-propagation"],
    ["ping", "ping-traceroute"],
    ["mtr", "ping-traceroute"],
    ["trace route", "ping-traceroute"],
    ["travceroute", "ping-traceroute"],
    ["packet loss", "ping-traceroute"],
    ["speed test", "speed-test"],
    ["speedtest", "speed-test"],
    ["bufferbloat", "speed-test"],
    ["port checker", "port-scanner"],
    ["open port", "port-scanner"],
    ["portscan", "port-scanner"],
    ["port numbers", "port-reference"],
    ["is it down", "network-tester"],
    ["internet not working", "network-tester"],
    ["http headers", "http-headers"],
    ["curl", "http-headers"],
    ["csp", "security-headers"],
    ["unshorten", "redirect-checker"],
    ["ssl", "ssl-checker"],
    ["tls cert", "ssl-checker"],
    ["ssl certificate checker", "ssl-checker"],
    ["csr decoder", "certificate-decoder"],
    ["pem", "certificate-decoder"],
    ["spf", "email-diagnostics"],
    ["dmarc", "email-diagnostics"],
    ["dmarc generator", "dns-record-builder"],
    ["email header", "email-header-analyzer"],
    ["blacklist", "blocklist-check"],
    ["subdomain", "subdomain-finder"],
    ["typosquatting", "lookalike-domains"],
    ["cve", "cve-lookup"],
    ["defang", "ioc-extractor"],
    ["subnet", "subnet-calculator"],
    ["ipcalc", "subnet-calculator"],
    ["subent", "subnet-calculator"],
    ["sunbet calculater", "subnet-calculator"],
    ["  Subnet   Calculator ", "subnet-calculator"],
    ["cidr", "subnet-calculator"],
    ["vlsm", "vlsm-planner"],
    ["supernet", "cidr-workbench"],
    ["range to cidr", "cidr-workbench"],
    ["wildcard mask", "subnet-mask-converter"],
    ["ip to binary", "ip-converter"],
    ["ipv6", "ipv6-tools"],
    ["mac lookup", "oui-lookup"],
    ["mac address vendor", "oui-lookup"],
    ["oui", "oui-lookup"],
    ["arp", "conflict-checker"],
    ["vlan", "vlan-manager"],
    ["ospf", "routing-tools"],
    ["acl", "acl-generator"],
    ["mtu", "mtu-calculator"],
    ["wifi", "wireless-tools"],
    ["wi-fi qr code", "wifi-qr"],
    ["option 43", "dhcp-options"],
    ["fibre loss", "cable-calculator"],
    ["sla", "uptime-calculator"],
    ["pcap", "packet-decoder"],
    ["md5", "hash-generator"],
    ["jwt", "jwt-decoder"],
    ["base64", "base64-encoder"],
    ["epoch", "timestamp-converter"],
    ["crontab", "cron-parser"],
    ["regex", "regex-tester"],
    ["json", "json-formatter"],
    ["uuid", "random-generator"],
    ["user agent", "user-agent-parser"],
    ["http status codes", "reference-hub"],
    ["nxdomain", "reference-hub"],
    ["tcp flags", "reference-hub"],
    ["osi model", "reference-hub"],
    ["bgp community", "reference-hub"],
    ["administrative distance", "reference-hub"],
    ["header diagram", "protocol-reference"],
    ["tcp throughput", "network-calculator"],
    ["why is my 10g slow", "network-calculator"],
    ["long fat network", "network-calculator"],
    ["error budget", "uptime-calculator"],
    ["composite sla", "uptime-calculator"],
    ["mss clamp", "mtu-calculator"],
    ["pppoe mtu", "mtu-calculator"],
    ["octal ip", "ip-converter"],
    ["ula generator", "ipv6-tools"],
    ["uuid v7", "random-generator"],
    ["random port", "random-generator"],
    ["am i using a vpn", "my-connection"],
    ["is my site down", "network-tester"],
    ["1500 mtu", "mtu-calculator"],
    ["whois google", "whois-lookup"],
    ["5GHz channel 36", "wireless-tools"],
    ["ping 8.8", "ping-traceroute"],
    ["is this link safe", "redirect-checker"],
    ["merge subnets", "cidr-workbench"],
    ["ssh port", "port-reference"],
    ["qos", "reference-hub"],
    ["base32 decode", "base64-encoder"],
    ["base58", "base64-encoder"],
    ["hex to text", "base64-encoder"],
    ["passphrase generator", "password-generator"],
    ["wi-fi key", "password-generator"],
    ["repair json", "json-formatter"],
    ["jsonpath", "json-formatter"],
    ["yaml", "json-formatter"],
    ["csv to json", "json-formatter"],
    ["md5 checksum", "hash-generator"],
    ["sha256sums", "hash-generator"],
    ["stix", "ioc-extractor"],
    ["defang ip", "ioc-extractor"],
    ["routing table lookup", "routing-tools"],
    ["lookup route", "routing-tools"],
    ["longest prefix match", "routing-tools"],
    ["when does my certificate expire", "ssl-checker"],
    ["certificate expires", "ssl-checker"],
    ["ssl certificate", "ssl-checker"],
    ["certificate", "ssl-checker"],
    ["your connection is not private", "ssl-checker"],
    ["csr", "certificate-decoder"],
    ["x509", "certificate-decoder"],
    ["decode certificate", "certificate-decoder"],
    ["read a pem file", "certificate-decoder"],
    ["why does my mail go to spam", "email-diagnostics"],
    ["is this email a scam", "email-header-analyzer"],
    ["check if a domain is taken", "whois-lookup"],
    ["how old is this domain", "whois-lookup"],
    ["who hosts this website", "lookup"],
    ["trace an ip address", "lookup"],
    ["website to ip address", "dns-tools"],
    ["who is my internet provider", "my-connection"],
    ["cant connect to the internet", "network-tester"],
    ["test latency", "ping-traceroute"],
    ["check hsts", "security-headers"],
    ["is my website secure", "security-headers"],
    ["is this website safe", "blocklist-check"],
    ["check if ip is in range", "cidr-workbench"],
    ["block an ip on cisco", "acl-generator"],
    ["unknown device on my wifi", "oui-lookup"],
    ["how long to copy 1tb", "bandwidth-calculator"],
    ["list of ports", "port-reference"],
    ["convert utc to est", "timestamp-converter"],
  ])("ranks %j to %s first", (query, slug) => {
    expect(searchTools(query)[0]?.slug).toBe(slug)
  })

  it("matches words from their start, so dummy text is not an ip tool", () => {
    for (const query of ["my ip", "ip", "ip address", "what is my ip"])
      expect(searchTools(query).map((t) => t.slug)).not.toContain("lorem-generator")
  })

  it("finds the tool while its name is still being typed", () => {
    for (const [query, slug] of [
      ["sub", "subnet-calculator"],
      ["tracer", "ping-traceroute"],
      ["dn", "dns-tools"],
      ["whoi", "whois-lookup"],
    ])
      expect(
        searchTools(query)
          .slice(0, 4)
          .map((t) => t.slug),
        query
      ).toContain(slug)
  })

  it("finds every tool by its own name first", () => {
    for (const tool of tools) {
      expect(searchTools(tool.title)[0]?.slug, tool.title).toBe(tool.slug)
      expect(searchTools(tool.label)[0]?.slug, tool.label).toBe(tool.slug)
    }
  })

  it("keeps an alias list for real tools only, one tool per phrase", () => {
    for (const slug of Object.keys(TOOL_ALIASES)) expect(getToolBySlug(slug), slug).toBeDefined()
    const phrases = Object.values(TOOL_ALIASES).flatMap((list) => list.split("|"))
    const repeated = phrases.filter((phrase, i) => phrases.indexOf(phrase) !== i)
    expect(repeated).toEqual([])
  })

  it("lets every word count when a tool has them all, and falls back to the known ones", () => {
    const both = searchTools("tls certificate").map((t) => t.slug)
    expect(both[0]).toBe("ssl-checker")
    expect(both).not.toContain("mtu-calculator")
    expect(searchTools("dns zzzz")[0]?.slug).toBe("dns-tools")
    expect(searchTools("zzzz qqqq")).toEqual([])
  })

  it("keeps typo tolerance off short words, where one edit reaches anything", () => {
    expect(searchTools("ipz")).toEqual([])
  })

  it("says where to go next from every tool", () => {
    const missing = tools.filter((t) => !relatedToolTable[t.slug]).map((t) => t.slug)
    expect(missing).toEqual([])
    const linked = new Set(Object.values(relatedToolTable).flat())
    // nothing sensible follows from these, so nothing points at them
    const leaves: string[] = []
    const orphans = tools.map((t) => t.slug).filter((s) => !linked.has(s) && !leaves.includes(s))
    expect(orphans, "no tool leads here").toEqual([])
  })

  it("curates related tools from real slugs, never the tool itself", () => {
    for (const [slug, related] of Object.entries(relatedToolTable)) {
      expect(getToolBySlug(slug), slug).toBeDefined()
      expect(related, slug).not.toContain(slug)
      expect(new Set(related).size, `${slug} lists a tool twice`).toBe(related.length)
      for (const r of related) expect(getToolBySlug(r), `${slug} -> ${r}`).toBeDefined()
    }
  })

  it("shows a list worth reading and no longer than that", () => {
    for (const tool of tools) {
      const related = getRelatedTools(tool)
      expect(related.length, tool.slug).toBeGreaterThanOrEqual(2)
      expect(related.length, tool.slug).toBeLessThanOrEqual(RELATED_MAX)
    }
  })

  it("resolves a tool by slug", () => {
    expect(getToolBySlug("subnet-calculator")?.title).toBeTruthy()
    expect(getToolBySlug("does-not-exist")).toBeUndefined()
  })
})

describe("every tool has exactly one route", () => {
  const routes = readdirSync(routesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)

  it("registry and routes agree", () => {
    expect(routes.length, "no routes, so this proves nothing").toBeGreaterThan(0)
    expect(routes.sort()).toEqual(tools.map((t) => t.slug).sort())
  })

  it("each route renders its own tool under its own metadata", () => {
    for (const slug of routes) {
      const page = readFileSync(join(routesDir, slug, "page.tsx"), "utf8")
      expect(page, slug).toContain(`toolMetadata("${slug}")`)
      expect(page, slug).toContain(`<ToolShell slug="${slug}">`)
      expect(page, slug).toContain(`@/components/tools/${slug}"`)
    }
  })
})
