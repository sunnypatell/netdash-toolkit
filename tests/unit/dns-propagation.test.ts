import { afterEach, describe, expect, it, vi } from "vitest"
import {
  judge,
  matchesExpected,
  readAnswer,
  runPropagation,
  type Answer,
  type Propagation,
  type Vote,
} from "@/lib/net/dns-propagation"
import * as doh from "@/lib/net/doh"
import * as globalping from "@/lib/net/globalping/client"
import type { GpLocation, Measurement, MeasurementRequest } from "@/lib/net/globalping/types"

afterEach(() => {
  vi.restoreAllMocks()
})

const answer = (values: string[], ttl = 300, more: Partial<Answer> = {}): Answer => ({
  values,
  alias: null,
  exists: true,
  ttl: values.length > 0 ? ttl : null,
  ...more,
})

let next = 0
const place = (result: Answer | null, more: Partial<Vote> = {}): Vote => ({
  id: `p${next++}`,
  kind: "place",
  label: "Berlin, Germany",
  network: "Example (AS64500)",
  resolver: "private",
  answer: result,
  ...more,
})
const places = (count: number, result: Answer | null) =>
  Array.from({ length: count }, () => place(result))

const run = (part: Partial<Propagation>): Propagation => ({
  query: { name: "example.com" },
  type: "A",
  zone: "example.com",
  absenceTtl: null,
  authorities: [{ server: "ns1.example.net", answer: answer(["192.0.2.2"]) }],
  checks: [],
  votes: [],
  missing: [],
  complete: true,
  probeError: null,
  ...part,
})

const NEW = answer(["192.0.2.2"])
const OLD = answer(["192.0.2.1"], 2400)

describe("the propagation verdict", () => {
  it("everyone agrees", () => {
    const verdict = judge(run({ votes: places(20, NEW) }))
    expect(verdict.kind).toBe("agree")
    expect(verdict.sentence).toBe("All 20 places agree: 192.0.2.2.")
    expect(verdict.groups[0].state).toBe("current")
  })

  it("names how many are behind and how long that can last", () => {
    const verdict = judge(
      run({
        votes: [...places(17, NEW), ...places(2, OLD), place(answer(["192.0.2.1"], 60))],
        checks: [{ key: "192.0.2.1", place: "Germany", answer: NEW }],
      })
    )
    expect(verdict.kind).toBe("spreading")
    expect(verdict.sentence).toBe(
      "3 of 20 still have the old answer. The longest copy has 40 min left on its TTL, so expect it to clear within that time."
    )
    expect(verdict.groups.map((group) => [group.letter, group.state])).toEqual([
      ["A", "current"],
      ["B", "old"],
    ])
  })

  it("all still on the old answer is not agreement", () => {
    const verdict = judge(
      run({
        votes: places(5, OLD),
        checks: [{ key: "192.0.2.1", place: "Germany", answer: NEW }],
      })
    )
    expect(verdict.kind).toBe("waiting")
    expect(verdict.sentence).toMatch(/^No place has the new answer yet/)
  })

  it("answers that differ by region at the source are not called unpropagated", () => {
    const verdict = judge(
      run({
        votes: [...places(3, NEW), ...places(2, OLD)],
        checks: [{ key: "192.0.2.1", place: "Japan", answer: answer(["192.0.2.1"]) }],
      })
    )
    expect(verdict.kind).toBe("regional")
    expect(verdict.sentence).toMatch(/by design/)
    expect(verdict.notes.join(" ")).toMatch(/geo DNS/)
  })

  it("many different addresses are a pool, not a slow change", () => {
    const votes = ["1", "2", "3", "4", "5"].map((end) => place(answer([`198.51.100.${end}`])))
    expect(judge(run({ votes })).kind).toBe("regional")
  })

  it("does not call a copy that lives a minute old", () => {
    const verdict = judge(
      run({
        votes: [...places(3, NEW), place(answer(["192.0.2.1"], 45))],
        checks: [{ key: "192.0.2.1", place: "Japan", answer: NEW }],
      })
    )
    expect(verdict.kind).toBe("mixed")
    expect(verdict.sentence).toBe(
      "1 of 4 has a different answer, and no copy of it lasts longer than 45 s."
    )
  })

  it("blames the domain's own servers when they carry different versions", () => {
    const authorities = [
      { server: "ns1.example.net", answer: NEW, primary: "ns1.example.net", serial: "7" },
      { server: "ns2.example.net", answer: OLD, primary: "ns1.example.net", serial: "6" },
    ]
    const votes = [...places(3, NEW), ...places(2, OLD)]
    const verdict = judge(run({ votes, authorities }))
    expect(verdict.kind).toBe("out-of-sync")
    expect(verdict.sentence).toContain("ns2.example.net has version 6")
    // equal versions with different answers are a rotating pool
    const same = authorities.map((entry) => ({ ...entry, serial: "7" }))
    expect(judge(run({ votes, authorities: same })).kind).toBe("regional")
  })

  it("does not call own servers with different mail records a design", () => {
    const own = (server: string, value: string) => ({ server, answer: answer([value]) })
    const authorities = [own("ns1.example.net", "10 new.mx"), own("ns2.example.org", "10 old.mx")]
    const votes = [...places(3, answer(["10 new.mx"])), ...places(2, answer(["10 old.mx"]))]
    const verdict = judge(run({ type: "MX", votes, authorities }))
    expect(verdict.kind).toBe("out-of-sync")
    expect(verdict.sentence).toMatch(
      /ns1\.example\.net has 10 new\.mx, ns2\.example\.org has 10 old/
    )
    // each of two providers keeps an soa record of its own
    expect(judge(run({ type: "SOA", votes, authorities })).kind).not.toBe("out-of-sync")
  })

  it("compares the alias itself, since the addresses behind it belong to someone else", () => {
    const alias = (values: string[]) => answer(values, 300, { alias: "site.cdn.example" })
    const verdict = judge(
      run({
        authorities: [{ server: "ns1.example.net", answer: alias([]) }],
        votes: [place(alias(["192.0.2.1"])), place(alias(["198.51.100.9"]))],
      })
    )
    expect(verdict.kind).toBe("agree")
    expect(verdict.sentence).toBe("All 2 places agree: an alias for site.cdn.example.")
  })

  it("never claims the newest answer when the domain's servers were out of reach", () => {
    const authorities = [{ server: "ns1.example.net", answer: null, failure: "timed out" }]
    const verdict = judge(run({ authorities, votes: places(4, NEW) }))
    expect(verdict.kind).toBe("agree")
    expect(verdict.notes[0]).toMatch(/could not be asked/)
    expect(verdict.groups[0].state).toBe("unclear")
  })

  it("keeps failures apart from answers", () => {
    const verdict = judge(
      run({ votes: [...places(2, NEW), place(null, { failure: "The resolver did not answer" })] })
    )
    expect(verdict.kind).toBe("agree")
    expect(verdict.failed).toHaveLength(1)
    expect(judge(run({ votes: places(2, null) })).kind).toBe("unanswered")
  })

  it("agrees on absence only when nobody has a record", () => {
    const gone = answer([], 0, { exists: false })
    const authorities = [{ server: "ns1.example.net", answer: gone }]
    const verdict = judge(run({ authorities, votes: places(3, gone) }))
    expect(verdict.kind).toBe("absent")
    expect(verdict.sentence).toBe("All 3 places agree that example.com does not exist.")
  })

  it("makes no claim about old or new while answers are still coming in", () => {
    const verdict = judge(run({ votes: [...places(1, NEW), ...places(1, OLD)] }), true)
    expect(verdict.groups.map((group) => group.state)).toEqual(["current", "unclear"])
  })
})

describe("answers that prove nothing about a change", () => {
  const LIVE = answer(["8.8.8.8"])
  const NOWHERE = answer(["0.0.0.0"], 3600)
  const authorities = [{ server: "ns1.example.net", answer: LIVE }]
  const resolver = (result: Answer): Vote => ({ ...place(result), kind: "resolver" })

  it("a network that blocks the name is not an old copy", () => {
    const votes = [...places(5, LIVE), place(NOWHERE)]
    const checks = [{ key: "0.0.0.0", place: "Germany", answer: LIVE }]
    const verdict = judge(run({ votes, authorities, checks }))
    expect(verdict.kind).toBe("agree")
    expect(verdict.sentence).toBe("All 5 places agree: 8.8.8.8.")
    expect(verdict.groups.at(-1)?.state).toBe("filtered")
    expect(verdict.notes.join(" ")).toMatch(/1 place gets an address that leads nowhere/)
    // unless resolvers that never filter have it too, and then it was really published
    const parked = judge(run({ votes: [...votes, resolver(NOWHERE)], authorities, checks }))
    expect(parked.kind).toBe("spreading")
  })

  it("a resolver's own answer is old only when the domain says one thing everywhere", () => {
    const OTHER = answer(["9.9.9.9"], 3600)
    const checks = [{ key: "9.9.9.9", place: "Japan", answer: LIVE }]
    const from = (...codes: string[]) => codes.map((country) => place(LIVE, { country }))
    const near = judge(run({ votes: [...from("US"), resolver(OTHER)], authorities, checks }))
    expect(near.kind).toBe("mixed")
    const wide = [...from("US", "DE", "JP"), resolver(OTHER)]
    expect(judge(run({ votes: wide, authorities, checks })).kind).toBe("spreading")
  })

  it("a stopped run says so instead of blaming the name servers", () => {
    const verdict = judge(run({ votes: places(3, NEW), authorities: [], complete: false }))
    expect(verdict.notes).toHaveLength(1)
    expect(verdict.notes[0]).toMatch(/^Stopped before/)
  })

  it("counts who gave no answer, and speaks of one place in the singular", () => {
    const verdict = judge(run({ votes: [place(NEW), ...places(2, null)] }))
    expect(verdict.sentence).toBe("The one place that answered says: 192.0.2.2.")
    expect(verdict.notes).toContain("2 places gave no answer.")
  })

  it("says how long a missing record can be remembered", () => {
    const votes = [...places(3, NEW), place(answer([], 0))]
    const checks = [{ key: "", place: "Germany", answer: NEW }]
    expect(judge(run({ votes, checks, absenceTtl: 900 })).sentence).toBe(
      "1 of 4 still has the old answer. Resolvers may remember that a record is missing for up to 15 min."
    )
  })
})

describe("what a run asks", () => {
  const DS = "2371 13 2 32996839A6D808AFE3EB4A795A0E6A7A39A76FC52FF228B22B76F6D63826F2B9"

  // what one probe gets back from dig, by the question it was sent
  const probes = (reply: (body: MeasurementRequest, country?: string) => object) => {
    vi.spyOn(doh, "resolveDns").mockImplementation(async (name, type) => ({
      name,
      type,
      status: "NOERROR",
      authenticated: false,
      records: [
        {
          name,
          type,
          ttl: 900,
          data:
            type === "NS"
              ? `ns.${name}-servers.example.`
              : "a.example. b.example. 1 1800 900 604800 86400",
        },
      ],
      chain: [],
      authority: [],
      resolver: "x",
    }))
    vi.spyOn(doh, "askResolver").mockRejectedValue(new Error("blocked"))
    const sent: MeasurementRequest[] = []
    vi.spyOn(globalping, "measure").mockImplementation(async (body) => {
      sent.push(body)
      return {
        id: "x",
        type: "dns",
        status: "finished",
        results: (body.locations as GpLocation[]).map((location) => ({
          probe: { country: "US", city: "x", asn: 1, network: "x", resolvers: [], ...location },
          result: { status: "finished", ...reply(body, location.country) },
        })),
      } as unknown as Extract<Measurement, { type: "dns" }> as never
    })
    return sent
  }
  const holds = (type: string, value: string, ttl = 60) => ({
    statusCodeName: "NOERROR",
    answers: [{ name: "example.com.", type, ttl, class: "IN", value }],
  })

  it("asks the parent's servers for a ds record, which the zone itself does not hold", async () => {
    const sent = probes(() => holds("DS", DS))
    const result = await runPropagation(
      { name: "example.com" },
      "DS",
      ["US", "DE"],
      { signal: new AbortController().signal, update: () => {} },
      false
    )
    expect(result.zone).toBe("com")
    expect(result.authorities.map((entry) => entry.server)).toEqual(["ns.com-servers.example"])
    expect(result.complete).toBe(true)
    expect(judge(result).kind).toBe("agree")
    // everyone agreed, so nothing more was spent
    expect(sent).toHaveLength(2)
  })

  it("remembers a missing record no longer than the zone's own soa allows (rfc 2308)", async () => {
    probes((body, country) => {
      const { query } = body.measurementOptions as { query?: { type?: string } }
      if (query?.type === "SOA") {
        return holds("SOA", "a.example. b.example. 1 1800 900 604800 86400", 900)
      }
      const own = "resolver" in body.measurementOptions!
      return !own && country === "DE"
        ? { statusCodeName: "NXDOMAIN", answers: [] }
        : holds("TXT", '"new"')
    })
    const result = await runPropagation(
      { name: "example.com" },
      "TXT",
      ["US", "DE"],
      { signal: new AbortController().signal, update: () => {} },
      false
    )
    expect(result.absenceTtl).toBe(900)
    expect(judge(result).sentence).toBe(
      "1 of 2 still has the old answer. Resolvers may remember that a record is missing for up to 15 min."
    )
  })
})

describe("reading one probe's answer", () => {
  it("separates the alias from the addresses and takes the shortest ttl", () => {
    expect(
      readAnswer("A", "www.example.com", "NOERROR", [
        { name: "www.example.com", type: "CNAME", ttl: 3600, data: "Example.com." },
        { name: "example.com", type: "A", ttl: 44, data: "192.0.2.2" },
        { name: "example.com", type: "A", ttl: 60, data: "192.0.2.1" },
      ])
    ).toEqual({ values: ["192.0.2.1", "192.0.2.2"], alias: "example.com", exists: true, ttl: 44 })
  })
})

describe("the value someone expects", () => {
  const group = (type: string, values: string[]) => {
    const verdict = judge(
      run({ type: type as "A", authorities: [], votes: [place(answer(values))] })
    )
    return verdict.groups[0]
  }

  it("matches any address of a set, and a mail host with or without its preference", () => {
    const pair = group("A", ["192.0.2.1", "192.0.2.2"])
    expect(matchesExpected("A", pair, " 192.0.2.2 ")).toBe(true)
    expect(matchesExpected("A", pair, "192.0.2.1, 192.0.2.2")).toBe(true)
    expect(matchesExpected("A", pair, "192.0.2.3")).toBe(false)
    expect(matchesExpected("A", pair, "")).toBe(false)
    const mail = group("MX", ["10 mail.example.com"])
    expect(matchesExpected("MX", mail, "Mail.example.com.")).toBe(true)
    expect(matchesExpected("MX", mail, "10 mail.example.com")).toBe(true)
    expect(matchesExpected("MX", mail, "20 mail.example.com")).toBe(false)
  })

  it("takes a txt value whole, spaces and case included", () => {
    const spf = group("TXT", ["v=spf1 -all"])
    expect(matchesExpected("TXT", spf, "v=spf1 -all")).toBe(true)
    expect(matchesExpected("TXT", spf, '"v=spf1 " "-all"')).toBe(true)
    expect(matchesExpected("TXT", spf, "-all")).toBe(false)
  })
})
