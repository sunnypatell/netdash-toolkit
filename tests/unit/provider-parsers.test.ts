import { describe, expect, it } from "vitest"
import { readDshield, readSpamReport } from "@/lib/net/providers/abuse"
import { mostSpecific, parseAs, parseOrigin } from "@/lib/net/providers/cymru"
import { toPlace } from "@/lib/net/providers/geo"
import { softwareName, sortVulns } from "@/lib/net/providers/internetdb"
import { groupPorts } from "@/lib/net/providers/peeringdb"
import { readAnnounced, readIrr, splitHolder } from "@/lib/net/providers/ripestat"
import {
  distinctSize,
  explainValidity,
  readRipestat,
  readRoutinator,
  signedPrefixes,
  sortPrefixes,
} from "@/lib/net/providers/rpki"
import { readRelays } from "@/lib/net/providers/tor"

describe("team cymru", () => {
  it("reads an origin record, with several networks in the first field", () => {
    expect(parseOrigin("15169 | 8.8.8.0/24 | US | arin | 2023-12-28")).toEqual({
      asns: [15169],
      prefix: "8.8.8.0/24",
      country: "US",
      registry: "arin",
      allocated: "2023-12-28",
    })
    expect(parseOrigin("6461 6939 | 192.0.2.0/24 | | arin | ")).toMatchObject({
      asns: [6461, 6939],
      country: null,
      allocated: null,
    })
    expect(parseOrigin("nothing")).toBeNull()
  })

  it("keeps the longest route when several cover the address, and merges its origins", () => {
    const origin = mostSpecific([
      "3356 | 8.0.0.0/9 | US | arin | 1992-12-01",
      "15169 | 8.8.8.0/24 | US | arin | 2023-12-28",
      "64500 | 8.8.8.0/24 | US | arin | 2023-12-28",
    ])
    expect(origin).toMatchObject({ prefix: "8.8.8.0/24", asns: [15169, 64500] })
    expect(mostSpecific([])).toBeNull()
  })

  it("drops the country code cymru appends to a name", () => {
    expect(
      parseAs("13335 | US | arin | 2010-07-14 | CLOUDFLARENET - Cloudflare, Inc., US")
    ).toMatchObject({ asn: 13335, holder: "CLOUDFLARENET - Cloudflare, Inc." })
  })

  it("tells a free number from a new one nobody has named", () => {
    expect(parseAs("31781 |  | arin |  |")).toBeNull()
    for (const name of ["", " - , PE", "AS275149 - JDR23, PE"]) {
      expect(parseAs(`275149 | PE | lacnic | 2026-12-23 | ${name}`)).toMatchObject({ holder: null })
    }
  })
})

describe("ripestat", () => {
  it("splits a holder into the registry name and the organisation", () => {
    expect(splitHolder("CLOUDFLARENET - Cloudflare, Inc.")).toEqual({
      handle: "CLOUDFLARENET",
      name: "Cloudflare, Inc.",
    })
    expect(splitHolder("FNAL-AS")).toEqual({ handle: "FNAL-AS", name: "FNAL-AS" })
    // lacnic's contact handle is not the holder
    expect(splitHolder("AS275809 - WILMA82")).toBeNull()
    expect(splitHolder("AS18163-511 - ")).toBeNull()
  })

  it.each([
    ["HETZNER-AS Hetzner Online GmbH", "Hetzner Online GmbH"],
    ["TWELVE99 Arelion Sweden AB", "Arelion Sweden AB"],
    ["i3Dnet i3D.net B.V", "i3D.net B.V"],
    ["F5 F5 Networks SARL", "F5 Networks SARL"],
    ["Mobily-AS Etihad Etisalat", "Etihad Etisalat"],
    ["NATIONWIDE BUILDING SOCIETY", "NATIONWIDE BUILDING SOCIETY"],
    ["Universiteit van Amsterdam", "Universiteit van Amsterdam"],
    ["G-Core Labs S.A.", "G-Core Labs S.A."],
    ["BT British Telecommunications Limited", "BT British Telecommunications Limited"],
  ])("reads the name out of ripe's own form: %s", (text, name) => {
    expect(splitHolder(text)?.name).toBe(name)
  })

  it("separates prefixes that are still announced from ones withdrawn in the window", () => {
    const span = (starttime: string, endtime: string) => ({ starttime, endtime })
    expect(
      readAnnounced({
        query_endtime: "2026-12-24T16:00:00",
        prefixes: [
          {
            prefix: "193.0.0.0/21",
            timelines: [
              span("2026-12-10T16:00:00", "2026-12-12T00:00:00"),
              span("2026-12-13T00:00:00", "2026-12-24T16:00:00"),
            ],
          },
          {
            prefix: "193.0.8.0/24",
            timelines: [span("2026-12-10T16:00:00", "2026-12-12T00:00:00")],
          },
        ],
      })
    ).toEqual({ current: ["193.0.0.0/21"], withdrawn: ["193.0.8.0/24"] })
  })

  it("reads route objects of both families", () => {
    const record = (fields: Record<string, string>) =>
      Object.entries(fields).map(([key, value]) => ({ key, value }))
    expect(
      readIrr([
        record({ route: "1.1.1.0/24", origin: "13335", descr: "QRATOR", source: "RADB" }),
        record({ route6: "2606:4700::/32", origin: "AS13335", source: "ARIN" }),
        record({ mntner: "MAINT-AS8966" }),
      ])
    ).toEqual([
      { prefix: "1.1.1.0/24", origin: 13335, source: "RADB", description: "QRATOR" },
      { prefix: "2606:4700::/32", origin: 13335, source: "ARIN", description: null },
    ])
  })
})

describe("rpki", () => {
  const roa = { asn: "AS13335", prefix: "1.1.1.0/24", max_length: "24" }
  const answer = (
    state: "valid" | "invalid" | "not-found",
    vrps: Partial<Record<"matched" | "unmatched_as" | "unmatched_length", (typeof roa)[]>>,
    reason?: "as" | "length"
  ) => ({
    validated_route: {
      validity: {
        state,
        reason,
        VRPs: { matched: [], unmatched_as: [], unmatched_length: [], ...vrps },
      },
    },
  })

  it("names the network a roa allows when the origin is wrong", () => {
    const route = readRoutinator(
      15169,
      "1.1.1.0/24",
      answer("invalid", { unmatched_as: [roa] }, "as")
    )
    expect(route).toMatchObject({ state: "invalid", reason: "as" })
    expect(explainValidity(route)).toBe("The ROA for 1.1.1.0/24 names AS13335, not AS15169.")
  })

  it("says what a roa for as0 means", () => {
    const nobody = { ...roa, asn: "AS0" }
    const route = readRoutinator(
      1,
      "1.1.1.0/24",
      answer("invalid", { unmatched_as: [nobody] }, "as")
    )
    expect(explainValidity(route)).toContain("nobody may announce it")
  })

  it("names the length when the announced block is too small", () => {
    const wide = { ...roa, prefix: "1.1.0.0/16", max_length: "22" }
    const route = readRoutinator(
      13335,
      "1.1.1.0/24",
      answer("invalid", { unmatched_length: [wide], unmatched_as: [roa] }, "length")
    )
    expect(explainValidity(route)).toBe(
      "The ROA for 1.1.0.0/16 stops at /22, and 1.1.1.0/24 is smaller than that."
    )
  })

  it("reads both spellings of no roa as the same state", () => {
    expect(readRoutinator(1, "192.0.2.0/24", answer("not-found", {})).state).toBe("not-found")
    const unknown = { status: "unknown", validating_roas: [] }
    expect(readRipestat(1, "192.0.2.0/24", unknown).state).toBe("not-found")
  })

  it("reads ripestat's reasons", () => {
    const roas = [{ origin: "13335", prefix: "1.1.1.0/24", max_length: 24 }]
    expect(
      readRipestat(1, "1.1.1.0/24", { status: "invalid_asn", validating_roas: roas })
    ).toMatchObject({ state: "invalid", reason: "as" })
    expect(
      readRipestat(1, "1.1.1.0/25", { status: "invalid_length", validating_roas: roas })
    ).toMatchObject({ state: "invalid", reason: "length" })
  })

  it("finds the prefixes a network signed, honouring the maximum length", () => {
    const roas = [
      { asn: 3333, prefix: "193.0.0.0/21", maxLength: 21 },
      { asn: 3333, prefix: "2a13:27c0::/29", maxLength: 48 },
    ]
    const signed = signedPrefixes(
      ["193.0.0.0/21", "193.0.0.0/24", "193.0.8.0/21", "2a13:27c0:10::/44", "2a13:27c8::/44"],
      roas
    )
    expect([...signed]).toEqual(["193.0.0.0/21", "2a13:27c0:10::/44"])
  })

  it("sorts by address rather than by text", () => {
    expect(
      sortPrefixes(["2606:4700::/32", "104.16.0.0/13", "9.0.0.0/24", "9.0.0.0/8", "bad"])
    ).toEqual(["9.0.0.0/8", "9.0.0.0/24", "104.16.0.0/13", "2606:4700::/32"])
  })

  it("counts overlapping prefixes once", () => {
    const prefixes = ["193.0.0.0/21", "193.0.4.0/24", "193.0.10.0/23", "2a13:27c0::/44"]
    expect(distinctSize(prefixes, 4)).toBe(2048n + 512n)
    expect(distinctSize(prefixes, 6)).toBe(1n << 84n)
    expect(distinctSize([], 4)).toBe(0n)
  })
})

describe("location", () => {
  it("never pins the middle of a country", () => {
    const place = toPlace(
      { countryCode: "US", latitude: "37.751", longitude: "-97.822", accuracy: 1000 },
      "GeoJS"
    )
    expect(place).toMatchObject({
      precision: "country",
      country: "United States",
      latitude: null,
      longitude: null,
      accuracyKm: null,
    })
  })

  it("reads the literal nil as no location", () => {
    expect(toPlace({ latitude: "nil", longitude: "nil" }, "GeoJS")).toMatchObject({
      precision: "none",
      latitude: null,
    })
  })

  it("pins a city", () => {
    expect(
      toPlace(
        {
          city: "Fremont",
          region: "California",
          countryCode: "US",
          latitude: "37.5",
          longitude: "-121.9",
          accuracy: 20,
        },
        "GeoJS"
      )
    ).toMatchObject({ precision: "city", latitude: 37.5, longitude: -121.9, accuracyKm: 20 })
  })

  it("does not pin a point nobody vouches for", () => {
    const place = toPlace({ countryCode: "DE", latitude: 51.3, longitude: 9.5 }, "country.is")
    expect(place.precision).toBe("country")
  })
})

describe("tor", () => {
  const relays = [
    {
      nickname: "one",
      or_addresses: ["185.220.101.4:9003", "[2a0b:f4c2::4]:9003"],
      exit_addresses: ["185.220.101.4"],
      running: true,
      first_seen: "2024-01-01 00:00:00",
    },
    { nickname: "other", or_addresses: ["185.220.101.42:10042"], flags: ["Exit"] },
  ]

  it("ignores the prefix matches onionoo returns", () => {
    const status = readRelays("185.220.101.4", relays)
    expect(status.role).toBe("exit")
    expect(status.relays.map((relay) => relay.nickname)).toEqual(["one"])
    expect(readRelays("185.220.101.1", relays)).toEqual({ role: "none", relays: [] })
  })

  it("matches an ipv6 relay address and calls a non-exit a relay", () => {
    expect(readRelays("2a0b:f4c2::4", relays).role).toBe("relay")
    expect(readRelays("185.220.101.42", relays).role).toBe("exit")
  })
})

describe("abuse reports", () => {
  it("refuses a dshield answer that is not about the address", () => {
    const totals = { count: 495665, attacks: 3, mindate: null, maxdate: null }
    for (const answer of [{ ip: { number: false as const, ...totals } }, {}]) {
      expect(() => readDshield("192.0.2.9", answer)).toThrow(/could not read/)
    }
  })

  it("reads no dshield reports as zero and lists the feeds", () => {
    expect(
      readDshield("1.1.1.1", {
        ip: {
          number: "1.1.1.1",
          count: null,
          attacks: null,
          mindate: null,
          maxdate: null,
          threatfeeds: {
            rosti: { firstseen: "2024-06-17", lastseen: "2026-11-10" },
            openresolver: { firstseen: "2022-02-04", lastseen: "2026-12-24" },
          },
        },
      })
    ).toMatchObject({
      reports: 0,
      feeds: [{ name: "openresolver" }, { name: "rosti" }],
    })
  })

  it("does not read a failed stopforumspam answer as clean", () => {
    expect(() => readSpamReport({ success: 0, error: "rate limit exceeded" })).toThrow(
      "rate limit exceeded"
    )
    expect(
      readSpamReport({
        success: 1,
        ip: { appears: 1, frequency: 26, lastseen: "2026-12-19 20:51:51", confidence: 85.25 },
      })
    ).toEqual({ listed: true, times: 26, lastSeen: "2026-12-19", confidence: 85.25 })
  })
})

describe("exposure and peering", () => {
  it("puts known exploited vulnerabilities first, then the likeliest, then the newest", () => {
    const vuln = (id: string, exploited: boolean | null, likelihood: number | "none" | null) => ({
      id,
      exploited,
      likelihood,
    })
    expect(
      sortVulns([
        vuln("CVE-2019-0001", false, null),
        vuln("CVE-2022-0002", false, "none"),
        vuln("CVE-2020-0003", false, 0.9),
        vuln("CVE-2018-0004", true, 0.1),
      ]).map((entry) => entry.id)
    ).toEqual(["CVE-2018-0004", "CVE-2020-0003", "CVE-2022-0002", "CVE-2019-0001"])
  })

  it("reads software names from both cpe forms", () => {
    expect(softwareName("cpe:/a:apache:http_server:2.4.7")).toBe("apache http server 2.4.7")
    expect(softwareName("cpe:2.3:o:canonical:ubuntu_linux")).toBe("canonical ubuntu linux")
    expect(softwareName("cpe:/a:ntp:ntp:3")).toBe("ntp 3")
  })

  it("adds up the ports a network has at one exchange", () => {
    const row = { ix_id: 26, name: "AMS-IX", speed: 10000, ipaddr6: null, is_rs_peer: false }
    const other = { ...row, ix_id: 64, name: "NL-ix", ipaddr4: "193.239.117.25" }
    expect(
      groupPorts([
        other,
        { ...row, ipaddr4: "80.249.208.68" },
        { ...row, ipaddr4: "80.249.208.71", is_rs_peer: true },
      ])
    ).toEqual([
      {
        exchange: "AMS-IX",
        mbps: 20000,
        ports: 2,
        addresses: ["80.249.208.68", "80.249.208.71"],
        routeServer: true,
      },
      expect.objectContaining({ exchange: "NL-ix", ports: 1 }),
    ])
  })
})
