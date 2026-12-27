import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearCache } from "@/lib/net/cache"
import {
  SUBDOMAIN_SOURCES,
  askSource,
  compareNames,
  mergeNames,
  normalizeName,
  sourceById,
} from "@/lib/net/providers/subdomains"
import { checkHost, claimableService, wildcardProbe } from "@/lib/net/providers/subdomain-dns"

const never = new AbortController().signal

beforeEach(() => clearCache())
afterEach(() => vi.unstubAllGlobals())

describe("normalizeName", () => {
  it("cleans up what the sources really send", () => {
    expect(normalizeName("*.API.Example.com.", "example.com")).toEqual({
      name: "api.example.com",
      wildcard: true,
    })
    expect(normalizeName("http://www.example.com/x", "example.com")?.name).toBe("www.example.com")
    expect(normalizeName("_dmarc.example.com", "example.com")?.name).toBe("_dmarc.example.com")
  })

  it("drops names of other domains, lookalikes included, and email addresses", () => {
    expect(normalizeName("example.org", "example.com")).toBeNull()
    expect(normalizeName("notexample.com", "example.com")).toBeNull()
    expect(normalizeName("admin@mail.example.com", "example.com")).toBeNull()
  })
})

describe("mergeNames", () => {
  it("folds sources, keeps the latest date and remembers wildcards", () => {
    const rows = mergeNames("example.com", [
      { id: "thc", found: [{ name: "api.example.com", seen: "2025-01-01" }] },
      {
        id: "certspotter",
        found: [
          { name: "*.api.example.com", seen: "2026-06-01" },
          { name: "example.com" },
          { name: "example.net" },
        ],
      },
    ])
    expect(rows).toEqual([
      { name: "example.com", wildcard: false, sources: ["certspotter"] },
      {
        name: "api.example.com",
        wildcard: true,
        sources: ["thc", "certspotter"],
        lastSeen: "2026-06-01",
      },
    ])
  })

  it("sorts a host next to the ones below it, numbers in order", () => {
    const names = ["b.a.x.com", "x.com", "b.x.com", "h10.x.com", "a.x.com", "h9.x.com"]
    expect([...names].sort(compareNames)).toEqual([
      "x.com",
      "a.x.com",
      "b.a.x.com",
      "b.x.com",
      "h9.x.com",
      "h10.x.com",
    ])
  })
})

describe("sources", () => {
  const respond = (reply: (url: string, init?: RequestInit) => unknown) => {
    const spy = vi.fn(async (url: string, init?: RequestInit) => {
      const body = reply(url, init)
      return new Response(typeof body === "string" ? body : JSON.stringify(body))
    })
    vi.stubGlobal("fetch", spy)
    return spy
  }

  it("asks only the two quick ones by default", () => {
    expect(SUBDOMAIN_SOURCES.filter((source) => !source.extra).map((source) => source.id)).toEqual([
      "thc",
      "certspotter",
    ])
  })

  it("pages through ip.thc.org without setting a header that needs a preflight", async () => {
    const spy = respond((_url, init) => {
      const { page_state: state } = JSON.parse(String(init?.body)) as { page_state?: string }
      const from = state ? 100 : 0
      const size = state ? 20 : 100
      return {
        matching_records: 120,
        domains: Array.from({ length: size }, (_, i) => ({
          domain: `h${from + i}.example.com`,
          last_seen_on: "2026-12-06",
        })),
        next_page_state: state ? "" : "next",
      }
    })
    const { found, note } = await sourceById("thc").load("example.com", never)
    expect(found).toHaveLength(120)
    expect(note).toBeUndefined()
    expect(spy).toHaveBeenCalledTimes(2)
    for (const [, init] of spy.mock.calls) expect(init?.headers).toBeUndefined()
  })

  it("asks again after a list that was cut short, and keeps a whole one", async () => {
    let calls = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        if (++calls === 2) throw new TypeError("Failed to fetch")
        return new Response(
          JSON.stringify({
            matching_records: 2,
            domains: [{ domain: `h${calls}.example.com` }],
            next_page_state: "next",
          })
        )
      })
    )
    const ask = () => askSource(sourceById("thc"), "example.com", never)
    expect((await ask()).note).toBe("stopped at 1 of 2 names")
    expect((await ask()).note).toBeUndefined()
    await ask()
    expect(calls).toBe(4)
  })

  it("switches to one download for a long list and says what is missing", async () => {
    const spy = respond((url) =>
      url.includes("/download")
        ? "a.example.com\nb.example.com\n"
        : { matching_records: 61_000, domains: [], next_page_state: "next" }
    )
    const { found, note } = await sourceById("thc").load("example.com", never)
    expect(mergeNames("example.com", [{ id: "thc", found }])).toHaveLength(2)
    expect(note).toContain("of 61,000")
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it("does not read an empty crt.sh list as no subdomains", async () => {
    respond(() => [])
    await expect(sourceById("crtsh").load("example.com", never)).rejects.toThrow(/empty list/)
  })

  it("sees hackertarget's daily limit behind its status 200", async () => {
    respond(() => "API count exceeded - Increase Quota with Membership")
    await expect(sourceById("hackertarget").load("example.com", never)).rejects.toMatchObject({
      kind: "rate-limited",
    })
  })
})

describe("checkHost", () => {
  type Zone = Record<string, { Status?: number; Answer?: [type: number, data: string][] }>

  // name, or name and type, to answer; anything else does not exist
  function stubDns(zone: Zone) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const query = new URL(url).searchParams
        const name = query.get("name") ?? ""
        const wanted = query.get("type") === "AAAA" ? 28 : query.get("type") === "NS" ? 2 : 1
        const entry = zone[`${name} ${query.get("type")}`] ?? zone[name] ?? { Status: 3 }
        const Answer = (entry.Answer ?? [])
          .filter(([type]) => type === 5 || type === wanted)
          .map(([type, data]) => ({ name, type, TTL: 60, data }))
        return new Response(JSON.stringify({ Status: entry.Status ?? 0, Answer }))
      })
    )
  }

  const noWildcard = async () => null

  it("tells an answer from a wildcard's answer", async () => {
    stubDns({ "www.example.com": { Answer: [[1, "192.0.2.1"]] } })
    const wildcard = async () => ({ addresses: ["192.0.2.1"] })
    expect((await checkHost("www.example.com", noWildcard, never)).state).toBe("resolves")
    expect((await checkHost("www.example.com", wildcard, never)).state).toBe("catch-all")
    expect((await checkHost("gone.example.com", noWildcard, never)).state).toBe("missing")
  })

  it("knows a wildcard by its alias when a balancer changes the addresses", async () => {
    stubDns({
      "www.example.com": {
        Answer: [
          [5, "lb.example.net."],
          [1, "192.0.2.7"],
        ],
      },
    })
    const wildcard = async () => ({ addresses: ["192.0.2.1"], cname: "lb.example.net" })
    expect((await checkHost("www.example.com", wildcard, never)).state).toBe("catch-all")
  })

  it("finds a wildcard at its own level, and never holds it against the domain", async () => {
    const asked: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const name = new URL(url).searchParams.get("name") ?? ""
        asked.push(name)
        const found = name === "example.com" || name.endsWith(".dev.example.com")
        return new Response(
          JSON.stringify(
            found
              ? { Status: 0, Answer: [{ name, type: 1, TTL: 60, data: "192.0.2.1" }] }
              : { Status: 3 }
          )
        )
      })
    )
    const probe = wildcardProbe("example.com")
    expect((await checkHost("a.dev.example.com", probe, never)).state).toBe("catch-all")
    expect((await checkHost("b.dev.example.com", probe, never)).state).toBe("catch-all")
    expect((await checkHost("example.com", probe, never)).state).toBe("resolves")
    expect(new Set(asked).size).toBe(4)
  })

  it("does not take a failed wildcard test for a zone without one, and asks again", async () => {
    let up = false
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const name = new URL(url).searchParams.get("name") ?? ""
        if (name !== "www.example.com" && !up) throw new TypeError("Failed to fetch")
        return new Response(
          JSON.stringify({ Status: 0, Answer: [{ name, type: 1, TTL: 60, data: "192.0.2.1" }] })
        )
      })
    )
    const probe = wildcardProbe("example.com")
    expect((await checkHost("www.example.com", probe, never)).state).toBe("untested")
    up = true
    expect((await checkHost("www.example.com", probe, never)).state).toBe("catch-all")
  })

  it("keeps a resolver failure apart from a name that is gone", async () => {
    stubDns({ "www.example.com": { Status: 2 } })
    expect((await checkHost("www.example.com", noWildcard, never)).state).toBe("unknown")
    // no ipv4 address, and nothing known about ipv6
    stubDns({ "v6.example.com": {}, "v6.example.com AAAA": { Status: 2 } })
    expect((await checkHost("v6.example.com", noWildcard, never)).state).toBe("unknown")
    stubDns({
      "v4.example.com": { Answer: [[1, "192.0.2.1"]] },
      "v4.example.com AAAA": { Status: 2 },
    })
    expect((await checkHost("v4.example.com", noWildcard, never)).state).toBe("resolves")
  })

  it("does not take a servfail in the wildcard test for no wildcard", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const name = new URL(url).searchParams.get("name") ?? ""
        const Answer = [{ name, type: 1, TTL: 60, data: "192.0.2.1" }]
        return Response.json(name === "www.example.com" ? { Status: 0, Answer } : { Status: 2 })
      })
    )
    const probe = wildcardProbe("example.com")
    expect((await checkHost("www.example.com", probe, never)).state).toBe("untested")
  })

  it("marks a broken alias to a reusable hosting name as worth checking", async () => {
    stubDns({
      "old.example.com": { Status: 3, Answer: [[5, "gone.azurewebsites.net."]] },
      "azurewebsites.net": { Answer: [[2, "ns1.example.net."]] },
    })
    expect(await checkHost("old.example.com", noWildcard, never)).toMatchObject({
      state: "dangling",
      cname: "gone.azurewebsites.net",
      worthChecking: expect.stringContaining("Azure App Service"),
    })
  })

  it("marks an alias into a domain nobody holds, and leaves other broken aliases alone", async () => {
    stubDns({
      "a.example.com": { Status: 3, Answer: [[5, "cdn.lapsed-example.net."]] },
      "b.example.com": { Status: 3, Answer: [[5, "gone.live-example.net."]] },
      "live-example.net": { Answer: [[2, "ns1.example.net."]] },
    })
    expect((await checkHost("a.example.com", noWildcard, never)).worthChecking).toContain(
      "lapsed-example.net"
    )
    expect(await checkHost("b.example.com", noWildcard, never)).toMatchObject({
      state: "dangling",
      worthChecking: undefined,
    })
  })

  it("matches services on whole labels", () => {
    expect(claimableService("x.github.io")).toBe("GitHub Pages")
    expect(claimableService("notgithub.io")).toBeUndefined()
  })
})
