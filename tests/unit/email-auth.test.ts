import { describe, expect, it, vi } from "vitest"
import { isDkim, noKeyReason, probeDkim, readDkim, rsaKeyBits } from "@/lib/email/dkim"
import { discoverDmarc, readDmarc, treeWalk } from "@/lib/email/dmarc"
import type { Ask, Lookup, LookupType } from "@/lib/email/dns"
import {
  checksOf,
  findingsOf,
  sendsMail,
  spamReason,
  verdictOf,
  type EmailFinding,
} from "@/lib/email/findings"
import { checkMx } from "@/lib/email/mx"
import { providerOfMx, serviceOfInclude } from "@/lib/email/providers"
import { diagnoseEmail, type EmailReport } from "@/lib/email/report"
import {
  countAddresses,
  evaluateSpf,
  explainSpfTerm,
  isMinimum,
  lintSpf,
  parseSpfTerm,
  repairSpf,
} from "@/lib/email/spf"
import { readReportAddresses, readTags, tagValue } from "@/lib/email/tags"
import { readEmailTarget, readSelectors } from "@/lib/email/target"
import {
  checkBimi,
  checkDane,
  checkMtaSts,
  checkTlsReporting,
  policyAllows,
  readPolicy,
  type PolicyFetch,
} from "@/lib/email/transport"

type Entry =
  string[] | "FAIL" | "NOPE" | { alias: string; values?: string[] } | { signed: string[] }

// a zone in a few lines; a name nobody mentions does not exist, unless something sits below it
function zone(entries: Record<string, Entry>, wildcard?: Record<string, Entry>): Ask {
  return async (name: string, type: LookupType): Promise<Lookup> => {
    const entry = entries[`${name} ${type}`] ?? wildcard?.[type]
    const found = {
      ok: true as const,
      exists: true,
      values: [],
      ttl: 300,
      alias: null,
      signed: false,
    }
    if (entry === "FAIL") return { ok: false, reason: "timeout", error: new Error("timeout") }
    if (Array.isArray(entry)) return { ...found, values: entry }
    if (entry && entry !== "NOPE") {
      return "alias" in entry
        ? { ...found, alias: entry.alias, values: entry.values ?? [] }
        : { ...found, values: entry.signed, signed: true }
    }
    const exists = Object.keys(entries).some((key) => {
      const owner = key.split(" ")[0]
      return owner === name || owner.endsWith(`.${name}`)
    })
    return { ...found, exists }
  }
}

describe("input", () => {
  it.each([
    ["https://www.Example.com/path?q=1", "example.com", null],
    ["user@example.com", "example.com", null],
    ["Alice <alice@example.com>", "example.com", null],
    ["example.com:25", "example.com", null],
    ["evil[.]example", "evil.example", null],
    ["_dmarc.example.com", "example.com", null],
    ["_smtp._tls.example.co.uk", "example.co.uk", null],
    ["google._domainkey.example.com", "example.com", "google"],
    ["mail.example.com", "mail.example.com", null],
    ["www.com", "www.com", null],
  ])("reads %s", (input, domain, selector) => {
    expect(readEmailTarget(input)).toEqual({ domain, selector })
  })

  it.each(["", "localhost", "not a domain", "192.0.2.1", "_dmarc.com"])("refuses %j", (input) => {
    expect(readEmailTarget(input)).toBeNull()
  })

  it("takes selectors as a list, a tag or a record name", () => {
    expect(readSelectors("google, s=S1; key._domainkey.example.com").selectors).toEqual([
      "google",
      "s1",
      "key",
    ])
    expect(readSelectors("bad!name").invalid).toEqual(["bad!name"])
  })
})

describe("tag lists", () => {
  it("keeps the padding of a base64 value", () => {
    expect(tagValue(readTags("v=DKIM1; k=rsa; p=abc=="), "p")).toBe("abc==")
  })

  it("reads report addresses, drops the obsolete size limit and names what is wrong", () => {
    const { addresses, invalid } = readReportAddresses(
      "mailto:d@example.com!10m, https://r.example.net/x, reports@example.com"
    )
    expect(addresses.map((entry) => entry.host)).toEqual(["example.com", "r.example.net"])
    expect(addresses[0].address).toBe("d@example.com")
    expect(invalid).toEqual(["reports@example.com"])
  })
})

describe("spf terms (rfc 7208)", () => {
  it("splits qualifier, name, value and prefix length", () => {
    expect(parseSpfTerm("~a:mail.example.com/24//64")).toMatchObject({
      qualifier: "~",
      name: "a",
      value: "mail.example.com",
      cidr: "/24//64",
    })
    expect(parseSpfTerm("ip6:2001:db8::/32")).toMatchObject({ name: "ip6", value: "2001:db8::/32" })
    expect(parseSpfTerm("redirect=_spf.example.com")).toMatchObject({ modifier: true })
  })

  it.each([
    ["ip4:192.0.2.999", /not an IPv4/],
    ["ip4:192.0.2.0/33", /not an IPv4/],
    ["ip6:2001:db8::/129", /not an IPv6/],
    ["ipv4:192.0.2.1", /write ip4:/],
    ["192.0.2.1", /needs ip4: in front, so write ip4:192\.0\.2\.1$/],
    // without the minus the advice would allow what the owner refuses
    ["-192.0.2.1", /so write -ip4:192\.0\.2\.1$/],
    ["~a:192.0.2.1", /so write ~ip4:192\.0\.2\.1 instead/],
    ["-ipv4:192.0.2.1", /write -ip4:/],
    ["ip6:[2001:db8::1]", /not an IPv6.*write ip6:2001:db8::1 instead/],
    ["-ip6:[2001:db8::]/32", /write -ip6:2001:db8::\/32 instead/],
    ["a:[2001:db8::1]", /write ip6:2001:db8::1 instead/],
    // the port is no part of the address, so there is nothing to suggest
    ["ip6:[2001:db8::1]:25", /is not an IPv6 address or range$/],
    ["includes:example.com", /write include:/],
    ["include:", /needs a domain/],
    ["a/33", /prefix length/],
    ["all:x", /takes no value/],
    // section 7.1: a name ends in a macro or in a label that is not all digits
    ["a:198.51.100.7", /write ip4:198\.51\.100\.7 instead/],
    ["mx:198.51.100.0/24", /write ip4:198\.51\.100\.0\/24 instead/],
    ["a:2001:db8::1", /write ip6:2001:db8::1 instead/],
    ["a:mail", /needs a full domain/],
    ["exp=", /needs a domain/],
    ["exists:%i.x.example", /starts no macro/],
    ["note=%{x}", /starts no macro/],
  ])("calls %s an error", (term, reason) => {
    expect(lintSpf(`v=spf1 ${term} -all`).errors.join()).toMatch(reason)
  })

  it.each([
    "a:mail.example.com./24//64",
    "mx:example.xn--p1ai",
    "include:%{ir}.%{v}.%{d}",
    "exists:%{l1r+-}.%{d2}.x.example",
    "note=100%%",
  ])("takes %s for a term", (term) => {
    expect(lintSpf(`v=spf1 ${term} -all`).errors).toEqual([])
  })

  it("does not say that the end of an included record decides about other servers", () => {
    const explain = (term: string, included?: boolean) =>
      explainSpfTerm(parseSpfTerm(term), included)
    expect(explain("-all")).toBe("Mail from any other server fails.")
    for (const all of ["-all", "~all", "?all"])
      expect(explain(all, true)).toMatch(/^Ends this list/)
    expect(explain("+all", true)).toMatch(/^Every server on the internet/)
  })

  it("takes no white space but the plain space", () => {
    for (const end of ["\n", "\r\n", "\t", "\u00a0", "\u200b"])
      expect(lintSpf(`v=spf1 mx -all${end}`).errors.join()).toMatch(/line break.*after -all/)
    expect(lintSpf("v=spf1  mx -all  ").errors).toEqual([])
  })

  it("reads a bare all as +all", () => {
    expect(lintSpf("v=spf1 all").all).toBe("+")
  })

  it("knows a plus sign as the same term", () => {
    expect(lintSpf("v=spf1 mx +MX ~all").warnings).toEqual(["+MX is listed twice"])
    expect(lintSpf("v=spf1 mx -mx ~all").warnings).toEqual([])
  })

  it("points out terms after all, an overridden redirect and include=", () => {
    const { warnings, redirect } = lintSpf("v=spf1 include=a.example -all mx redirect=b.example")
    expect(warnings.join("\n")).toMatch(/mx comes after all/)
    expect(warnings.join("\n")).toMatch(/redirect=b.example is ignored/)
    expect(warnings.join("\n")).toMatch(/include takes a colon/)
    expect(redirect).toBeNull()
  })
})

describe("spf as a tree", () => {
  it("counts lookups through every include and redirect", async () => {
    const report = await evaluateSpf(
      "example.com",
      zone({
        "example.com TXT": ["other", "v=spf1 a mx include:one.example ip4:192.0.2.0/24 ~all"],
        "example.com A": ["192.0.2.1"],
        "example.com MX": ["10 mx.example.com."],
        "mx.example.com A": ["198.51.100.1"],
        "one.example TXT": ["v=spf1 include:two.example exists:%{i}.x.example -all"],
        "two.example TXT": ["v=spf1 ip4:203.0.113.0/25 -all"],
      })
    )
    expect(report.state).toBe("valid")
    expect(report.lookups).toBe(5)
    expect(report.voids).toBe(0)
    expect(report.all).toBe("~")
    expect(report.ipv4Count).toBe(256 + 1 + 128)
  })

  it("is broken past ten lookups, however deep they sit", async () => {
    const names = "abcdef".split("")
    const entries: Record<string, Entry> = {
      "example.com TXT": [`v=spf1 ${names.map((n) => `include:${n}.example`).join(" ")} -all`],
    }
    for (const name of names) entries[`${name}.example TXT`] = ["v=spf1 exists:%{i}.x.example -all"]
    const report = await evaluateSpf("example.com", zone(entries))
    expect(report.lookups).toBe(12)
    expect(report.state).toBe("permerror")
    expect(report.errors.join()).toMatch(/needs 12 DNS lookups/)

    entries["f.example TXT"] = ["v=spf1 include:%{i}.x.example -all"]
    const open = await evaluateSpf("example.com", zone(entries))
    expect(open).toMatchObject({ lookups: 12, atLeast: true })
    expect(open.errors.join()).toMatch(/needs at least 12 DNS lookups/)
    expect(open.root.steps.map(isMinimum)).toEqual([...names.map((name) => name === "f"), false])
  })

  it("does not count what comes after all, nor a redirect beside it", async () => {
    const report = await evaluateSpf(
      "example.com",
      zone({
        "example.com TXT": ["v=spf1 ip4:192.0.2.1 redirect=x.example -all include:y.example"],
      })
    )
    expect(report.lookups).toBe(0)
    expect(report.state).toBe("valid")
  })

  it("allows two empty lookups and fails on the third", async () => {
    const names = ["a", "b", "c"]
    const build = (count: number) =>
      zone({
        "example.com TXT": [
          `v=spf1 ${names
            .slice(0, count)
            .map((n) => `a:${n}.example`)
            .join(" ")} -all`,
        ],
      })
    expect((await evaluateSpf("example.com", build(2))).state).toBe("valid")
    const three = await evaluateSpf("example.com", build(3))
    expect(three.voids).toBe(3)
    expect(three.state).toBe("permerror")
  })

  it("is broken by an include with no record, by a loop and by two records", async () => {
    const missing = await evaluateSpf(
      "example.com",
      zone({ "example.com TXT": ["v=spf1 include:gone.example -all"] })
    )
    expect(missing.errors).toEqual(["gone.example has no SPF record"])

    const loop = await evaluateSpf(
      "example.com",
      zone({
        "example.com TXT": ["v=spf1 include:a.example -all"],
        "a.example TXT": ["v=spf1 include:example.com -all"],
      })
    )
    expect(loop.errors.join()).toMatch(/includes itself/)

    const two = await evaluateSpf(
      "example.com",
      zone({ "example.com TXT": ["v=spf1 -all", "v=spf1 mx -all"] })
    )
    expect(two.state).toBe("permerror")
    expect(two.errors.join()).toMatch(/2 SPF records/)
  })

  it("keeps a lookup that failed apart from a record that is missing", async () => {
    const root = await evaluateSpf("example.com", zone({ "example.com TXT": "FAIL" }))
    expect(root.state).toBe("failed")

    const nested = await evaluateSpf(
      "example.com",
      zone({ "example.com TXT": ["v=spf1 include:slow.example -all"], "slow.example TXT": "FAIL" })
    )
    expect(nested.state).toBe("valid")
    expect(nested.unanswered).toEqual(["slow.example"])
  })

  it("finds the term that lets everyone in, also inside an include", async () => {
    const report = await evaluateSpf(
      "example.com",
      zone({
        "example.com TXT": ["v=spf1 include:open.example -all"],
        "open.example TXT": ["v=spf1 +all"],
      })
    )
    expect(report.open).toBe("include:open.example")
    const closed = await evaluateSpf("x.example", zone({ "x.example TXT": ["v=spf1 -all"] }))
    expect(closed.open).toBeNull()
    const whole = await evaluateSpf(
      "x.example",
      zone({ "x.example TXT": ["v=spf1 a/0 -all"], "x.example A": ["192.0.2.1"] })
    )
    expect(whole.open).toBe("a/0")
  })

  it.each([
    // a dead include stops receivers only when they get to it
    ["ip4:0.0.0.0/0 include:gone.example -all", { open: "ip4:0.0.0.0/0", stop: null }],
    ["include:gone.example +all", { open: null, stop: "include:gone.example", passes: false }],
    ["mx include:gone.example -all", { open: null, stop: "include:gone.example", passes: true }],
    ["redirect=gone.example ip4:192.0.2.1", { stop: "redirect=gone.example", passes: true }],
    // a syntax error voids everything, wherever it stands
    ["ip4:0.0.0.0/0 ip4:oops -all", { open: null, stop: null, passes: false }],
    ["include:broken.example +all", { open: null, stop: "include:broken.example" }],
    ["redirect=open.example", { open: "redirect=open.example" }],
    ["?include:open.example -all", { open: null, passes: false }],
    // a list is a name by the letter, so only who gets to it is affected
    ["mx include:a.example,b.example -all", { stop: "include:a.example,b.example", passes: true }],
    ["a:a.example,b.example mx -all", { state: "valid", stop: null, passes: true }],
    ["mx -all include:a.example,b.example", { state: "valid" }],
    // without a macro the name is the same for every sender, so one address lets them all in
    ["exists:host.example -all", { open: "exists:host.example", openOver: null }],
    ["exists:%{d} -all", { open: null, passes: false }],
    ["exists:gone.example -all", { open: null, passes: false }],
    ["exists:%{i}.host.example -all", { open: null, uncounted: true, lookups: 1, atLeast: false }],
    [
      "include:%{i}.host.example -all",
      { uncounted: true, ipv4Count: 0, lookups: 1, atLeast: true },
    ],
    [
      "ip4:0.0.0.0/1 ip4:192.0.2.1 ip4:128.0.0.0/1 -all",
      { open: "ip4:0.0.0.0/1 and ip4:128.0.0.0/1", openOver: "IPv4" },
    ],
    ["ip4:0.0.0.0/1 -all", { open: null, ipv4Count: 2 ** 31 }],
    ["ip6:::/0 -all", { open: "ip6:::/0", openOver: "IPv6" }],
  ])("reads %s from the left, as receivers do", async (terms, found) => {
    const report = await evaluateSpf(
      "example.com",
      zone({
        "example.com TXT": [`v=spf1 ${terms}`],
        "example.com MX": ["10 mx.example.com."],
        "mx.example.com A": ["198.51.100.1"],
        "open.example TXT": ["v=spf1 +all"],
        "broken.example TXT": ["v=spf1 ip4:0.0.0.0/0 ip4:oops -all"],
        "host.example A": ["192.0.2.7"],
      })
    )
    expect(report).toMatchObject(found)
  })

  const V4 = "a mx a:mail.example.com"
  const empty = (raws: string[], within: string | null = null) =>
    raws.map((raw) => ({ raw, servers: [], within }))
  const NAMES = V4.split(" ")
  const PAIR = { raw: "mx:pair.example", servers: ["p1.example", "p2.example"], within: null }
  it.each([
    [`${V4} ip6:2001:db8::1 ~all`, { family: "IPv6", terms: empty(NAMES), lookups: 3 }],
    [`${V4} include:both.example ~all`, { family: "IPv6", terms: empty(NAMES), lookups: 3 }],
    ["a:six.example a:six.example a:six.example a ~all", { family: "IPv4", lookups: 3 }],
    [
      "include:held.example ip6:2001:db8::1 ~all",
      { family: "IPv6", terms: empty(NAMES, "held.example") },
    ],
    // some receivers count each mail server, also one behind the servers that do match
    ["a mx:pair.example ip6:2001:db8::1 ~all", { terms: [...empty(["a"]), PAIR], lookups: 3 }],
    [
      "a a mx:mixed.example ip6:2001:db8::1 ~all",
      {
        terms: [
          ...empty(["a", "a"]),
          { ...PAIR, raw: "mx:mixed.example", servers: ["p1.example"] },
        ],
      },
    ],
    // a server listed later matches none of these, and names that do not exist fail everyone
    ["exists:%{i}.x.example a:no1.example a:no2.example ip4:192.0.2.9 ~all", { family: "IPv4" }],
    [
      "exists:%{i}.x.example a:no1.example a:no2.example ip4:192.0.2.9 ip6:2001:db8::1 ~all",
      { family: null, lookups: 3 },
    ],
    // names without any address and names with only ipv4 add up, each family for itself
    [
      "a exists:%{i}.x.example a:no1.example a:no2.example include:both.example ~all",
      {
        family: null,
        terms: [
          ...["exists:%{i}.x.example", "a:no1.example", "a:no2.example"].map((raw) => ({ raw })),
          { raw: "a", over: "IPv6" },
        ],
      },
    ],
    // whoever a term for everyone lets in needs no other term
    [`${V4} +all`, null],
    ["mx:pair.example ip6:2001:db8::1 ~all", null],
    // the servers behind the third empty lookup are listed before it as well
    [`ip6:2001:db8::1 ${V4} ip6:2001:db8::1 ~all`, null],
    [`a:six.example//64 ${V4} a:six.example ~all`, null],
    // two are allowed, nobody on ipv6 comes after them, or everyone on ipv6 comes before them
    ["a mx ip6:2001:db8::1 ~all", null],
    [`${V4} ip4:192.0.2.9 ~all`, null],
    [`ip6:2001:db8::1 include:both.example ${V4} ~all`, null],
  ])("knows who runs into the limit of empty lookups in %s", async (terms, starved) => {
    const report = await evaluateSpf(
      "example.com",
      zone({
        "example.com TXT": [`v=spf1 ${terms}`],
        "example.com A": ["192.0.2.1"],
        "example.com MX": ["10 mx.example.com."],
        "mx.example.com A": ["192.0.2.2"],
        "mail.example.com A": ["192.0.2.3"],
        "pair.example MX": ["10 p1.example.", "20 p2.example."],
        "mixed.example MX": ["10 p1.example.", "20 six.example."],
        "p1.example A": ["192.0.2.4"],
        "p2.example A": ["192.0.2.5"],
        "six.example AAAA": ["2001:db8::6"],
        "both.example TXT": ["v=spf1 ip4:203.0.113.0/24 ip6:2001:db8:1::/48 -all"],
        "held.example TXT": [`v=spf1 ${V4} -all`],
        "held.example A": ["192.0.2.1"],
        "held.example MX": ["10 mx.example.com."],
      })
    )
    expect(report.state).toBe("valid")
    if (starved) expect(report.starved).toMatchObject(starved)
    else expect(report.starved).toBeNull()
  })

  it("takes a null mx for an answer, not for an empty lookup", async () => {
    const report = await evaluateSpf(
      "example.com",
      zone({
        "example.com TXT": ["v=spf1 mx a:one.example a:two.example ip4:192.0.2.1 -all"],
        "example.com MX": ["0 ."],
      })
    )
    expect(report).toMatchObject({ state: "valid", voids: 2, passes: true })
    expect(report.root.steps[0].note).toMatch(/takes no mail/)
  })

  it("follows a macro that stands for the domain itself", async () => {
    const report = await evaluateSpf(
      "shop.example.com",
      zone({
        "shop.example.com TXT": ["v=spf1 include:_spf.%{d2} -all"],
        "_spf.example.com TXT": ["v=spf1 ip4:192.0.2.0/24 -all"],
      })
    )
    expect(report).toMatchObject({ lookups: 1, atLeast: false, uncounted: false, ipv4Count: 256 })
  })

  it("still reads exp= after all, where nearly everyone puts it", async () => {
    const report = await evaluateSpf(
      "example.com",
      zone({ "example.com TXT": ["v=spf1 ip4:192.0.2.1 -all exp=why.example.com mx"] })
    )
    expect(report.root.steps.map((step) => step.used)).toEqual([true, true, true, false])
  })

  it("does not take a verification string or a near miss for spf", async () => {
    const report = await evaluateSpf(
      "example.com",
      zone({ "example.com TXT": ["site-verification=v=spf1 x", "v=spf1include:a.example -all"] })
    )
    expect(report.state).toBe("none")
    expect(report.strays).toEqual(["v=spf1include:a.example -all"])
  })

  it("counts overlapping ranges once", () => {
    expect(
      countAddresses([
        [0, 9],
        [5, 14],
        [100, 100],
      ])
    ).toBe(16)
  })

  it("repairs what a machine can and leaves a good record alone", async () => {
    const repair = async (record: string | string[], more: Record<string, Entry> = {}) =>
      repairSpf(
        await evaluateSpf("example.com", zone({ "example.com TXT": [record].flat(), ...more }))
      ).value
    expect(await repair("v=spf1 ip4:192.0.2.1 -all")).toBeNull()
    expect(await repair("v=spf1 ipv4:192.0.2.1 192.0.2.2 +all")).toBe(
      "v=spf1 ip4:192.0.2.1 ip4:192.0.2.2 ~all"
    )
    expect(await repair(["v=spf1 mx -all", "v=spf1 include:a.example ~all"])).toBe(
      "v=spf1 mx include:a.example ~all"
    )
    expect(await repair("v=spf1 ptr include:gone.example ip4:192.0.2.1 -all")).toBe(
      "v=spf1 ip4:192.0.2.1 -all"
    )
    expect(await repair("v=spf1 ip4:192.0.2.1 -all exp=why.example.com")).toBeNull()
    // what nobody read was still meant, so it moves to where receivers read it
    expect(await repair("v=spf1 ip4:192.0.2.1 -all include:a.example")).toBe(
      "v=spf1 ip4:192.0.2.1 include:a.example -all"
    )
    expect(await repair("v=spf1 redirect=a.example -all")).toBe("v=spf1 include:a.example -all")
    const commas = "v=spf1 include:a.example, include:b.example; ~all"
    expect(lintSpf(commas).errors).toHaveLength(2)
    expect(lintSpf(commas).errors[0]).toMatch(/terms with spaces/)
    expect(await repair(commas)).toBe("v=spf1 include:a.example include:b.example ~all")
    expect(lintSpf("v=spf1 exists:%{i,}.x.example -all").errors).toEqual([])
    expect(await repair("v=spf1 ip6:[2001:db8::1] -[2001:db8::2] mx +mx -all")).toBe(
      "v=spf1 ip6:2001:db8::1 -ip6:2001:db8::2 mx -all"
    )
    expect(await repair("v=spf1 redirect=a.example mx +include:a.example -all")).toBe(
      "v=spf1 include:a.example mx -all"
    )
    const some = { "a.example TXT": ["v=spf1 ip4:192.0.2.5 -all"] }
    for (const typed of ["mx include:a.example -all\n", "mx\u00a0include:a.exa\u200bmple -all"])
      expect(await repair(`v=spf1 ${typed}`, some)).toBe("v=spf1 mx include:a.example -all")
    // two records pasted as one
    expect(await repair("v=spf1 mx -all v=spf1 include:a.example -all")).toBe(
      "v=spf1 mx include:a.example -all"
    )
  })
})

describe("dkim (rfc 6376, rfc 8301, rfc 8463)", () => {
  const ED = btoa("k".repeat(32))

  it("reads the size of a real key, and refuses a key it cannot read", async () => {
    const pair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 1024,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"]
    )) as CryptoKeyPair
    const der = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey))
    expect(rsaKeyBits(der)).toBe(1024)
    const key = readDkim("s1", `v=DKIM1; k=rsa; p=${Buffer.from(der).toString("base64")}`)
    expect(key.bits).toBe(1024)
    expect(key.problems).toEqual([])
    expect(readDkim("s1", `v=DKIM1; p=${btoa("not a key")}`).problems.join()).toMatch(
      /cannot be read/
    )
  })

  it("accepts a record without v=, which the standard only recommends", () => {
    expect(isDkim(`k=ed25519; p=${ED}`)).toBe(true)
    expect(isDkim("v=spf1 include:x.example -all")).toBe(false)
    expect(readDkim("s1", `k=ed25519; v=DKIM1; p=${ED}`).problems.join()).toMatch(/first tag/)
  })

  it.each([
    [`v=DKIM1; k=ed25519;\u00a0p=${ED}`, /special space next to p=/],
    [`v=DKIM1\u00a0; p=${ED}`, /special space next to v=/],
    [`v=DKIM1; P=${ED}`, /capital P=/],
  ])("finds no key in %j", (text, reason) => {
    expect(isDkim(text)).toBe(false)
    expect(noKeyReason(text)).toMatch(reason)
  })

  it.each([
    [`k=ed25519; k=ed25519; p=${ED}`, "k= appears more than once"],
    [`k=ed25519; foo; p=${ED}`, "foo has no = sign, so it is no tag"],
    [`k=ed25519;; p=${ED}`, "Two semicolons follow each other with nothing between them"],
    [
      `k=ed25519;\u00a0t=s; p=${ED}`,
      "There is a special space next to t=, so that tag is not read",
    ],
    // white space around a tag, a tag nobody knows and a semicolon at the end are all fine
    [`k = ed25519 ;\tK=x; p=${ED}; `, null],
  ])("treats a tag list with one mistake as broken: %j", (tags, problem) => {
    expect(readDkim("s1", `v=DKIM1; ${tags}`).problems).toEqual(problem ? [problem] : [])
  })

  it("reads revoked, testing and sha-1 only keys", () => {
    expect(readDkim("s1", "v=DKIM1; p=").revoked).toBe(true)
    expect(readDkim("s1", `v=DKIM1; k=ed25519; t=y:s; p=${ED}`).testing).toBe(true)
    expect(readDkim("s1", `v=DKIM1; k=ed25519; h=sha1; p=${ED}`).problems.join()).toMatch(/SHA-1/)
  })

  it("separates found, dangling, unanswered and absent selectors", async () => {
    const report = await probeDkim(
      "example.com",
      zone({
        "google._domainkey.example.com TXT": [`v=DKIM1; k=ed25519; p=${ED}`],
        "s1._domainkey.example.com TXT": { alias: "s1.gone.example" },
        "k1._domainkey.example.com TXT": "FAIL",
      }),
      ["mine"]
    )
    expect(report.keys.map((key) => key.selector)).toEqual(["google"])
    expect(report.broken).toEqual([{ selector: "s1", alias: "s1.gone.example", texts: [] }])
    expect(report.unanswered).toEqual(["k1"])
    expect(report.absent).toEqual(["mine"])
  })

  it("reports a text under a usual selector that is no key", async () => {
    const texts = ["v=DKIM1; k=rsa;"]
    const own = { "mail._domainkey.example.com TXT": texts }
    const report = await probeDkim("example.com", zone(own))
    expect(report).toMatchObject({ keys: [], broken: [{ selector: "mail", alias: null, texts }] })
    expect(noKeyReason(texts[0])).toMatch(/no p= tag/)
    expect(noKeyReason(`v=dkim1; p=${ED}`)).toMatch(/start with v=DKIM1/)
    // a wildcard text says nothing about a selector
    expect((await probeDkim("example.com", zone({}, { TXT: texts }))).broken).toEqual([])
  })

  it("does not call the spare selector of a provider broken, unless a message named it", async () => {
    const at = (n: number) => `selector${n}-example-com._domainkey.tenant.onmicrosoft.com`
    const entries = {
      "selector1._domainkey.example.com TXT": {
        alias: at(1),
        values: [`v=DKIM1; k=ed25519; p=${ED}`],
      },
      "selector2._domainkey.example.com TXT": { alias: at(2) },
      "s1._domainkey.example.com TXT": { alias: "s1.gone.example" },
    }
    const { broken, spare } = await probeDkim("example.com", zone(entries))
    expect(broken.map(({ selector }) => selector)).toEqual(["s1"])
    expect(spare).toEqual([{ selector: "selector2", alias: at(2), beside: "selector1" }])
    const named = await probeDkim("example.com", zone(entries), ["selector2"])
    expect(named.broken.map(({ selector }) => selector)).toEqual(["selector2", "s1"])
    expect(named.spare).toEqual([])
  })

  it("takes a selector that leads back to the domain for a wildcard that some servers miss", async () => {
    const home = { alias: "example.com", values: ["v=spf1 -all", "site-verification=x"] }
    const entries = { "dkim._domainkey.example.com TXT": home, "_domainkey.example.com TXT": home }
    const report = await probeDkim("example.com", zone(entries), ["dkim"])
    expect(report).toMatchObject({ keys: [], broken: [], absent: ["dkim"], hidden: "unknown" })
  })

  it("keeps every record under a selector, and lets the best one speak", async () => {
    const sound = `v=DKIM1; k=ed25519; p=${ED}`
    for (const other of ["v=DKIM1; p=", "v=DKIM1; k=rsa; p=AAAA", "site-verification=x"]) {
      for (const values of [
        [sound, other],
        [other, sound],
      ]) {
        const own = { "google._domainkey.example.com TXT": values }
        const { keys } = await probeDkim("example.com", zone(own))
        expect(keys).toMatchObject([{ selector: "google", record: sound, others: [other] }])
      }
    }
  })

  it("claims a hidden key only when nothing else explains the name", async () => {
    const hidden = async (entries: Record<string, Entry>) =>
      (await probeDkim("example.com", zone(entries))).hidden
    expect(await hidden({ "odd42._domainkey.example.com TXT": ["v=DKIM1; p=x"] })).toBe("yes")
    expect(await hidden({ "google._domainkey.example.com TXT": ["v=DKIM1; p="] })).toBe("unknown")
    expect(await hidden({ "_domainkey.example.com TXT": ["o=~"] })).toBe("unknown")
  })

  it("knows that no name under _domainkey means no keys at all", async () => {
    const report = await probeDkim("example.com", zone({ "example.com TXT": ["x"] }))
    expect(report.hidden).toBe("no")
    expect(report.keys).toEqual([])
  })

  it("lets a wildcard answer for a named selector only when the name has no text of its own", async () => {
    const key = [`v=DKIM1; k=ed25519; p=${ED}`]
    const probe = async (own: Entry) => {
      const entries = { "acme._domainkey.example.com TXT": own }
      return probeDkim("example.com", zone(entries, { TXT: key }), ["acme"])
    }
    expect(await probe(key)).toMatchObject({ absent: [], broken: [] })
    expect(await probe([])).toMatchObject({ absent: ["acme"], broken: [] })
    expect((await probe(["unrelated"])).broken).toEqual([
      { selector: "acme", alias: null, texts: ["unrelated"] },
    ])
  })

  it("does not list a wildcard once per selector, nor take a wildcard spf for a key", async () => {
    const revoked = await probeDkim("example.com", zone({}, { TXT: ["v=DKIM1; p="] }))
    expect(revoked.keys).toEqual([])
    expect(revoked.wildcard?.revoked).toBe(true)
    const spf = await probeDkim("example.com", zone({}, { TXT: ["v=spf1 -all"] }))
    expect(spf.keys).toEqual([])
    expect(spf.wildcard).toBeNull()
    expect(spf.hidden).toBe("unknown")
  })
})

describe("dmarc records (rfc 9989)", () => {
  it("takes DMARC1 case sensitively and only in first place", async () => {
    for (const value of ["v=dmarc1; p=reject", "p=reject; v=DMARC1"]) {
      const report = await discoverDmarc("example.com", zone({ "_dmarc.example.com TXT": [value] }))
      expect(report.record).toBeNull()
      expect(report.steps[0].strays).toEqual([value])
    }
  })

  it("does not read a tag with a special space in it", async () => {
    const record = readDmarc("v=DMARC1;\u00a0p=reject; rua=mailto:d@example.com")
    expect(record).toMatchObject({ p: "none", usable: true })
    expect(record.problems).toEqual([
      "There is a special space next to p=, so that tag is not read",
    ])
    const value = "v=DMARC1\u00a0; p=reject"
    const report = await discoverDmarc("example.com", zone({ "_dmarc.example.com TXT": [value] }))
    expect(report.steps[0].strays).toEqual([value])
  })

  it.each([
    ["mailto:a@example.com ruf=mailto:b@example.com", /needs a semicolon before ruf=$/],
    ["mailto:a@example.com mailto:b@example.com", /needs a comma between the addresses$/],
    ["mailto: a@example.com", /holds a space, and an address has none$/],
    ["a@example.com", /needs mailto: in front of the address$/],
    ["mailto:a@example.com; mailto:b@example.com", /addresses go into rua= with commas between$/],
  ])("names what is wrong with rua=%s", (value, problem) => {
    const { problems } = readDmarc(`v=DMARC1; p=reject; rua=${value}`)
    expect(problems).toEqual([expect.stringMatching(problem)])
  })

  it("takes a report address with a subject", () => {
    const { rua, problems } = readDmarc("v=DMARC1; p=none; rua=mailto:a@example.com?subject=x")
    expect(rua).toMatchObject([{ address: "a@example.com", host: "example.com" }])
    expect(problems).toEqual([])
  })

  it("treats a bad policy as none when reports have somewhere to go, else as no record", () => {
    const watched = readDmarc("v=DMARC1; p=rejct; rua=mailto:a@example.com")
    expect(watched).toMatchObject({ p: "none", usable: true })
    expect(watched.problems.join()).toMatch(/p=rejct is not a policy/)
    expect(readDmarc("v=DMARC1; p=rejct").usable).toBe(false)
    expect(readDmarc("v=DMARC1; rua=mailto:a@example.com")).toMatchObject({
      p: "none",
      usable: true,
    })
  })

  it("reads np, t, psd and alignment, and keeps pct only as a legacy tag", () => {
    const record = readDmarc(
      "v=DMARC1; p=Reject; sp=quarantine; np=none; t=y; psd=n; adkim=s; pct=20; ri=3600; rua=mailto:a@example.com"
    )
    expect(record).toMatchObject({
      p: "reject",
      sp: "quarantine",
      np: "none",
      testing: true,
      psd: "n",
      adkim: "s",
      aspf: "r",
      pct: 20,
      legacy: ["pct", "ri"],
    })
  })
})

describe("dmarc discovery (rfc 9989 section 4.10)", () => {
  it("walks at most eight names, as in the example of the standard", () => {
    expect(treeWalk("a.b.c.d.e.f.g.h.i.j.mail.example.com")).toEqual([
      "a.b.c.d.e.f.g.h.i.j.mail.example.com",
      "g.h.i.j.mail.example.com",
      "h.i.j.mail.example.com",
      "i.j.mail.example.com",
      "j.mail.example.com",
      "mail.example.com",
      "example.com",
      "com",
    ])
    expect(treeWalk("example.com")).toEqual(["example.com", "com"])
    expect(treeWalk("a.b.c.d.e.f.example.com")).toHaveLength(8)
  })

  const parent = "v=DMARC1; p=reject; sp=quarantine; np=none; rua=mailto:a@example.com"

  it("uses sp for a name that exists and np for one that does not", async () => {
    const existing = await discoverDmarc(
      "shop.example.com",
      zone({ "_dmarc.example.com TXT": [parent], "shop.example.com A": ["192.0.2.1"] })
    )
    expect(existing).toMatchObject({ policy: "quarantine", tag: "sp", policyDomain: "example.com" })
    const made = await discoverDmarc(
      "nope.example.com",
      zone({ "_dmarc.example.com TXT": [parent] })
    )
    expect(made).toMatchObject({ policy: "none", tag: "np" })
  })

  it("prefers the domain's own record and still finds the organization above it", async () => {
    const report = await discoverDmarc(
      "mail.example.com",
      zone({
        "_dmarc.mail.example.com TXT": ["v=DMARC1; p=none; rua=mailto:a@example.com"],
        "_dmarc.example.com TXT": [parent],
      })
    )
    expect(report).toMatchObject({
      policy: "none",
      policyDomain: "mail.example.com",
      organizationalDomain: "example.com",
    })
  })

  it("stops at psd=y and takes the name below it as the organization", async () => {
    const report = await discoverDmarc(
      "a.mail.example.bank",
      zone({ "_dmarc.bank TXT": ["v=DMARC1; p=reject; psd=y; rua=mailto:a@x.bank"] })
    )
    expect(report.organizationalDomain).toBe("example.bank")
    expect(report.policy).toBe("reject")
  })

  it("discards doubled records at one name and keeps looking further up", async () => {
    const report = await discoverDmarc(
      "mail.example.com",
      zone({
        "_dmarc.mail.example.com TXT": ["v=DMARC1; p=none", "v=DMARC1; p=reject"],
        "_dmarc.example.com TXT": [parent],
        "mail.example.com A": ["192.0.2.1"],
      })
    )
    expect(report.steps[0].state).toBe("multiple")
    expect(report.policy).toBe("quarantine")
  })

  it("does not let a parent stand in for a broken record at the name itself", async () => {
    const report = await discoverDmarc(
      "shop.example.com",
      zone({
        "_dmarc.shop.example.com TXT": ["v=DMARC1; pp=none"],
        "_dmarc.example.com TXT": ["v=DMARC1; p=reject"],
        "shop.example.com A": ["192.0.2.1"],
      })
    )
    expect(report).toMatchObject({ record: null, policy: null, failed: false })
  })

  it("takes the policy for names below from the organization, not from a record in between", async () => {
    const report = await discoverDmarc(
      "shop.example.com",
      zone({
        "_dmarc.shop.example.com TXT": ["v=DMARC1; p=reject"],
        "_dmarc.example.com TXT": ["v=DMARC1; p=quarantine; sp=none; np=reject"],
      })
    )
    expect(report).toMatchObject({ policy: "reject", subdomains: "none", nonexistent: "reject" })
  })

  it("softens the policy by one step while testing", async () => {
    const test = async (p: string) =>
      (
        await discoverDmarc(
          "x.example",
          zone({ "_dmarc.x.example TXT": [`v=DMARC1; p=${p}; t=y`] })
        )
      ).policy
    expect(await test("reject")).toBe("quarantine")
    expect(await test("quarantine")).toBe("none")
  })

  it("says failed, not missing, when a lookup it needs did not answer", async () => {
    const report = await discoverDmarc("example.com", zone({ "_dmarc.example.com TXT": "FAIL" }))
    expect(report.failed).toBe(true)
    // a failure above a record of its own changes nothing
    const own = await discoverDmarc(
      "example.com",
      zone({ "_dmarc.example.com TXT": ["v=DMARC1; p=reject"], "_dmarc.com TXT": "FAIL" })
    )
    expect(own.failed).toBe(false)
  })
})

describe("mx", () => {
  it("orders by preference and reads each server", async () => {
    const report = await checkMx(
      "example.com",
      zone({
        "example.com MX": ["20 gone.example.com.", "10 mx.example.com.", "30 192.0.2.9."],
        "mx.example.com A": { alias: "real.example.net", values: ["8.8.8.8"] },
      })
    )
    expect(report.hosts.map((host) => [host.host, host.state])).toEqual([
      ["mx.example.com", "ok"],
      ["gone.example.com", "missing"],
      ["192.0.2.9", "literal"],
    ])
    expect(report.hosts[0].alias).toBe("real.example.net")
  })

  it("tells null mx, no mx, a missing domain and a failed lookup apart", async () => {
    const state = async (entries: Record<string, Entry>) =>
      (await checkMx("example.com", zone(entries))).state
    expect(await state({ "example.com MX": ["0 ."] })).toBe("null")
    expect(await state({ "example.com A": ["192.0.2.1"] })).toBe("none")
    expect(await state({})).toBe("no-domain")
    expect(await state({ "example.com MX": "FAIL" })).toBe("failed")
  })

  it("falls back to either kind of address, and knows when it could not read one", async () => {
    const fallback = async (entries: Record<string, Entry>) =>
      (await checkMx("example.com", zone({ "example.com TXT": [], ...entries }))).fallback
    expect(await fallback({ "example.com AAAA": ["2001:db8::1"] })).toEqual(["2001:db8::1"])
    expect(await fallback({ "example.com A": "FAIL" })).toBeNull()
    expect(await fallback({})).toEqual([])
  })

  it("names the provider by the longest ending", () => {
    expect(providerOfMx("aspmx.l.google.com")?.name).toBe("Google Workspace")
    expect(providerOfMx("x-com.mail.protection.outlook.com")?.name).toBe("Microsoft 365")
    expect(providerOfMx("outlook-com.olc.protection.outlook.com")?.name).toBe("Outlook.com")
    expect(providerOfMx("notgoogle.com")).toBeNull()
  })

  it("knows google by the parts its include used to be made of", () => {
    expect(serviceOfInclude("_spf.google.com")).toBe("Google Workspace")
    expect(serviceOfInclude("_netblocks.google.com")).toBe("Google Workspace")
    expect(serviceOfInclude("_netblocks3.google.com")).toBe("Google Workspace")
    expect(serviceOfInclude("google.com")).toBeNull()
  })
})

describe("transport and logo records", () => {
  const POLICY =
    "version: STSv1\r\nmode: enforce\r\nmx: smtp.google.com\r\nmx: *.aspmx.l.google.com\r\nmax_age: 86400\r\n"

  it("reads a policy file and matches one label per star", () => {
    const policy = readPolicy(POLICY)
    expect(policy).toEqual({
      mode: "enforce",
      mx: ["smtp.google.com", "*.aspmx.l.google.com"],
      maxAge: 86400,
      problems: [],
    })
    expect(policyAllows(policy.mx, "alt1.aspmx.l.google.com")).toBe(true)
    expect(policyAllows(policy.mx, "a.b.aspmx.l.google.com")).toBe(false)
    expect(policyAllows(policy.mx, "aspmx.l.google.com")).toBe(false)
    expect(readPolicy("<html>").problems.length).toBeGreaterThan(2)
  })

  it("asks for the file only when a valid record exists", async () => {
    const check = (values: string[]) =>
      checkMtaSts("example.com", zone({ "_mta-sts.example.com TXT": values }))
    expect((await check(["v=STSv1; id=2026"])).policy).toEqual({ state: "pending" })
    expect((await check(["v=STSv1; id=not-valid"])).state).toBe("invalid")
    expect((await check([])).state).toBe("none")
  })

  it("trusts tlsa only when the answer is signed", async () => {
    const hash = "AB".repeat(32)
    const hosts = await checkDane(
      ["a.example", "b.example", "c.example", "d.example"],
      zone({
        "_25._tcp.d.example TLSA": { signed: [`1 1 1 ${hash}`] },
        "_25._tcp.a.example TLSA": { signed: [`3 1 1 ( ${hash} )`] },
        "_25._tcp.b.example TLSA": [`3 1 1 ${hash}`],
      })
    )
    expect(hosts.map((host) => host.state)).toEqual(["active", "unsigned", "none", "unusable"])
    expect(hosts[0].records).toEqual([`3 1 1 ${hash.toLowerCase()}`])
  })

  it("calls a record with another start broken, unless a real one stands next to it", async () => {
    const tls = (values: string[]) =>
      checkTlsReporting("example.com", zone({ "_smtp._tls.example.com TXT": values }))
    const real = "v=TLSRPTv1; rua=mailto:t@example.com"
    expect(await tls([`v=TLSRPTv1 ${real.slice(12)}`])).toMatchObject({
      state: "invalid",
      problem: "The record has to start with exactly v=TLSRPTv1 and a semicolon",
    })
    expect(await tls([`"${real}`, real])).toMatchObject({ state: "found", record: real })
    const near = zone({ "_mta-sts.example.com TXT": ["v=STSV1; id=1"] })
    expect(await checkMtaSts("example.com", near)).toMatchObject({ state: "invalid", policy: null })
  })

  it.each([
    [["v=BIMI1; l=https://img.example/abc/public"], []],
    [["v=BIMI1; l=https://img.example/get?from=logo.png"], []],
    [["v=BIMI1; l=https://img.example/logo.png?v=2"], [/has to be an SVG file/]],
    [["v=BIMI1 l=https://img.example/logo.svg"], [/start with exactly v=BIMI1/]],
    [["v=BIMI1; l=https://a.example/a.svg", "v=BIMI1; l="], [/More than one BIMI record/]],
  ])("reads the logo record %j", async (values, problems) => {
    const entries = { "default._bimi.example.com TXT": values }
    const report = await checkBimi(["example.com"], zone(entries))
    expect(report.problems).toEqual(problems.map((text) => expect.stringMatching(text)))
    expect(report.state).toBe(problems.length > 0 ? "invalid" : "found")
  })

  it("falls back to the logo of the organization", async () => {
    const report = await checkBimi(
      ["shop.example.com", "example.com"],
      zone({ "default._bimi.example.com TXT": ["v=BIMI1; l=https://example.com/logo.svg;"] })
    )
    expect(report).toMatchObject({ state: "found", domain: "example.com", certificate: null })
  })
})

describe("the whole report", () => {
  const good: Record<string, Entry> = {
    "example.com MX": ["10 aspmx.l.google.com."],
    "aspmx.l.google.com A": ["142.250.1.26"],
    "example.com TXT": ["v=spf1 include:_spf.google.com ~all"],
    "_spf.google.com TXT": ["v=spf1 ip4:74.125.0.0/16 ~all"],
    "_dmarc.example.com TXT": ["v=DMARC1; p=reject; rua=mailto:d@example.com"],
    "google._domainkey.example.com TXT": [`v=DKIM1; k=ed25519; p=${btoa("k".repeat(32))}`],
  }
  const run = (
    entries: Record<string, Entry>,
    policy: PolicyFetch = { state: "pending" },
    selectors: string[] = []
  ) =>
    diagnoseEmail("example.com", {
      ask: zone(entries),
      readPolicyFile: async () => policy,
      selectors,
    })
  const titles = (report: EmailReport) => findingsOf(report).map((finding) => finding.title)
  const fixes = (findings: EmailFinding[]) => findings.flatMap((finding) => finding.record ?? [])

  it.each([
    ["v=DMARC1; p=reject; rua=mailto:d@example.com", "no"],
    ["v=DMARC1; p=quarantine; rua=mailto:d@example.com", "partly"],
    ["v=DMARC1; p=none; rua=mailto:d@example.com", "yes"],
    ["v=DMARC1; p=reject; t=y; rua=mailto:d@example.com", "partly"],
    ["v=DMARC1; p=reject; pct=10; rua=mailto:d@example.com", "partly"],
    ["v=DMARC1; p=reject; sp=none; rua=mailto:d@example.com", "partly"],
  ])("answers the spoofing question for %s", async (record, answer) => {
    const report = await run({ ...good, "_dmarc.example.com TXT": [record] })
    expect(verdictOf(report).answer).toBe(answer)
  })

  it("answers yes without dmarc, and yes when spf lets everyone in", async () => {
    expect(verdictOf(await run({ ...good, "_dmarc.example.com TXT": [] })).answer).toBe("yes")
    const open = await run({ ...good, "example.com TXT": ["v=spf1 +all"] })
    expect(verdictOf(open).answer).toBe("yes")
    expect(verdictOf(open).reason).toMatch(/every server passes/)
  })

  const KEY = "google._domainkey.example.com TXT"
  const [ED_KEY] = good[KEY] as string[]
  const hops = Array.from({ length: 11 }, (_, at) => `s${at}.example.com`)
  const LONG = `v=spf1 ip4:192.0.2.1 ${hops.map((name) => `include:${name}`).join(" ")} -all`
  const LONG_NAMES = Object.fromEntries(
    hops.map((name, at) => [`${name} TXT`, [`v=spf1 ip4:198.51.100.${at} -all`]])
  )
  it.each<[string, Record<string, Entry>, RegExp]>([
    [
      "both missing",
      { "example.com TXT": [], [KEY]: "NOPE" },
      /likely reason.*no SPF record.*no DKIM/,
    ],
    ["no spf", { "example.com TXT": [] }, /part of it: example.com has no SPF record/],
    ["a broken spf", { "example.com TXT": ["v=spf1 ip4:oops -all"] }, /the SPF record is broken/],
    ["an open spf", { "example.com TXT": ["v=spf1 +all"] }, /lets every server send/],
    ["an spf for nobody", { "example.com TXT": ["v=spf1 -all"] }, /names no server that may send/],
    [
      "a domain that sends nothing",
      { "example.com MX": ["0 ."], "example.com TXT": ["v=spf1 -all"], [KEY]: "NOPE" },
      /say that example.com sends no mail/,
    ],
    ["an unread spf", { "example.com TXT": "FAIL" }, /did not answer/],
    ["no dkim", { [KEY]: "NOPE" }, /part of it: there is no DKIM key/],
    [
      "a broken dkim key",
      { [KEY]: ["v=DKIM1; k=rsa; p=not a key"] },
      /only DKIM key found, under google, is broken\. Your mail may be signed with another/,
    ],
    [
      "an spf with every sender after all",
      { "example.com TXT": ["v=spf1 -all include:_spf.google.com"] },
      /names no server that may send/,
    ],
    [
      "an spf that writes its only sender with an equals sign",
      { "example.com TXT": ["v=spf1 include=_spf.google.com -all"] },
      /names no server that may send/,
    ],
    [
      "an spf that hands over to a record for nobody",
      {
        "example.com TXT": ["v=spf1 redirect=none.example"],
        "none.example TXT": ["v=spf1 -all"],
      },
      /names no server that may send/,
    ],
    [
      "an spf with one of its senders after all",
      { "example.com TXT": ["v=spf1 ip4:192.0.2.1 -all include:_spf.google.com"] },
      /receivers skip include:_spf.google.com.*those servers fail unless DKIM vouches/,
    ],
    [
      "an spf that depends on a name without an answer",
      { "_spf.google.com TXT": "FAIL" },
      /^_spf.google.com, which the SPF record depends on, did not answer/,
    ],
    [
      "an spf over ten lookups",
      { "example.com TXT": [LONG], ...LONG_NAMES },
      /needs 11 DNS lookups.*the servers listed last fail unless DKIM vouches/,
    ],
    [
      "an spf without a verdict",
      { "example.com MX": [], "example.com TXT": ["v=spf1 ?all"], [KEY]: "NOPE" },
      /names no server that may send/,
    ],
    [
      "a hidden dkim key",
      { [KEY]: "NOPE", "x9._domainkey.example.com TXT": [] },
      /headers of a message do/,
    ],
    [
      "a stale key next to a sound one",
      { "s1._domainkey.example.com TXT": ["v=DKIM1; k=rsa; p=AAAA"] },
      /DMARC are in place\. Mail signed with the DKIM selector s1 fails, because/,
    ],
    [
      "a text that is no key next to a sound one",
      { "mail._domainkey.example.com TXT": ["v=DKIM1; k=rsa;"] },
      /DMARC are in place\. Mail signed with the DKIM selector mail fails, because/,
    ],
    [
      "two keys under one selector",
      { [KEY]: [ED_KEY, "v=DKIM1; k=rsa; p=AAAA"] },
      /under google, shares its name with another record, and receivers expect one\./,
    ],
    [
      "an spf over ten lookups that depends on the sender",
      { "example.com TXT": [`${LONG.slice(0, -5)} include:%{i}.x.example -all`], ...LONG_NAMES },
      /needs at least 12 DNS lookups/,
    ],
    [
      "nothing published and no sign of mail",
      { "example.com MX": ["0 ."], "example.com TXT": [], [KEY]: "NOPE" },
      /Nothing in DNS shows that example.com sends mail.*If it does send mail/,
    ],
    ["no dmarc", { "_dmarc.example.com TXT": [] }, /unlikely.*unless example.com sends in bulk/],
    ["everything in place", {}, /probably not the reason.*asks receivers to refuse it\.$/],
  ])("says whether the records send its own mail to spam: %s", async (_, changes, reason) => {
    const entries = Object.fromEntries(
      Object.entries({ ...good, ...changes }).filter(([, entry]) => entry !== "NOPE")
    )
    expect(spamReason(await run(entries))).toMatch(reason)
  })

  it.each([
    ["no key", {}],
    ["a broken key", { "acme2025._domainkey.example.com TXT": ["v=DKIM1; k=rsa; p=AAAA"] }],
  ])(
    "blames the selector a message named when it has %s, whatever else is sound",
    async (_, own) => {
      const report = await run({ ...good, ...own }, undefined, ["acme2025"])
      expect(spamReason(report)).toMatch(/signed with the DKIM selector acme2025 fails/)
    }
  )

  const NAMED = "acme2025._domainkey.example.com TXT"
  const WILD = "no-such-selector-7f3a._domainkey.example.com TXT"

  it("takes a sound wildcard key for the selector a message named", async () => {
    const entries = { ...good, [KEY]: [], [WILD]: good[KEY], [NAMED]: good[KEY] }
    const report = await run(entries, undefined, ["acme2025"])
    expect(spamReason(report)).toMatch(/probably not the reason/)
    expect(findingsOf(report).filter((finding) => finding.id.startsWith("dkim:"))).toEqual([])
  })

  it("calls nothing fine when the selector a message named did not answer", async () => {
    const report = await run({ ...good, [NAMED]: "FAIL" }, undefined, ["acme2025"])
    expect(spamReason(report)).toMatch(/^The lookup of the DKIM selector acme2025 did not answer/)
  })

  it.each<[string, Record<string, Entry>, RegExp, string, string]>([
    ["a named key that is revoked", { [NAMED]: ["v=DKIM1; p="] }, /acme2025/, "dkim", "revoked"],
    [
      "a broken wildcard key",
      { [KEY]: [], [WILD]: ["v=DKIM1; k=rsa; p=AAAA"], [NAMED]: ["v=DKIM1; k=rsa; p=AAAA"] },
      /acme2025/,
      "dkim",
      "problem",
    ],
    [
      "mail servers next to an spf for nobody",
      { "example.com TXT": ["v=spf1 -all"], [NAMED]: good[KEY] },
      /names no server/,
      "spf",
      "nobody",
    ],
    [
      "a sender that receivers skip",
      { "example.com TXT": ["v=spf1 mx include=_spf.google.com -all"], [NAMED]: good[KEY] },
      /receivers skip/,
      "spf",
      "warning",
    ],
  ])("lists what the spam answer blames, and marks it: %s", async (_, changes, blame, row, id) => {
    const report = await run({ ...good, ...changes }, undefined, ["acme2025"])
    expect(spamReason(report)).toMatch(blame)
    const findings = findingsOf(report)
    expect(findings.map((finding) => finding.id).join()).toMatch(new RegExp(`${row}:[^,]*${id}`))
    const check = checksOf(report, findings).find((entry) => entry.id === row)
    expect(["broken", "risk"]).toContain(check?.severity)
  })

  it("says in the summary that past ten lookups only the last servers fail", async () => {
    const report = await run({ ...good, "example.com TXT": [LONG], ...LONG_NAMES })
    const spf = checksOf(report, findingsOf(report)).find((entry) => entry.id === "spf")
    expect(spf).toMatchObject({
      severity: "broken",
      text: "11 of 10 lookups, the last servers fail",
    })
  })

  it("counts a term that lets everyone in when receivers reach it before the tenth lookup", async () => {
    const answer = async (record: string) =>
      verdictOf(await run({ ...good, "example.com TXT": [record], ...LONG_NAMES })).answer
    expect(await answer(LONG.replace("ip4:192.0.2.1", "ip4:0.0.0.0/0"))).toBe("yes")
    expect(await answer(LONG.replace("-all", "+all"))).toBe("no")
  })

  const spfPage = async (changes: Record<string, Entry>) => {
    const report = await run({ ...good, ...LONG_NAMES, ...changes })
    const findings = findingsOf(report)
    const find = (id: string) => findings.find((finding) => finding.id === `spf:${id}`)
    const row = checksOf(report, findings).find((entry) => entry.id === "spf")
    const fix = fixes(findings).find((entry) => entry.kind === "spf")
    return { report, find, row, fix, skip: find("warning-0") }
  }
  const spfOf = (record: string, more: Record<string, Entry> = {}) =>
    spfPage({ "example.com TXT": [record], ...more })

  it("does not call a domain safe when everyone passes before the record breaks", async () => {
    const { report, find, row } = await spfOf("v=spf1 ip4:0.0.0.0/0 include:gone.example -all")
    expect(verdictOf(report).answer).toBe("yes")
    expect(row?.text).toBe("Lets every server send over IPv4")
    expect(find("open")).toMatchObject({
      severity: "broken",
      title: "SPF lets everyone send as example.com over IPv4",
    })
    expect(find("open")?.why).toMatch(/remove ip4:0\.0\.0\.0\/0\.$/)
    expect(find("error-0")?.why).toMatch(/do not get that far/)
  })

  it.each([
    ["exists:host.example -all", "yes", /so every server passes/],
    ["ip4:0.0.0.0/1 ip4:128.0.0.0/1 -all", "yes", /every server that sends over IPv4 passes/],
    ["ip6:::/0 -all", "yes", /every server that sends over IPv6 passes/],
    ["ip4:0.0.0.0/1 -all", "partly", /except from the 2,147,483,649 IPv4 addresses/],
  ])("names who can fake the domain when spf holds %s", async (terms, answer, reason) => {
    const more = { "host.example A": ["192.0.2.7"] }
    const { report } = await spfOf(`v=spf1 ip4:192.0.2.1 ${terms}`, more)
    expect(verdictOf(report)).toMatchObject({ answer, reason: expect.stringMatching(reason) })
  })

  it("says that the last servers fail, not the whole record, near and past ten lookups", async () => {
    const near = await spfOf(`v=spf1 ${TEN} -all`)
    expect(near.find("near-limit")?.why).toMatch(/mail from the servers listed last can fail/)
  })

  it("gives only a minimum of lookups when an include depends on the sender", async () => {
    const { row } = await spfOf("v=spf1 include:%{i}.x.example -all")
    expect(row?.text).toBe("At least 1 of 10 lookups, -all")
  })

  it("warns that servers on ipv6 can fail behind names that only have ipv4", async () => {
    const more = { "example.com A": ["192.0.2.1"], "mail.example.com A": ["192.0.2.3"] }
    const terms = "a mx a:mail.example.com ip6:2001:db8::1 ~all"
    const { report, find, row, fix } = await spfOf(`v=spf1 ${terms}`, more)
    expect(row?.severity).toBe("risk")
    expect(find("starved")).toMatchObject({ evidence: "a, mx, a:mail.example.com" })
    expect(spamReason(report)).toMatch(/3 lookups come back empty for servers that send over IPv6/)
    expect(fix?.value).toBe("v=spf1 ip6:2001:db8::1 a mx a:mail.example.com ~all")
    expect(fix?.note).toMatch(/^This puts a, mx and a:mail\.example\.com last/)
    expect((await spfOf(fix!.value, more)).find("starved")).toBeUndefined()
  })

  it("names the mail servers that receivers count one by one", async () => {
    const { find } = await spfOf("v=spf1 a mx ip6:2001:db8::1 ~all", {
      "example.com A": ["192.0.2.1"],
      "example.com MX": ["10 mx1.example.com.", "20 mx2.example.com."],
      "mx1.example.com A": ["192.0.2.2"],
      "mx2.example.com A": ["192.0.2.3"],
    })
    expect(find("starved")).toMatchObject({
      evidence: "a, mx (mx1.example.com, mx2.example.com)",
      why: expect.stringMatching(/some count every mail server on its own/),
    })
  })

  it("says when a corrected record still keeps servers out", async () => {
    // the order decides who passes when a term refuses somebody, so it stays
    const { fix } = await spfOf(
      "v=spf1 -ip4:192.0.2.66 a mx a:mail.example.com ipv6:2001:db8::1 ~all",
      {
        "example.com A": ["192.0.2.1"],
        "mail.example.com A": ["192.0.2.3"],
      }
    )
    expect(fix?.value).toBe("v=spf1 -ip4:192.0.2.66 a mx a:mail.example.com ip6:2001:db8::1 ~all")
    expect(fix?.note).toMatch(/does not fix everything: 3 lookups come back empty.*stop after 2/)
  })

  it.each<[string, string[], string, RegExp]>([
    ["mail", ["v=DKIM1; k=rsa;"], "unreadable", /^It has no p= tag/],
    ["google", [ED_KEY, "v=DKIM1; k=rsa; p=AAAA"], "crowded", /Keep only the record/],
  ])("lists what is wrong under the selector %s", async (selector, texts, id, why) => {
    const report = await run({ ...good, [`${selector}._domainkey.example.com TXT`]: texts })
    const findings = findingsOf(report)
    expect(findings.find((finding) => finding.id === `dkim:${selector}-${id}`)).toMatchObject({
      severity: "risk",
      evidence: texts.join("\n"),
      why: expect.stringMatching(why),
    })
    expect(checksOf(report, findings).find((entry) => entry.id === "dkim")?.severity).toBe("risk")
  })

  it("says that servers listed before a dead include still pass", async () => {
    const { report, find, row } = await spfOf("v=spf1 ip4:192.0.2.1 include:gone.example -all")
    expect(row?.text).toBe("Works only up to include:gone.example")
    expect(find("error-0")?.why).toMatch(/Servers found before that still pass/)
    expect(spamReason(report)).toMatch(/give up on the SPF record at include:gone.example.*unless/)
  })

  const BIG = {
    "big.example TXT": [
      `v=spf1 ${hops
        .slice(8)
        .map((name) => `include:${name}`)
        .join(" ")} -all`,
    ],
  }
  const TWICE = { "twice.example TXT": ["v=spf1 -all", "v=spf1 mx -all"] }
  const HALF = { "half.example TXT": ["v=spf1 ip4:192.0.2.5 include:gone.example -all"] }
  const EIGHT = hops
    .slice(0, 8)
    .map((name) => `include:${name}`)
    .join(" ")
  const TEN = hops
    .slice(0, 10)
    .map((name) => `include:${name}`)
    .join(" ")
  it.each<[string, string, RegExp | undefined, Record<string, Entry>?]>([
    [
      "ip4:192.0.2.1 -all include:gone.example",
      "ip4:192.0.2.1 -all",
      /^include:gone.example is left out, because gone.example has no SPF record\.$/,
    ],
    [
      "ip4:192.0.2.1 redirect=gone.example -all",
      "ip4:192.0.2.1 -all",
      /^redirect=gone.example is left out/,
    ],
    [
      "ip4:192.0.2.1 include=twice.example -all",
      "ip4:192.0.2.1 -all",
      /more than one SPF record/,
      TWICE,
    ],
    [
      "ip4:192.0.2.1 -all include:half.example",
      "ip4:192.0.2.1 -all",
      /its own record is broken/,
      HALF,
    ],
    [
      "ip4:192.0.2.1 includes:gone.example -all",
      "ip4:192.0.2.1 -all",
      /gone.example has no SPF record/,
    ],
    // an address costs no lookup, so it still fits
    [`${TEN} ip4=192.0.2.9 -all`, `${TEN} ip4:192.0.2.9 -all`, /^Leave out ip4:192.0.2.9 if/],
    ["ip4:192.0.2.1 -all ptr", "ip4:192.0.2.1 -all", undefined],
    ["ip4:192.0.2.1 ptr -all", "ip4:192.0.2.1 -all", /^ptr is left out, because some receivers/],
    [
      "ip4:192.0.2.1 include:gone.example -all",
      "ip4:192.0.2.1 -all",
      /^include:gone.example is left out, because gone.example has no SPF record\.$/,
    ],
    ["a:198.51.100.7 mx -all", "ip4:198.51.100.7 mx -all", undefined],
    ["mx include: _spf.google.com ~all", "mx include:_spf.google.com ~all", undefined],
    ["mx _spf.google.com ~all", "mx include:_spf.google.com ~all", undefined],
    [
      "mx include:https://_spf.google.com ip4:192.0.2.0/25,192.0.2.128/25 -all",
      "mx include:_spf.google.com ip4:192.0.2.0/25 ip4:192.0.2.128/25 -all",
      undefined,
    ],
    // nobody can tell what these mean, so the page has to name them
    [
      "ip4:192.0.2.1 a:mail ip4:192.0.2 -all",
      "ip4:192.0.2.1 -all",
      /^a:mail and ip4:192\.0\.2 are left out, because receivers cannot read them/,
    ],
    [
      "ip4:0.0.0.0/0 include=_spf.google.com -all",
      "include:_spf.google.com -all",
      /^ip4:0.0.0.0\/0 is left out, because it lets everyone send/,
    ],
    ["ip4:0.0.0.0/0 ptr +all", "include:_spf.google.com ~all", /^First add every other service/],
    [
      "include:open.example +include:open.example mx -all",
      "mx -all",
      /^include:open\.example is left out, because it lets everyone send/,
      { "open.example TXT": ["v=spf1 +all"] },
    ],
  ])("offers a corrected record that works for %s", async (from, to, note, more) => {
    const { fix } = await spfOf(`v=spf1 ${from}`, more)
    expect(fix?.value).toBe(`v=spf1 ${to}`)
    if (note) expect(fix?.note).toMatch(note)
    else expect(fix?.note).toBeUndefined()
    const { report } = await spfOf(fix!.value, more)
    expect(report.spf).toMatchObject({ state: "valid", open: null, passes: true })
  })

  it("says so when merging two records leaves a sender out", async () => {
    const { fix } = await spfPage({ "example.com TXT": ["v=spf1 ptr mx -all", "v=spf1 a -all"] })
    expect(fix?.value).toBe("v=spf1 mx a -all")
    expect(fix?.note).toMatch(/ptr is left out/)
  })

  it("offers no corrected record that receivers would give up on, and says why", async () => {
    const long = await spfOf(`v=spf1 ${EIGHT} -all include:big.example`, BIG)
    expect(long.fix).toBeUndefined()
    expect(long.skip?.why).toMatch(/would not work yet: SPF needs 12 DNS lookups/)
    const slow = { "slow.example TXT": "FAIL" as const }
    const unread = await spfOf("v=spf1 ip4:192.0.2.1 -all include:slow.example", slow)
    expect(unread.fix).toBeUndefined()
    expect(unread.skip?.why).toMatch(/slow.example did not answer/)
  })

  it("offers no corrected record that keeps out servers that pass today", async () => {
    const { fix, skip } = await spfOf("v=spf1 a mx redirect=v6.example a=old.example.com", {
      "example.com A": ["192.0.2.1"],
      "old.example.com A": ["192.0.2.3"],
      "v6.example TXT": ["v=spf1 ip6:2001:db8::1 -all"],
    })
    expect(fix).toBeUndefined()
    expect(skip?.why).toMatch(/would keep out servers that pass today.*over IPv6/)
  })

  it("calls a skipped sender a risk only when its mail fails because of that", async () => {
    const severity = async (record: string, at = 0, more: Record<string, Entry> = {}) =>
      (await spfOf(`v=spf1 ${record}`, more)).find(`warning-${at}`)?.severity
    expect(await severity("mx -all include:_spf.google.com")).toBe("risk")
    expect(await severity("mx -all include:half.example", 0, HALF)).toBe("risk")
    expect(await severity("mx -all include:gone.example")).toBe("improve")
    expect(await severity("mx all include:_spf.google.com")).toBe("improve")
    expect(await severity("ptr mx -all a", 0, { "example.com A": ["192.0.2.1"] })).toBe("risk")
    const pair = { "a.example A": ["192.0.2.1"], "b.example A": ["192.0.2.2"] }
    expect(await severity("mx a:a.example,b.example -all", 0, pair)).toBe("risk")
    expect(await severity("ptr mx -all a", 1, { "example.com A": ["192.0.2.1"] })).toBe("improve")
  })

  it("tells a silent domain to keep only a record that says so", async () => {
    const why = async (record: string) => (await spfOf(record)).find("nobody")?.why
    expect(await why("v=spf1 -all")).toMatch(/leave it as it is/)
    for (const record of ["v=spf1 ?all", "v=spf1"]) {
      expect(await why(record)).toMatch(/does not pass SPF.*publish v=spf1 -all/)
    }
  })

  it("does not take a selector left behind for a sign of mail when mx and spf both say no", async () => {
    const closed = { "example.com MX": ["0 ."], "example.com TXT": ["v=spf1 -all"] }
    const left = { "s1._domainkey.example.com TXT": { alias: "s1.gone.example" } }
    const report = await run({ ...closed, ...left })
    expect(sendsMail(report)).toBe(false)
    expect(fixes(findingsOf(report))[0].value).toBe("v=DMARC1; p=reject")
    expect(sendsMail(await run({ ...closed, "odd42._domainkey.example.com TXT": [] }))).toBe(false)
    // a key in use, or a selector that did not answer, may still sign mail
    expect(sendsMail(await run({ ...closed, [KEY]: good[KEY] }))).toBe(true)
    expect(sendsMail(await run({ ...closed, ...left, [KEY]: "FAIL" }))).toBe(true)
  })

  it("takes senders after all for a sign of mail, and does not lock the domain up", async () => {
    const report = await run({ "example.com TXT": ["v=spf1 -all include:_spf.google.com"] })
    expect(sendsMail(report)).toBe(true)
  })

  it("names spam in the finding when a missing record is what sends mail there", async () => {
    const report = await run({ "example.com MX": ["10 aspmx.l.google.com."] })
    const why = (id: string) => findingsOf(report).find((finding) => finding.id === id)?.why
    for (const id of ["spf:none", "dkim:none", "dmarc:none"]) expect(why(id), id).toMatch(/spam/)
  })

  it("calls a name under _domainkey a name, not a key", async () => {
    const policy = { "_adsp._domainkey.example.com TXT": ["dkim=all"] }
    const hidden = async (changes: Record<string, Entry>) => {
      const { [KEY]: _, ...rest } = good
      const findings = findingsOf(await run({ ...rest, ...policy, ...changes }))
      return findings.find((finding) => finding.id === "dkim:hidden")?.title
    }
    expect(await hidden({})).toMatch(/^There are names under _domainkey\.example\.com, but none/)
    expect(await hidden({ [KEY]: "FAIL" })).toBe("No DKIM key was found under the usual selectors")
  })

  it("does not say that a domain takes no mail when its address could not be read", async () => {
    const mx = async (changes: Record<string, Entry>) => {
      const findings = findingsOf(await run({ ...good, "example.com MX": [], ...changes }))
      return findings.find((finding) => finding.id === "mx:none")
    }
    expect(await mx({})).toMatchObject({ severity: "info", title: "The domain takes no mail" })
    expect(await mx({ "example.com A": "FAIL" })).toMatchObject({ severity: "unknown" })
    expect((await mx({ "example.com AAAA": ["2001:db8::1"] }))?.title).toMatch(/goes to the web/)
  })

  it("never calls a record missing when its lookup failed", async () => {
    const report = await run({
      ...good,
      "_dmarc.example.com TXT": "FAIL",
      "example.com TXT": "FAIL",
    })
    expect(verdictOf(report).answer).toBe("unknown")
    expect(titles(report).join("\n")).not.toMatch(/has no (?:SPF|DMARC)/)
    expect(findingsOf(report).filter((finding) => finding.severity === "broken")).toEqual([])
  })

  it("fails as a whole when nothing answered", async () => {
    const dead: Ask = async () => ({ ok: false, reason: "offline", error: new Error("offline") })
    await expect(diagnoseEmail("example.com", { ask: dead })).rejects.toThrow("offline")
  })

  it("offers one corrected record per name, with every correction in it", async () => {
    const report = await run({
      ...good,
      "_dmarc.example.com TXT": ["v=DMARC1; p=reject; sp=none; pct=50; ri=60"],
    })
    const records = fixes(findingsOf(report)).filter((fix) => fix.kind === "dmarc")
    expect(records).toEqual([
      {
        kind: "dmarc",
        name: "_dmarc.example.com",
        type: "TXT",
        value: "v=DMARC1; p=reject; sp=none; rua=mailto:dmarc@example.com",
        note: "Create dmarc@example.com first, or put in an address you already read.",
        domain: "example.com",
      },
    ])
  })

  it.each([
    // one step at a time, and made-up names go straight to reject
    [
      "p=quarantine; sp=none; np=none; rua=mailto:d@example.com",
      "p=reject; sp=quarantine; np=reject; rua=mailto:d@example.com",
    ],
    [
      "p=quarantine; sp=reject; rua=mailto:d@example.com",
      "p=reject; sp=reject; rua=mailto:d@example.com",
    ],
    ["p=reject; sp=quarantine; rua=mailto:d@example.com", "p=reject; rua=mailto:d@example.com"],
    // failure copies are not the daily reports
    [
      "p=none; ruf=mailto:f@example.com",
      "p=none; ruf=mailto:f@example.com; rua=mailto:dmarc@example.com",
    ],
    ["rua=mailto:d@example.com; sp=reject", "p=quarantine; rua=mailto:d@example.com; sp=reject"],
    // each separator goes where it was meant
    [
      "p=reject; rua=mailto:a@example.com ruf=mailto:b@example.com; pct=100",
      "p=reject; rua=mailto:a@example.com; ruf=mailto:b@example.com",
    ],
    [
      "p=reject; rua=mailto: a@example.com;mailto:b@example.com",
      "p=reject; rua=mailto:a@example.com,mailto:b@example.com",
    ],
    ["p=reject;\u00a0rua=mailto:d@example.com", "p=reject; rua=mailto:d@example.com"],
    // half an address must not turn into the mailbox of somebody else
    ["p=reject; rua=mailto:my reports@example.com", "p=reject; rua=mailto:dmarc@example.com"],
  ])("moves %s one safe step", async (from, to) => {
    const report = await run({ ...good, "_dmarc.example.com TXT": [`v=DMARC1; ${from}`] })
    expect(fixes(findingsOf(report))[0].value).toBe(`v=DMARC1; ${to}`)
  })

  it.each([
    ["v=DMARC1 p=none rua=mailto:d@example.com", /does not start with v=DMARC1 and a semicolon$/],
    ["v=DMARC1\u00a0; p=none; rua=mailto:d@example.com", /special space next to v=DMARC1$/],
  ])("says why %j does not count, and keeps its address", async (record, title) => {
    const findings = findingsOf(await run({ ...good, "_dmarc.example.com TXT": [record] }))
    const none = findings.find((finding) => finding.id === "dmarc:none")
    expect(none?.title).toMatch(title)
    expect(none?.record?.value).toBe("v=DMARC1; p=none; rua=mailto:d@example.com")
  })

  it("points out unprotected subdomains under a quarantine policy too", async () => {
    const record = "v=DMARC1; p=quarantine; sp=none; rua=mailto:d@example.com"
    const report = await run({ ...good, "_dmarc.example.com TXT": [record] })
    expect(titles(report).join()).toMatch(/any name under example.com is delivered as usual/)
  })

  it("does not call a domain safe when spf covers strangers", async () => {
    const report = await run({ ...good, "example.com TXT": ["v=spf1 ip4:64.0.0.0/2 -all"] })
    expect(verdictOf(report)).toMatchObject({ answer: "partly" })
    expect(verdictOf(report).reason).toMatch(/1,073,741,824 IPv4 addresses/)
  })

  it("never tells a domain to lock up while anything hints at mail", async () => {
    const locks = async (entries: Record<string, Entry>) =>
      fixes(findingsOf(await run(entries))).some((fix) => /p=reject|spf1 -all/.test(fix.value))
    expect(await locks({ "example.com TXT": "FAIL", "example.com A": ["192.0.2.1"] })).toBe(false)
    expect(await locks({ "example.com TXT": ["v=spf1 mx -all", "v=spf1 a -all"] })).toBe(false)
    const key = good["google._domainkey.example.com TXT"]
    expect(await locks({ "s1._domainkey.example.com TXT": key })).toBe(false)
    expect(await locks({ "odd42._domainkey.example.com TXT": key })).toBe(false)
    expect(await locks({ [WILD]: key })).toBe(false)
    const dangling = { alias: "s1.gone.example" }
    expect(await locks({ "s1._domainkey.example.com TXT": dangling })).toBe(false)
    expect(await locks({ "example.com TXT": ["spf1 include:a.example -all"] })).toBe(false)
    expect(await locks({ "example.com TXT": ["v=spf1 include:gone.example -all"] })).toBe(false)
  })

  it("does not offer a corrected record that leaves out everyone who sends", async () => {
    const spf = async (entries: Record<string, Entry>) =>
      fixes(findingsOf(await run(entries))).find((fix) => fix.kind === "spf")?.value
    const open = { ...good, "example.com TXT": ["v=spf1 +all"] }
    expect(await spf(open)).toBe("v=spf1 include:_spf.google.com ~all")
    expect(await spf({ ...open, "example.com MX": [] })).toBeUndefined()
  })

  it("blames the domain, not the visitor, when its own dns is broken", async () => {
    const broken: Ask = async () => ({
      ok: false,
      reason: "the name servers answered SERVFAIL",
      status: "SERVFAIL",
      detail: "DNSKEY Missing",
    })
    const report = await diagnoseEmail("example.com", { ask: broken })
    expect(verdictOf(report)).toMatchObject({ answer: "unknown" })
    expect(findingsOf(report)).toHaveLength(1)
    expect(findingsOf(report)[0]).toMatchObject({ severity: "broken", evidence: "DNSKEY Missing" })
  })

  it("keeps a working check green next to a side note", async () => {
    const record = "v=DMARC1; p=reject; pct=100; rua=mailto:d@example.com"
    const report = await run({ ...good, "_dmarc.example.com TXT": [record] })
    const findings = findingsOf(report)
    expect(findings.some((finding) => finding.id === "dmarc:legacy")).toBe(true)
    expect(checksOf(report, findings)[0]).toMatchObject({ id: "dmarc", severity: "ok" })
  })

  it("reports a web page served as the policy file once, as a file senders ignore", async () => {
    const text = "<!doctype html>\n<title>Not found</title>"
    const report = await run(
      { ...good, "_mta-sts.example.com TXT": ["v=STSv1; id=1"] },
      { state: "found", text, policy: readPolicy(text), measurementId: "x" }
    )
    const about = findingsOf(report).filter((finding) => finding.id.startsWith("mta-sts:"))
    expect(about).toHaveLength(1)
    expect(about[0].title).toMatch(/senders ignore it/)
  })

  it("does not suggest a stricter policy before anyone gets reports", async () => {
    const report = await run({ ...good, "_dmarc.example.com TXT": ["v=DMARC1; p=none"] })
    expect(fixes(findingsOf(report))[0].value).toBe(
      "v=DMARC1; p=none; rua=mailto:dmarc@example.com"
    )
  })

  it("starts a missing spf record from the mail provider it saw", async () => {
    const report = await run({ ...good, "example.com TXT": [] })
    expect(fixes(findingsOf(report)).find((fix) => fix.kind === "spf")?.value).toBe(
      "v=spf1 include:_spf.google.com ~all"
    )
  })

  it("locks a domain that handles no mail", async () => {
    const report = await run({ "example.com A": ["192.0.2.1"] })
    expect(fixes(findingsOf(report)).map((fix) => fix.value)).toEqual([
      "v=DMARC1; p=reject",
      "v=spf1 -all",
    ])
    const watching = { "example.com A": ["192.0.2.1"], "example.com TXT": ["v=spf1 -all"] }
    const next = await run({ ...watching, "_dmarc.example.com TXT": ["v=DMARC1; p=none"] })
    expect(fixes(findingsOf(next)).map((fix) => fix.value)).toEqual(["v=DMARC1; p=reject"])
  })

  it("moves an inherited policy one step, however quiet the name below it is", async () => {
    const report = await diagnoseEmail("shop.example.com", {
      ask: zone({
        "shop.example.com A": ["192.0.2.1"],
        "_dmarc.example.com TXT": ["v=DMARC1; p=none; rua=mailto:d@example.com"],
      }),
      readPolicyFile: async () => ({ state: "failed", error: new Error("unused") }),
    })
    expect(fixes(findingsOf(report))[0]).toMatchObject({
      name: "_dmarc.example.com",
      value: "v=DMARC1; p=quarantine; rua=mailto:d@example.com",
    })
  })

  it("says that a suggested mailbox has to exist", async () => {
    const [fix] = fixes(findingsOf(await run({ ...good, "_dmarc.example.com TXT": [] })))
    expect(fix.note).toMatch(/^Create dmarc@example.com first/)
    const deaf = { ...good, "example.com MX": ["0 ."], "_dmarc.example.com TXT": [] }
    expect(fixes(findingsOf(await run(deaf)))[0].note).toMatch(/takes no mail/)
  })

  it("asks the other domain whether it wants the reports", async () => {
    const outside = {
      ...good,
      "_dmarc.example.com TXT": ["v=DMARC1; p=reject; rua=mailto:d@reports.example"],
    }
    expect(titles(await run(outside)).join()).toMatch(/reports.example has not agreed/)
    const agreed = await run({
      ...outside,
      "example.com._report._dmarc.reports.example TXT": ["v=DMARC1;"],
    })
    expect(titles(agreed).join()).not.toMatch(/has not agreed/)
  })

  it("compares the mta-sts policy with the mail servers", async () => {
    const entries = { ...good, "_mta-sts.example.com TXT": ["v=STSv1; id=1"] }
    const policy = (text: string): PolicyFetch => ({
      state: "found",
      text,
      policy: readPolicy(text),
      measurementId: "x",
    })
    const updates = vi.fn()
    const report = await diagnoseEmail("example.com", {
      ask: zone(entries),
      readPolicyFile: async () =>
        policy("version: STSv1\nmode: enforce\nmx: mx.other.example\nmax_age: 604800\n"),
      onUpdate: updates,
    })
    expect(updates).toHaveBeenCalledTimes(1)
    expect(titles(report).join()).toMatch(/leaves out aspmx.l.google.com/)
    const summary = (from: EmailReport) =>
      checksOf(from, findingsOf(from)).find((entry) => entry.id === "mta-sts")?.text
    expect(summary(report)).toBe("enforce, but not for 1 server")

    // senders ignore an invalid file, so it refuses nobody
    const invalid = await run(entries, policy("version: STSv1\nmode: enforce\nmx: other.example\n"))
    expect(titles(invalid).join()).not.toMatch(/leaves out/)
    expect(summary(invalid)).toBe("Broken")

    const unread = await run(entries, { state: "failed", error: new Error("limit") })
    const check = checksOf(unread, findingsOf(unread)).find((entry) => entry.id === "mta-sts")
    expect(check).toMatchObject({ severity: "unknown", text: "Policy could not be read" })
  })

  it("says a domain that does not exist does not exist, and nothing else", async () => {
    expect(titles(await run({}))).toEqual(["example.com does not exist in DNS"])
  })
})
