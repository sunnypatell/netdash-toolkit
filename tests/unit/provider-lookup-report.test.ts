import { describe, expect, it } from "vitest"
import { plain } from "@/components/net/sentence"
import { bulkVerdict, type BulkRow } from "@/components/tools/lookup/bulk-rows"
import {
  MAX_TARGETS,
  readRequest,
  requestText,
  specialAsn,
  specialSpace,
} from "@/components/tools/lookup/request"
import {
  addressFindings,
  addressVerdict,
  asnVerdict,
  prefixVerdict,
  sameOrganization,
} from "@/components/tools/lookup/verdict"
import { targetText } from "@/lib/net/target"

const texts = (input: string) => {
  const request = readRequest(input)
  if (request.kind === "one") return [targetText(request.target)]
  return request.kind === "many" ? request.targets.map(targetText) : request.kind
}

describe("readRequest", () => {
  it("opens one thing directly", () => {
    expect(texts("https://Example.com/login?x=1")).toEqual(["example.com"])
    expect(texts("8.8.8.8/32")).toEqual(["8.8.8.8"])
    expect(texts("hxxp://1.1.1[.]1:8080/a")).toEqual(["1.1.1.1"])
    expect(texts("as13335")).toEqual(["AS13335"])
    expect(texts("  ")).toBe("empty")
  })

  it("reads a pasted list once each, whatever separates it", () => {
    expect(texts("8.8.8.8, 1.1.1.1;8.8.8.8\n2606:4700::1 example.com")).toEqual([
      "8.8.8.8",
      "1.1.1.1",
      "2606:4700::1",
      "example.com",
    ])
  })

  it("takes only addresses out of a log line", () => {
    expect(texts("Dec 24 sshd[22]: Failed password in auth.log from 45.33.32.156 port 22")).toEqual(
      ["45.33.32.156"]
    )
    expect(texts("10.0.0.5:443 -> 1.1.1.1:53, see fw.log")).toEqual(["10.0.0.5", "1.1.1.1"])
  })

  it("finds the address where servers put it in brackets", () => {
    expect(texts("postfix/smtpd[123]: connect from unknown[45.33.32.156]")).toEqual([
      "45.33.32.156",
    ])
    expect(texts("[client 45.33.32.156:51234] AH01630: denied by /etc/x.conf")).toEqual([
      "45.33.32.156",
    ])
    expect(texts("from mx.example.com (mx.example.com [2606:4700::1111]) by mail")).toEqual([
      "2606:4700::1111",
    ])
    expect(texts("[2001:4860:4860::8888]:443 [2606:4700::1111]:53")).toEqual([
      "2001:4860:4860::8888",
      "2606:4700::1111",
    ])
  })

  it("reads a bare number and one inside a sentence as an as number", () => {
    expect(texts("13335")).toEqual(["AS13335"])
    expect(texts("AS13335 announces 1.1.1.0/24 now")).toEqual(["AS13335", "1.1.1.0/24"])
    expect(texts("0")).toBe("invalid")
  })

  it("keeps passwords, tokens and log text out of the url", () => {
    const kept = (input: string) => requestText(readRequest(input))
    expect(kept("https://user:hunter2@example.com/reset?token=abc")).toBe("example.com")
    expect(kept("GET /?key=s3cret from 1.1.1.1 to 8.8.8.8")).toBe("1.1.1.1 8.8.8.8")
    expect(texts(kept("8.8.8.8/24 AS15169 example.com"))).toEqual([
      "8.8.8.0/24",
      "AS15169",
      "example.com",
    ])
  })

  it("explains text with nothing in it", () => {
    const request = readRequest("hello there")
    expect(request).toMatchObject({ kind: "invalid" })
    expect(request.kind === "invalid" && request.error).toContain("8.8.8.8")
  })

  it("caps a long list and says how many it left out", () => {
    const list = Array.from({ length: MAX_TARGETS + 7 }, (_, index) => `11.0.${index}.1`).join(" ")
    const request = readRequest(list)
    expect(request).toMatchObject({ kind: "many", dropped: 7 })
  })
})

describe("special space is answered locally", () => {
  it.each([
    ["10.1.2.3", "private address space", "10.0.0.0/8"],
    ["100.64.9.9", "carrier-grade NAT space", "100.64.0.0/10"],
    ["192.168.0.0/16", "private address space", "192.168.0.0/16"],
    ["198.51.100.7", "reserved for documentation", "198.51.100.0/24"],
    ["224.0.0.251", "multicast space", "224.0.0.0/4"],
    ["fe80::1", "link-local space", "fe80::/10"],
    ["fd12::/48", "private address space", "fd00::/8"],
    ["::1", "loopback space", "::1/128"],
    ["2001:db8::1", "reserved for documentation", "2001:db8::/32"],
    // these blocks are as wide as the ones no registry hands out
    ["224.0.0.0/4", "multicast space", "224.0.0.0/4"],
    ["fe80::/10", "link-local space", "fe80::/10"],
    ["fc00::/7", "private address space", "fc00::/7"],
  ])("%s", (text, says, range) => {
    expect(specialSpace(text)).toMatchObject({ says, range })
  })

  it("leaves public space alone", () => {
    for (const text of ["8.8.8.8", "8.0.0.0/8", "2606:4700::1111", "2001:4860::/32", "1.1.1.0/24"])
      expect(specialSpace(text), text).toBeNull()
  })

  it("does not call a block special because it begins in special space", () => {
    for (const text of ["192.0.0.0/16", "192.0.2.0/23", "192.168.0.0/15", "2001:db8::/31"])
      expect(specialSpace(text), text).toBeNull()
  })

  it("points at the ipv4 address inside a mapped one", () => {
    expect(specialSpace("::ffff:808:808")).toMatchObject({ embedded: "8.8.8.8" })
    expect(specialSpace("::ffff:8.8.8.8")).toMatchObject({ embedded: "8.8.8.8" })
    expect(specialSpace("64:ff9b::101:101")).toMatchObject({ embedded: "1.1.1.1" })
    expect(specialSpace("2002:808:404::1")).toMatchObject({ embedded: "8.8.4.4" })
    // the example address in rfc 4380
    expect(specialSpace("2001:0:4136:e378:8000:63bf:3fff:fdd2")).toMatchObject({
      embedded: "192.0.2.45",
    })
    expect(specialSpace("2002::/16")).toMatchObject({ embedded: null })
  })

  it("does not call the default route part of this network", () => {
    expect(specialSpace("0.0.0.0/0")).toMatchObject({ says: "every IPv4 address there is" })
    expect(specialSpace("2000::/3")).toMatchObject({ says: "1/8 of all IPv6 addresses" })
  })

  it("knows the as numbers nobody holds", () => {
    expect(specialAsn(64512)?.says).toContain("private")
    expect(specialAsn(64500)?.says).toContain("documentation")
    expect(specialAsn(13335)).toBeNull()
  })
})

const route = (name: string) => ({
  prefix: "1.1.1.0/24",
  origins: [{ asn: 13335, holder: { handle: "X", name } }],
  related: [],
  source: "RIPEstat" as const,
})
const nowhere = {
  precision: "none" as const,
  city: null,
  region: null,
  country: null,
  countryCode: null,
  timezone: null,
  latitude: null,
  longitude: null,
  accuracyKm: null,
  source: "GeoJS" as const,
}

describe("address verdict", () => {
  const say = (facts: Partial<Parameters<typeof addressVerdict>[0]>) =>
    plain(addressVerdict({ ip: "1.1.1.1", route: null, organization: null, place: null, ...facts }))

  it("keeps the registered holder apart from the network that announces it", () => {
    expect(say({ route: route("Cloudflare, Inc."), organization: "APNIC Research" })).toBe(
      "1.1.1.1 is registered to APNIC Research and announced by Cloudflare, Inc. (AS13335) as part of 1.1.1.0/24."
    )
    expect(say({ route: route("Cloudflare, Inc."), organization: "Cloudflare Inc" })).toBe(
      "1.1.1.1 belongs to Cloudflare Inc, which announces it from AS13335 as part of 1.1.1.0/24."
    )
  })

  it("only claims the place it knows", () => {
    const place = { ...nowhere, precision: "country" as const, country: "United States" }
    expect(say({ route: route("Google LLC"), place })).toContain("only knows the country")
    expect(say({ route: route("Google LLC"), place: nowhere })).not.toContain("GeoLite")
  })

  it("says that a network sells servers only when there is a sign of it", () => {
    const from = (asn: number, name: string | null) => ({
      ...route("x"),
      origins: [{ asn, holder: name === null ? null : { handle: name, name } }],
    })
    const place = { ...nowhere, precision: "country" as const, country: "Germany" }
    expect(say({ route: from(24940, "Hetzner Online GmbH"), place })).toBe(
      "1.1.1.1 is announced by Hetzner Online GmbH (AS24940) as part of 1.1.1.0/24. This network sells servers, so this is probably not someone's home or phone. GeoLite only knows the country: Germany."
    )
    expect(say({ route: from(24940, null) })).toContain("sells servers, so")
    expect(say({ route: from(64496, "Example Hosting BV") })).toContain("name suggests")

    for (const quiet of [
      from(5769, "Videotron Ltee"),
      from(13335, "Cloudflare, Inc."),
      from(64496, null),
      { ...route("x"), origins: [...from(24940, "a").origins, ...from(5769, "b").origins] },
      "failed" as const,
    ]) {
      expect(say({ route: quiet })).not.toMatch(/servers|home/)
    }
  })

  it("ends a sentence once after a name with its own full stop", () => {
    expect(say({ route: "failed", organization: "Cloudflare, Inc." })).toBe(
      "1.1.1.1 is registered to Cloudflare, Inc. Could not check who announces it."
    )
  })

  it("does not turn a failed source into a claim", () => {
    expect(say({ route: "failed" })).toBe("Could not check who announces 1.1.1.1.")
    expect(say({ route: { ...route("x"), prefix: null, origins: [] } })).toContain("not announced")
  })

  it("compares company names without their legal form", () => {
    expect(sameOrganization("Google LLC", "GOOGLE, Inc.")).toBe(true)
    expect(sameOrganization("Amazon.com, Inc.", "Amazon Technologies Inc.")).toBe(false)
    expect(sameOrganization("Inc", "LLC")).toBe(false)
  })
})

describe("address findings", () => {
  const nothing = {
    route: null,
    validity: [],
    exposure: null,
    vulns: [],
    tor: null,
    dshield: null,
    spam: null,
  }

  it("says nothing when nothing is known", () => {
    expect(addressFindings(nothing)).toEqual([])
  })

  it("flags what someone would act on", () => {
    const findings = addressFindings({
      ...nothing,
      tor: { role: "exit", relays: [] },
      exposure: {
        ports: [22, 443, 3389],
        hostnames: [],
        vulns: [],
        software: [],
        tags: ["eol-os"],
      },
      vulns: [{ id: "CVE-2021-44228", exploited: true, likelihood: 0.99 }],
      dshield: { reports: 12, targets: 3, firstSeen: null, lastSeen: "2026-12-20", feeds: [] },
      validity: [
        {
          asn: 15169,
          prefix: "1.1.1.0/24",
          state: "invalid",
          reason: "as",
          vrps: [{ asn: 13335, prefix: "1.1.1.0/24", maxLength: 24 }],
        },
      ],
    })
    expect(findings.map((finding) => finding.id)).toEqual([
      "rpki-15169",
      "tor-exit",
      "kev",
      "sensitive-ports",
      "tag-eol-os",
      "dshield",
    ])
    expect(findings.find((finding) => finding.id === "sensitive-ports")?.evidence).toBe("3389 RDP")
  })

  it("does not call a tor relay an exit once it has stopped", () => {
    const relay = {
      nickname: "old",
      fingerprint: "AA",
      running: false,
      firstSeen: "2020-01-01",
      lastSeen: "2026-12-20",
    }
    const tor = { role: "exit" as const, relays: [relay] }
    expect(addressFindings({ ...nothing, tor })).toMatchObject([
      { severity: "info", title: "This was a Tor exit relay within the past week" },
    ])
    const [running] = addressFindings({
      ...nothing,
      tor: { ...tor, relays: [{ ...relay, running: true }] },
    })
    expect(running.severity).not.toBe("info")
  })

  it("does not call feeds or open web ports a risk", () => {
    expect(
      addressFindings({
        ...nothing,
        exposure: { ports: [80, 443], hostnames: [], vulns: [], software: [], tags: ["cloud"] },
        dshield: {
          reports: 0,
          targets: 0,
          firstSeen: null,
          lastSeen: null,
          feeds: [{ name: "openresolver", lastSeen: "2026-12-24" }],
        },
      })
    ).toEqual([])
  })
})

describe("prefix and network verdicts", () => {
  const status = {
    seenBy: 323,
    peers: 324,
    firstSeen: null,
    lastSeen: null,
    origins: [],
    lessSpecific: [],
    moreSpecific: [],
  }

  it("says how widely a prefix is seen and whether it is signed", () => {
    const validity = {
      asn: 13335,
      prefix: "1.1.1.0/24",
      state: "valid" as const,
      reason: null,
      vrps: [],
    }
    const facts = { prefix: "1.1.1.0/24", route: route("Cloudflare"), status }
    expect(plain(prefixVerdict({ ...facts, validity: [validity] }))).toBe(
      "1.1.1.0/24 is announced by Cloudflare (AS13335). Nearly all of RIPE's vantage points see it, and its origin is RPKI valid."
    )
    const other = { ...validity, asn: 64500, state: "invalid" as const }
    expect(plain(prefixVerdict({ ...facts, validity: [validity, other] }))).toContain(
      "1 of its 2 origins is RPKI invalid"
    )
  })

  it("separates a covered block from an unannounced one", () => {
    const facts = { route: route("Cloudflare"), status, validity: null }
    expect(plain(prefixVerdict({ ...facts, prefix: "1.1.1.128/25" }))).toContain(
      "not announced on its own"
    )
    const none = { ...route("x"), prefix: null, origins: [] }
    expect(plain(prefixVerdict({ ...facts, prefix: "9.0.0.0/8", route: none }))).toContain(
      "has no route to it"
    )
    for (const unsure of [null, "failed" as const]) {
      expect(
        plain(prefixVerdict({ ...facts, prefix: "9.0.0.0/8", route: none, status: unsure }))
      ).not.toContain("no route")
    }
    const inside = { ...status, moreSpecific: [{ prefix: "9.9.9.0/24", origin: 19281 }] }
    expect(
      plain(prefixVerdict({ ...facts, prefix: "9.0.0.0/8", route: none, status: inside }))
    ).toContain("1 smaller block inside it is")
  })

  it("sums a network up from whatever has arrived", () => {
    const facts = {
      asn: 13335,
      overview: {
        asn: 13335,
        holder: { handle: "CLOUDFLARENET", name: "Cloudflare, Inc." },
        announced: true,
        assigned: true,
      },
      unregistered: false,
      country: "United States",
      prefixes: null,
      providers: null,
      customers: null,
    }
    expect(plain(asnVerdict(facts))).toBe("AS13335 is Cloudflare, Inc. (United States).")
    const none = { total: 0, list: [], date: null }
    expect(
      plain(
        asnVerdict({
          ...facts,
          prefixes: { v4: 1, v6: 0 },
          providers: { ...none, total: 2 },
          customers: { ...none, total: 7 },
        })
      )
    ).toContain(
      "It announces 1 IPv4 prefix. BGP paths suggest 2 transit providers and 7 customers."
    )
  })

  it("keeps a free number apart from one nobody names", () => {
    const say = (assigned: boolean, name: string | null, unregistered: boolean) =>
      plain(
        asnVerdict({
          asn: 155000,
          overview: {
            asn: 155000,
            holder: name ? { handle: name, name } : null,
            announced: false,
            assigned,
          },
          unregistered,
          country: null,
          prefixes: null,
          providers: null,
          customers: null,
        })
      )
    expect(say(false, null, true)).toBe("AS155000 is not assigned to anyone.")
    expect(say(true, null, false)).toBe("AS155000 is assigned, but no source names its holder.")
    expect(say(true, "Old Co", true)).toContain(
      "No registry has a record of AS155000 now. Older data names Old Co as its holder."
    )
  })
})

describe("bulk verdict", () => {
  const row = (holder: string | null, state: BulkRow["state"] = "done"): BulkRow => ({
    text: "x",
    address: null,
    asns: holder ? [1] : [],
    holder,
    country: null,
    prefix: null,
    note: null,
    state,
  })

  it("names the networks that show up most and counts the failures", () => {
    expect(bulkVerdict([row("A"), row("B"), row("A"), row(null, "failed")], false)).toBe(
      "3 of 4 entries across 2 networks. Most common: A (2), B (1). 1 could not be checked."
    )
    expect(bulkVerdict([row("A"), row("A")], false)).toBe("2 entries on one network: A.")
    expect(bulkVerdict([row("A, Inc."), row("A, Inc.")], false)).toBe(
      "2 entries on one network: A, Inc."
    )
    expect(bulkVerdict([row("A"), row(null, "waiting")], true)).toBe(
      "Looking up 2 entries, 1 done."
    )
  })

  it("does not turn failed or stopped rows into an answer", () => {
    expect(bulkVerdict([row(null, "failed"), row(null, "failed")], false)).toBe(
      "Could not check any of the 2 entries."
    )
    expect(bulkVerdict([row("A"), row(null, "waiting")], false)).toBe(
      "1 of 2 entries on one network: A. Stopped with 1 left to check."
    )
    expect(bulkVerdict([row(null), row(null, "failed")], false)).toBe(
      "None of the entries checked is on a public network. 1 could not be checked."
    )
  })
})
