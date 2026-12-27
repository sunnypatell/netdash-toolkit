import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readInput } from "@/components/tools/blocklist-check/input"
import { reportJson, reportText } from "@/components/tools/blocklist-check/report-text"
import { runBlocklistCheck, shareLimit, type Report } from "@/components/tools/blocklist-check/run"
import {
  describeDshield,
  describeForumSpam,
  findSightings,
} from "@/components/tools/blocklist-check/sightings"
import { clearCache } from "@/lib/net/cache"
import {
  ZONES,
  checkZone,
  heaviest,
  judge,
  looksDynamic,
  mergeVerdicts,
  readReason,
  spamhausLink,
  tally,
  zoneQuestion,
  zonesFor,
  type DnsblAnswer,
  type DnsblResolver,
  type Zone,
} from "@/lib/net/dnsbl"
import { dshieldReport, stopForumSpam } from "@/lib/net/providers/abuse"

const zone = (name: string): Zone => ZONES.find((item) => item.zone === name)!
const spamcop = zone("bl.spamcop.net")
const surbl = zone("multi.surbl.org")
const zen = zone("zen.spamhaus.org")

const yes = (...data: string[]): DnsblAnswer => ({ status: "NOERROR", data })
const no: DnsblAnswer = { status: "NXDOMAIN", data: [] }

function resolver(
  answers: Record<string, DnsblAnswer | Error>,
  extra: Partial<DnsblResolver> = {}
): DnsblResolver & { asked: string[] } {
  const asked: string[] = []
  return {
    id: "one",
    asked,
    ask: async (name, type) => {
      asked.push(`${type} ${name}`)
      const answer = answers[`${type} ${name}`] ?? answers[name] ?? no
      if (answer instanceof Error) throw answer
      return type === "TXT" && answer === answers[name] ? no : answer
    },
    ...extra,
  }
}

const signal = () => new AbortController().signal
const working = { "2.0.0.127.bl.spamcop.net": yes("127.0.0.2") }

beforeEach(clearCache)
afterEach(() => vi.restoreAllMocks())

describe("zoneQuestion", () => {
  it("reverses addresses and leaves names alone", () => {
    expect(zoneQuestion(spamcop, "192.0.2.9")).toBe("9.2.0.192.bl.spamcop.net")
    expect(zoneQuestion(surbl, "example.com")).toBe("example.com.multi.surbl.org")
  })

  it("asks about ipv6 where the list keeps it, and nowhere when it keeps none", () => {
    const nibbles = "1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2"
    expect(zoneQuestion(zone("bl.spameatingmonkey.net"), "2001:db8::1")).toBe(
      `${nibbles}.bl.ipv6.spameatingmonkey.net`
    )
    expect(zoneQuestion(zone("psbl.surriel.com"), "2001:db8::1")).toBeNull()
  })
})

describe("judge", () => {
  it("never reads a refusal as a listing", () => {
    expect(judge(zen, yes("127.255.255.254"))).toMatchObject({ state: "unchecked", why: "refused" })
    expect(judge(spamcop, yes("127.0.0.2", "127.255.255.255"))).toMatchObject({ why: "refused" })
    expect(judge(surbl, yes("127.0.0.1"))).toMatchObject({ why: "refused" })
  })

  it("never reads a dead or rewritten zone as an answer", () => {
    expect(judge(spamcop, { status: "SERVFAIL", data: [] })).toMatchObject({ why: "no-answer" })
    expect(judge(spamcop, yes("203.0.113.80"))).toMatchObject({ why: "canary" })
  })

  it("names what a code means and weighs it", () => {
    expect(judge(zen, yes("127.0.0.10"))).toMatchObject({ state: "listed", weight: "fact" })
    expect(judge(zen, yes("127.0.0.3", "127.0.0.10"))).toMatchObject({ weight: "high" })
    expect(judge(surbl, yes("127.0.0.80"))).toMatchObject({
      labels: ["Malware", "Spam and abuse"],
      weight: "high",
    })
  })

  it("does not give a kind of service the cause and weight of a spammer", () => {
    const about = (...codes: string[]) => {
      const verdict = judge(surbl, yes(...codes))
      return verdict.state === "listed" ? [verdict.weight, verdict.about?.why] : []
    }
    expect(about("127.0.0.4")).toEqual(["fact", expect.stringMatching(/throwaway mail/)])
    expect(about("127.0.0.32")).toEqual(["medium", expect.stringMatching(/tracks clicks/)])
    expect(about("127.0.0.36")).toEqual(["medium", expect.stringMatching(/tracks clicks/)])
    // beside a real complaint, the complaint speaks
    expect(about("127.0.0.68")).toEqual(["high", undefined])
    expect(judge(zone("uribl.abuse.ro"), yes("127.0.0.9"))).toMatchObject({ weight: "fact" })
  })

  it("keeps an unknown code as a listing", () => {
    expect(judge(zone("dnsbl.dronebl.org"), yes("127.0.0.77"))).toMatchObject({
      state: "listed",
      labels: [],
      weight: "medium",
    })
  })
})

describe("checkZone", () => {
  it("answers once the test entries came back right", async () => {
    expect(await checkZone(spamcop, "192.0.2.9", [resolver(working)], signal())).toEqual({
      state: "clean",
    })
  })

  it("reports a listing with the list's own words", async () => {
    const dns = resolver({
      ...working,
      "9.2.0.192.bl.spamcop.net": yes("127.0.0.2"),
      "TXT 9.2.0.192.bl.spamcop.net": yes(
        "Blocked - see https://www.spamcop.net/bl.shtml?192.0.2.9"
      ),
    })
    expect(await checkZone(spamcop, "192.0.2.9", [dns], signal())).toMatchObject({
      state: "listed",
      reason: "Blocked - see https://www.spamcop.net/bl.shtml?192.0.2.9",
    })
  })

  it("says it could not check when the test entry is missing", async () => {
    expect(await checkZone(spamcop, "192.0.2.9", [resolver({})], signal())).toMatchObject({
      state: "unchecked",
      why: "canary",
    })
  })

  it("does not believe a list that lists everything", async () => {
    const wild = resolver({ ...working, "1.0.0.127.bl.spamcop.net": yes("127.0.0.2") })
    expect(await checkZone(spamcop, "192.0.2.9", [wild], signal())).toMatchObject({ why: "canary" })
  })

  it("moves the whole check, test entries included, to the next resolver", async () => {
    const first = resolver({ "2.0.0.127.bl.spamcop.net": { status: "SERVFAIL", data: [] } })
    const second = resolver(working, { id: "two" })
    expect(await checkZone(spamcop, "192.0.2.9", [first, second], signal())).toEqual({
      state: "clean",
    })
    expect(first.asked).not.toContain("A 9.2.0.192.bl.spamcop.net")
    expect(second.asked).toContain("A 2.0.0.127.bl.spamcop.net")
  })

  it("asks for the test entries again after a failure, and once after a success", async () => {
    const dns = resolver(working)
    await checkZone(spamcop, "192.0.2.9", [resolver({})], signal())
    await checkZone(spamcop, "192.0.2.9", [dns], signal())
    await checkZone(spamcop, "192.0.2.10", [dns], signal())
    expect(dns.asked.filter((name) => name === "A 2.0.0.127.bl.spamcop.net")).toHaveLength(1)
  })

  it("keeps a network failure apart from an answer", async () => {
    const error = new Error("down")
    const dns = resolver({ "2.0.0.127.bl.spamcop.net": error })
    expect(await checkZone(spamcop, "192.0.2.9", [dns], signal())).toEqual({
      state: "unchecked",
      why: "network",
      error,
    })
  })

  it("never sends a spamhaus question through a public resolver", async () => {
    const open = resolver({})
    expect(await checkZone(zen, "192.0.2.9", [open], signal())).toMatchObject({ why: "refused" })
    expect(open.asked).toEqual([])
    const own = resolver(
      { "2.0.0.127.zen.spamhaus.org": yes("127.0.0.2", "127.0.0.4", "127.0.0.10") },
      { id: "own", own: true }
    )
    expect(await checkZone(zen, "192.0.2.9", [open, own], signal())).toEqual({ state: "clean" })
    expect(open.asked).toEqual([])
  })

  it("rejects when stopped", async () => {
    const stopped = new AbortController()
    stopped.abort()
    await expect(
      checkZone(spamcop, "192.0.2.9", [resolver(working)], stopped.signal)
    ).rejects.toThrow()
  })
})

it("offers spamhaus only with a resolver of one's own", () => {
  expect(zonesFor("ip", false).some((item) => item.zone.includes("spamhaus"))).toBe(false)
  expect(zonesFor("ip", true).some((item) => item.zone === "zen.spamhaus.org")).toBe(true)
  expect(new Set(ZONES.map((item) => item.zone)).size).toBe(ZONES.length)
  expect(ZONES.every((item) => URL.canParse(item.link("192.0.2.9")))).toBe(true)
  expect(spamhausLink("192.0.2.9")).toBe("https://check.spamhaus.org/query/ip/192.0.2.9")
  expect(spamhausLink("example.com")).toBe("https://check.spamhaus.org/query/domain/example.com")
})

it("reads reasons without their timestamps and boilerplate", () => {
  expect(readReason(["1798145627", "1798145461|Sinkhole"])).toBe("Sinkhole, 2026-12-24")
  expect(readReason(["List generated 2026-12-24T21:02:44.074Z"])).toBeNull()
  expect(readReason(["Infected System (Service: ssh, Last-Attack: 1798145461)"])).toBe(
    "Infected System (Service: ssh, Last-Attack: 2026-12-24)"
  )
})

it("counts only what was really checked", () => {
  const listed = judge(spamcop, yes("127.0.0.2"))
  expect(tally([listed, { state: "clean" }, { state: "unchecked", why: "canary" }, null])).toEqual({
    listed: 1,
    checked: 2,
    unchecked: 1,
  })
  expect(heaviest(["fact", "medium", "low"])).toBe("medium")
  expect(mergeVerdicts([{ state: "clean" }, listed])).toBe(listed)
  expect(mergeVerdicts([{ state: "clean" }, null])).toBeNull()
})

it("spots reverse names of home lines", () => {
  expect(looksDynamic("p5dc1a2b3.dip0.t-ipconnect.de")).toBe(true)
  expect(looksDynamic("c-73-1-2-3.hsd1.ca.comcast.net")).toBe(true)
  expect(looksDynamic("host-1-2.dynamic.example.net")).toBe(true)
  expect(looksDynamic("pool-71-1-2-3.nycmny.fios.verizon.net")).toBe(true)
  expect(looksDynamic("mail.example.com")).toBe(false)
  for (const server of [
    "cloudserver123.home.pl",
    "smtp.mobile.de",
    "static-1-2-3-4.res.spectrum.com",
    "mail.customer.example.net",
  ]) {
    expect(looksDynamic(server), server).toBe(false)
  }
})

describe("sightings", () => {
  it("keeps feeds apart from reports", () => {
    const never = { reports: 0, targets: 0, firstSeen: null, lastSeen: null, feeds: [] }
    const feeds = [{ name: "openresolver", lastSeen: "2026-12-24" }]
    expect(describeDshield(never).state).toBe("none")
    expect(describeDshield({ ...never, feeds }).text).toMatch(
      /^No unwanted packets.*openresolver.*harmless/
    )
    expect(describeDshield({ ...never, reports: 1, targets: 1, lastSeen: "2026-12-23" }).text).toBe(
      "1 unwanted packet logged at 1 target, last on 2026-12-23."
    )
    expect(
      describeDshield({ ...never, reports: 1200, targets: 33, lastSeen: "2026-12-23" }).text
    ).toBe("1,200 unwanted packets logged at 33 targets, last on 2026-12-23.")
  })

  it("reads forum spam counts", () => {
    const clean = { listed: false, times: 0, lastSeen: null, confidence: null }
    expect(describeForumSpam(clean).state).toBe("none")
    expect(
      describeForumSpam({ listed: true, times: 26, lastSeen: "2026-12-19", confidence: 85.25 }).text
    ).toBe("Reported 26 times for forum spam, last on 2026-12-19. Their confidence is 85%.")
  })

  describe("beside Lookup, which asks the same two services", () => {
    const ip = "192.0.2.9"
    const urls = {
      dshield: `https://isc.sans.edu/api/ip/${ip}?json`,
      spam: `https://api.stopforumspam.org/api?json&ip=${ip}`,
    }
    const raw = {
      dshield: { ip: { number: ip, count: 1200, attacks: 33, mindate: null, maxdate: null } },
      spam: { success: 1, ip: { appears: 1, frequency: 26 } },
    }
    const blocklists = async () =>
      (await findSightings(ip, signal())).map(({ state, text }) => `${state}: ${text}`)
    const lookup = async () => [(await dshieldReport(ip)).reports, (await stopForumSpam(ip)).times]
    const told = [
      "seen: 1,200 unwanted packets logged at 33 targets.",
      "seen: Reported 26 times for forum spam.",
    ]
    let asked: ReturnType<typeof vi.spyOn>
    let stored: Map<string, string>

    beforeEach(() => {
      stored = new Map()
      vi.stubGlobal("sessionStorage", {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
        removeItem: (key: string) => void stored.delete(key),
      })
      asked = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (input) =>
          Response.json(String(input).includes("sans.edu") ? raw.dshield : raw.spam)
        )
    })
    afterEach(() => vi.unstubAllGlobals())

    it("reads the same answer whichever page asked first, also after a reload", async () => {
      expect(await blocklists()).toEqual(told)
      expect(await lookup()).toEqual([1200, 26])
      clearCache()
      expect(await lookup()).toEqual([1200, 26])
      expect(asked).toHaveBeenCalledTimes(2)

      clearCache()
      stored.clear()
      expect(await lookup()).toEqual([1200, 26])
      expect(await blocklists()).toEqual(told)
      clearCache()
      expect(await blocklists()).toEqual(told)
      expect(asked).toHaveBeenCalledTimes(4)
    })

    it("leaves alone what an older version stored under the plain address", async () => {
      const entry = (value: unknown) => JSON.stringify({ value, expiresAt: Date.now() + 60_000 })
      stored.set(`netdash-cache:${urls.dshield}`, entry(raw.dshield))
      stored.set(`netdash-cache:${urls.spam}`, entry(raw.spam))
      expect(await lookup()).toEqual([1200, 26])
      expect(await blocklists()).toEqual(told)
    })

    it("does not pass on a dshield answer about something else", async () => {
      asked.mockImplementation(async () => Response.json({ ip: { number: false, count: 495665 } }))
      expect((await findSightings(ip, signal())).map(({ state }) => state)).toEqual([
        "unchecked",
        "unchecked",
      ])
    })
  })
})

describe("readInput", () => {
  const read = (text: string) => {
    const reading = readInput(text)
    return reading.ok ? reading.asked.value : reading.error
  }

  it.each([
    ["8.8.8.8", "8.8.8.8"],
    ["8.8.8.8/32", "8.8.8.8"],
    ["[8.8.8.8]", "8.8.8.8"],
    ["::ffff:8.8.8.8", "8.8.8.8"],
    ["550 5.7.1 Client host [8.8.8.8] blocked using zen.spamhaus.org", "8.8.8.8"],
    ["connect from unknown[10.0.0.4], client 8[.]8[.]8[.]8:25", "8.8.8.8"],
    ["Received: from x ([IPv6:2001:4860:4860::8888]) at 12:01:33", "2001:4860:4860::8888"],
    ["https://www.example.com/a", "example.com"],
    ["mail.example.co.uk", "mail.example.co.uk"],
  ])("finds what to check in %s", (text, value) => {
    expect(read(text)).toBe(value)
  })

  it("keeps the whole host for the website lookup", () => {
    expect(readInput("www.example.com")).toEqual({
      ok: true,
      asked: { kind: "domain", value: "example.com", host: "www.example.com" },
    })
  })

  it.each([
    ["10.1.2.3", /not a public address \(private\)/],
    ["rejected from [192.168.1.5]", /192\.168\.1\.5 is not a public/],
    ["8.8.8.0/24", /one address at a time/],
    ["8.8.8.8 and 1.1.1.1", /holds 2 public addresses/],
    ["printer.local", /only hold names from public DNS/],
    ["not a target", /Enter an IP address or a domain/],
  ])("explains why it cannot check %s", (text, message) => {
    expect(read(text)).toMatch(message)
  })
})

it("lets neither websites nor mail servers use up the whole limit", () => {
  const web = ["w1", "w2", "w3", "w4", "w5", "w6"]
  expect(shareLimit(web, ["m1"], 4)).toEqual(["w1", "w2", "w3", "m1"])
  expect(shareLimit(web, ["m1", "m2", "m3"], 4)).toEqual(["w1", "w2", "m1", "m2"])
  expect(shareLimit(["w1"], ["m1", "m2", "m3", "m4"], 4)).toEqual(["w1", "m1", "m2", "m3"])
})

describe("report text", () => {
  const report: Report = {
    input: "192.0.2.9",
    kind: "ip",
    subjects: [
      {
        value: "192.0.2.9",
        kind: "ip",
        role: "input",
        checks: [
          { zone: spamcop, verdict: { state: "clean" } },
          { zone: zone("psbl.surriel.com"), verdict: { state: "unchecked", why: "no-answer" } },
          { zone: zone("all.s5h.net"), verdict: null },
        ],
      },
    ],
    notes: [],
    settled: false,
    missing: null,
    dynamic: false,
    sightings: [],
  }

  it("says what was not checked, spamhaus above all", () => {
    expect(reportText(report).split("\n")).toEqual([
      "Blocklist check of 192.0.2.9",
      "192.0.2.9 (address): on 0 of 1 lists that could be checked",
      "  could not check: PSBL",
      "  not finished: s5h.net",
      "  not asked: Spamhaus",
    ])
    expect(reportJson(report).subjects[0].lists.map((one) => one.result)).toEqual([
      "not listed",
      "could not check",
      "not finished",
      "not asked",
    ])
  })
})

describe("runBlocklistCheck", () => {
  const answers = (reply: (name: string, type: string) => object) =>
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      init?.signal?.throwIfAborted()
      const url = new URL(String(input))
      const body = reply(url.searchParams.get("name") ?? "", url.searchParams.get("type") ?? "")
      return new Response(JSON.stringify(body))
    })
  const context = () => ({ signal: signal(), update: () => {} })

  it("checks a domain, its website and its mail servers, and says when it does not exist", async () => {
    answers((name, type) => {
      const listed = /^(?:test\.|2\.0\.0\.127\.|7\.113\.0\.8\.bl\.spamcop)/.test(name)
      if (type === "A" && listed)
        return { Status: 0, Answer: [{ name, type: 1, data: "127.0.0.2" }] }
      if (type === "MX" && name === "example.com") {
        return { Status: 0, Answer: [{ name, type: 15, data: "10 mx.example.com." }] }
      }
      if (type === "A" && name === "mx.example.com") {
        return { Status: 0, Answer: [{ name, type: 1, data: "8.0.113.7" }] }
      }
      return { Status: 3 }
    })
    const report = await runBlocklistCheck(context(), {
      kind: "domain",
      value: "example.com",
      host: "www.example.com",
    })
    expect(report.missing).toBe("www.example.com")
    expect(report.subjects.map((one) => `${one.role} ${one.value}`)).toEqual([
      "name example.com",
      "mail 8.0.113.7",
    ])
    const mail = report.subjects[1].checks.filter(({ verdict }) => verdict?.state === "listed")
    expect(mail.map(({ zone: one }) => one.zone)).toEqual(["bl.spamcop.net"])
  })

  it("fails instead of reporting a clean address when nothing could be asked", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"))
    await expect(
      runBlocklistCheck(context(), { kind: "ip", value: "8.8.8.8" })
    ).rejects.toMatchObject({ kind: "unreachable" })
  })
})
