import { describe, expect, it, vi } from "vitest"
import { isDkim, probeDkim, readDkim, rsaKeyBits } from "@/lib/email/dkim"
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
import { countAddresses, evaluateSpf, lintSpf, parseSpfTerm, repairSpf } from "@/lib/email/spf"
import { readReportAddresses, readTags, tagValue } from "@/lib/email/tags"
import { readEmailTarget, readSelectors } from "@/lib/email/target"
import {
  checkBimi,
  checkDane,
  checkMtaSts,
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
    ["192.0.2.1", /needs ip4:/],
    ["includes:example.com", /write include:/],
    ["include:", /needs a domain/],
    ["a/33", /prefix length/],
    ["all:x", /takes no value/],
  ])("calls %s an error", (term, reason) => {
    expect(lintSpf(`v=spf1 ${term} -all`).errors.join()).toMatch(reason)
  })

  it("reads a bare all as +all", () => {
    expect(lintSpf("v=spf1 all").all).toBe("+")
  })

  it("points out terms after all, an overridden redirect and include=", () => {
    const { warnings, redirect } = lintSpf("v=spf1 include=a.example -all mx redirect=b.example")
    expect(warnings.join("\n")).toMatch(/mx comes after all/)
    expect(warnings.join("\n")).toMatch(/redirect= is ignored/)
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
    expect(report.errors.join()).toMatch(/12 DNS lookups/)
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
      )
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
    const commas = "v=spf1 include:a.example, include:b.example; ~all"
    expect(lintSpf(commas).errors).toHaveLength(2)
    expect(lintSpf(commas).errors[0]).toMatch(/terms with spaces/)
    expect(await repair(commas)).toBe("v=spf1 include:a.example include:b.example ~all")
    expect(lintSpf("v=spf1 exists:%{i,}.x.example -all").errors).toEqual([])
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
    expect(report.broken).toEqual([{ selector: "s1", alias: "s1.gone.example" }])
    expect(report.unanswered).toEqual(["k1"])
    expect(report.absent).toEqual(["mine"])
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
  const run = (entries: Record<string, Entry>, policy: PolicyFetch = { state: "pending" }) =>
    diagnoseEmail("example.com", { ask: zone(entries), readPolicyFile: async () => policy })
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
      const report = await diagnoseEmail("example.com", {
        ask: zone({ ...good, ...own }),
        readPolicyFile: async () => ({ state: "pending" }),
        selectors: ["acme2025"],
      })
      expect(spamReason(report)).toMatch(/signed with the DKIM selector acme2025 fails/)
    }
  )

  it("takes a sound wildcard key for the selector a message named", async () => {
    const wild = "no-such-selector-7f3a._domainkey.example.com TXT"
    const report = await diagnoseEmail("example.com", {
      ask: zone({ ...good, [KEY]: [], [wild]: good[KEY] }),
      readPolicyFile: async () => ({ state: "pending" }),
      selectors: ["acme2025"],
    })
    expect(spamReason(report)).toMatch(/probably not the reason/)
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
  ])("moves %s one safe step", async (from, to) => {
    const report = await run({ ...good, "_dmarc.example.com TXT": [`v=DMARC1; ${from}`] })
    expect(fixes(findingsOf(report))[0].value).toBe(`v=DMARC1; ${to}`)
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
