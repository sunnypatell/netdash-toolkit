import { describe, expect, it } from "vitest"
import { reviewSecurity } from "@/components/tools/security-headers/review"
import { sortFindings } from "@/lib/findings"
import { parseResponseBlocks } from "@/lib/http-header-parse"
import { parseCookie } from "@/lib/http-response"
import { traceFromPaste } from "@/lib/redirect-chain"
import {
  assessBlock,
  effectiveReferrerPolicy,
  gradeBlock,
  gradeFindings,
  gradeFor,
  hstsReach,
  preloadChecks,
  type GradeContext,
} from "@/lib/security-header-grade"

const blockOf = (lines: string[]) => parseResponseBlocks(["HTTP/2 200", ...lines].join("\n"))[0]

function assess(lines: string[], context?: GradeContext) {
  const assessments = assessBlock(blockOf(lines), context)
  return (key: string) => {
    const found = assessments.find((a) => a.key === key)
    if (!found) throw new Error(`no assessment for ${key}`)
    return found
  }
}

// expected points are the modifiers in mdn http observatory's own scoring table, algorithm 6
const points = (key: string, value: string, context?: GradeContext) =>
  assess([`${key}: ${value}`], context)(key).points

describe("strict-transport-security (rfc 6797)", () => {
  const HSTS = "strict-transport-security"

  it("is ineffective without max-age, which 6.1.1 makes required", () => {
    const hsts = assess([`${HSTS}: includeSubDomains`])(HSTS)
    expect(hsts.verdict).toBe("ineffective")
    expect(hsts.detail).toMatch(/max-age/i)
  })

  it("treats max-age=0 as switching hsts off, not as protection", () => {
    const hsts = assess([`${HSTS}: max-age=0`])(HSTS)
    expect(hsts.verdict).toBe("ineffective")
    expect(hsts.points).toBe(-20)
  })

  it("grades a real policy effective and notes a missing includeSubDomains", () => {
    const hsts = assess([`${HSTS}: max-age=31536000`])(HSTS)
    expect(hsts).toMatchObject({ verdict: "effective", points: 0 })
    expect(hsts.notes.join(" ")).toMatch(/includeSubDomains is absent/)
  })

  it("grades only the first field line and says so (8.1)", () => {
    const hsts = assess([`${HSTS}: max-age=0`, `${HSTS}: max-age=31536000; includeSubDomains`])(
      HSTS
    )
    expect(hsts.verdict).toBe("ineffective")
    expect(hsts.notes.join(" ")).toMatch(/only the first/)
  })

  it("rejects a repeated directive as an invalid field", () => {
    expect(assess([`${HSTS}: max-age=100; max-age=200`])(HSTS).verdict).toBe("ineffective")
  })

  // chromium with a trusted certificate kept a rule for the first list and for none of the second
  it("ignores the whole header for one bad directive, and forgives what browsers forgive", () => {
    for (const rest of [
      "",
      ";",
      "; preload; preload",
      '; foo="a, b"; foo="c;d"',
      " ; includeSubDomains",
    ]) {
      expect(points(HSTS, `max-age=31536000${rest}`), rest).toBe(0)
    }
    for (const rest of [
      " includeSubDomains",
      ", includeSubDomains",
      "; includeSubDomains, preload",
      "; includeSubDomains preload",
      "; includeSubDomains, max-age=31536000; includeSubDomains",
      "; includeSubDomains=1",
      "; preload=a b",
      "; foo=",
      '; "preload"',
    ]) {
      expect(points(HSTS, `max-age=31536000${rest}`), rest).toBe(-20)
    }
  })

  it("names a repair only when it is the right one", () => {
    const hint = (value: string) =>
      /whole header\.(.*)$/.exec(assess([`${HSTS}: ${value}`])(HSTS).detail)?.[1].trim()
    expect(hint('"max-age=31536000; includeSubDomains"')).toBe("Remove the quotes.")
    expect(hint('max-age=31536000; preload"')).toBe("Remove the quotes.")
    expect(hint("max-age=31536000 includeSubDomains")).toBe("Put a semicolon between its parts.")
    expect(hint("includeSubDomains, max-age=31536000")).toBe("Put a semicolon between its parts.")
    expect(hint("max-age=600; preload, max-age=600")).toMatch(/^It looks like two copies/)
    for (const value of ["max-age 31536000", "max-age=31,536,000", "max-age=1 year"]) {
      expect(hint(value), value).toBe("")
    }
  })

  // net-internals and the profile on disk show 365 days in chromium, whatever is sent
  it("says when chrome forgets a long rule earlier", () => {
    const detail = (seconds: number) => assess([`${HSTS}: max-age=${seconds}`])(HSTS).detail
    expect(detail(63072000)).toBe(
      "Browsers use https for 2 years after a visit. Chrome stops at 1 year."
    )
    expect(detail(31536000)).toBe("Browsers use https for 1 year after a visit.")
  })

  it("accepts a quoted max-age and takes points off a short one", () => {
    expect(assess([`${HSTS}: max-age="600"`])(HSTS)).toMatchObject({
      verdict: "effective",
      points: -10,
    })
    expect(points(HSTS, "max-age=15552000")).toBe(0)
    expect(points(HSTS, "max-age=15551999")).toBe(-10)
  })

  it("counts for nothing over plain http or with a bad certificate (8.1)", () => {
    const value = "max-age=31536000"
    expect(points(HSTS, value, { https: false })).toBe(-20)
    expect(points(HSTS, value, { certificateOk: false })).toBe(-20)
  })

  it("does not ask an address for a rule that only names can have (8.1.1)", () => {
    for (const host of ["203.0.113.9", "[2001:db8::1]"]) {
      expect(assess([], { host })(HSTS)).toMatchObject({ verdict: "not-scored", points: 0 })
      const sent = assess([`${HSTS}: max-age=31536000`], { host })(HSTS)
      expect(sent).toMatchObject({ verdict: "ineffective", points: 0 })
      expect(sent.fix).toBeUndefined()
    }
    expect(assess([], { host: "example.com" })(HSTS).points).toBe(-20)
  })
})

describe("content-security-policy (csp level 3)", () => {
  const CSP = "content-security-policy"

  it("is ineffective when it only reports", () => {
    const csp = assess([`${CSP}: report-uri /csp`])(CSP)
    expect(csp.verdict).toBe("ineffective")
    expect(csp.detail).toMatch(/only reporting directives/)
  })

  it("gives a report-only policy no credit and does not suggest a second one", () => {
    const csp = assess([`${CSP}-report-only: default-src 'self'`])(CSP)
    expect(csp).toMatchObject({ verdict: "missing", points: -25 })
    expect(csp.fix).toBeUndefined()
  })

  it("counts every policy when several field lines are sent", () => {
    const csp = assess([`${CSP}: default-src 'self'`, `${CSP}: frame-ancestors 'none'`])(CSP)
    expect(csp).toMatchObject({ verdict: "effective", points: 5 })
    expect(csp.notes.join(" ")).toMatch(/all of them are enforced/)
  })

  it.each([
    ["default-src 'none'; script-src 'self'", 10],
    ["default-src 'self'; object-src 'none'", 5],
    ["script-src 'nonce-abc' 'unsafe-inline'; object-src 'none'; style-src 'self'", 5],
    ["default-src 'self'; style-src 'self' 'unsafe-inline'", 0],
    ["default-src 'self'; img-src http://img.example", -10],
    ["default-src 'self'; script-src 'self' 'unsafe-eval'", -10],
    ["default-src 'self'; script-src 'self' 'unsafe-inline'", -20],
    ["default-src 'self'; script-src https:", -20],
    ["default-src 'self'; script-src http://js.example", -20],
    ["frame-ancestors 'none'", -20],
    ["default-src 'self'; default-src 'none'", -25],
  ])("scores %s as %i", (policy, expected) => {
    expect(points(CSP, policy)).toBe(expected)
  })

  it("blames several policies only for what every one of them allows", () => {
    const both = (first: string, second: string) =>
      assess([`${CSP}: ${first}`, `${CSP}: ${second}`])(CSP).points
    expect(
      both(
        "script-src 'self' 'unsafe-inline'; object-src 'none'; style-src 'self'",
        "script-src https:"
      )
    ).toBe(5)
    expect(both("script-src 'unsafe-inline'", "script-src 'self' 'unsafe-inline'")).toBe(-20)
  })

  // chromium ran the inline script of a page with these two headers
  it.each([
    ["script-src 'self' 'unsafe-inline'", -20],
    ["script-src http://js.example", -20],
    ["script-src 'self' 'unsafe-eval'", -10],
  ])("is not talked out of %s by a policy that says nothing about scripts", (hole, expected) => {
    for (const other of ["frame-ancestors 'self'", "upgrade-insecure-requests"]) {
      const lines = [`${CSP}: ${other}`, `${CSP}: default-src 'self'; ${hole}`]
      expect(assess(lines)(CSP).points, other).toBe(expected)
      expect(assess(lines.toReversed())(CSP).points, other).toBe(expected)
    }
  })

  // each of these ran, or was stopped, in chromium, firefox and webkit
  it.each([
    ["script-src 'self'; script-src-elem 'self' 'unsafe-inline'", -20],
    ["script-src 'self'; script-src-elem *", -20],
    ["script-src 'self'; script-src-attr 'unsafe-inline'", -20],
    ["script-src-elem 'self'", -20],
    ["script-src-elem 'self'; script-src-attr 'none'", -10],
    ["script-src 'self' 'unsafe-inline'; script-src-elem 'self'; script-src-attr 'none'", 5],
    ["script-src 'strict-dynamic'; script-src-elem 'self'", 5],
    ["script-src-elem 'nonce-a' 'strict-dynamic' http:; script-src 'self'", 5],
    ["script-src http://js.example; script-src-elem 'self'", 5],
    ["script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'", 0],
    ["script-src 'self'; style-src 'self' 'unsafe-inline'; style-src-elem 'self'", 0],
  ])("goes by -elem and -attr where they are set: %s", (policy, expected) => {
    const rest = policy.includes("style-src") ? "" : "; style-src 'self'"
    expect(points(CSP, `${policy}; object-src 'none'${rest}`)).toBe(expected)
  })

  it("scores a sandbox the same in a header of its own", () => {
    const rules = "script-src 'self'; style-src 'self'"
    const sandbox = "sandbox allow-scripts allow-same-origin"
    expect(points(CSP, `${sandbox}; ${rules}`)).toBe(5)
    expect(assess([`${CSP}: ${sandbox}`, `${CSP}: ${rules}`])(CSP).points).toBe(5)
    expect(points(CSP, rules)).toBe(-20)
  })

  it("ignores a policy inside an html comment", () => {
    const html = `<!-- <meta http-equiv="Content-Security-Policy" content="default-src 'self'"> -->`
    expect(assess([], { html })(CSP).verdict).toBe("missing")
  })

  it("reads a policy the page sets on itself, without its frame-ancestors", () => {
    const html = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; frame-ancestors 'none'">`
    const read = assess([], { html })
    expect(read(CSP)).toMatchObject({ verdict: "effective", points: 5 })
    expect(read("x-frame-options").verdict).toBe("missing")
  })
})

describe("x-frame-options (html, the x-frame-options header)", () => {
  const XFO = "x-frame-options"

  it("accepts DENY and SAMEORIGIN case-insensitively", () => {
    expect(points(XFO, "deny")).toBe(5)
    expect(points(XFO, "SAMEORIGIN")).toBe(5)
  })

  it("rejects ALLOW-FROM, which no current browser implements", () => {
    const xfo = assess([`${XFO}: ALLOW-FROM https://example.com`])(XFO)
    expect(xfo.verdict).toBe("ineffective")
    expect(xfo.detail).toMatch(/No current browser supports ALLOW-FROM/)
  })

  // html collects the values into a set and, when they conflict, refuses to frame the page at all
  it("reads repeated field lines the way browsers do", () => {
    expect(assess([`${XFO}: DENY`, `${XFO}: DENY`])(XFO).verdict).toBe("effective")
    const conflict = assess([`${XFO}: DENY`, `${XFO}: SAMEORIGIN`])(XFO)
    expect(conflict.verdict).toBe("effective")
    expect(conflict.detail).toMatch(/refuse every frame/)
    expect(assess([`${XFO}: bogus`, `${XFO}: nonsense`])(XFO).verdict).toBe("ineffective")
  })

  it("lets frame-ancestors decide, unless it allows everyone", () => {
    const with_ = (sources: string) =>
      assess([`content-security-policy: frame-ancestors ${sources}`, `${XFO}: DENY`])(XFO)
    expect(with_("'self'").points).toBe(5)
    expect(with_("*")).toMatchObject({ verdict: "ineffective", points: -20 })
  })
})

describe("x-content-type-options", () => {
  it("only nosniff counts, and only the first value is read", () => {
    const XCTO = "x-content-type-options"
    expect(assess([`${XCTO}: nosniff`])(XCTO).verdict).toBe("effective")
    expect(assess([`${XCTO}: NOSNIFF`])(XCTO).verdict).toBe("effective")
    expect(assess([`${XCTO}: nosniff`, `${XCTO}: other`])(XCTO).verdict).toBe("effective")
    expect(assess([`${XCTO}: sniff`])(XCTO)).toMatchObject({ verdict: "ineffective", points: -5 })
  })
})

describe("referrer-policy", () => {
  it("keeps the last recognised token", () => {
    expect(
      effectiveReferrerPolicy(["no-referrer-when-downgrade, strict-origin-when-cross-origin"])
    ).toBe("strict-origin-when-cross-origin")
    expect(effectiveReferrerPolicy(["strict-origin-when-cross-origin, not-a-policy"])).toBe(
      "strict-origin-when-cross-origin"
    )
    expect(effectiveReferrerPolicy(["nonsense"])).toBeNull()
  })

  it("is ineffective when no token is a policy", () => {
    expect(assess(["referrer-policy: nonsense"])("referrer-policy").verdict).toBe("ineffective")
  })

  it("flags a policy that still leaks the full url cross-origin", () => {
    const policy = assess(["referrer-policy: unsafe-url"])("referrer-policy")
    expect(policy.points).toBe(-5)
    expect(policy.detail).toMatch(/tells other sites more/)
  })

  // referrer policy 4.1 is a 1# list and 8.1 walks the comma-split values, so a space is no separator
  it("does not split on whitespace, so a space-joined pair is one unknown token", () => {
    expect(effectiveReferrerPolicy(["no-referrer origin"])).toBeNull()
    const policy = assess(["referrer-policy: no-referrer origin"])("referrer-policy")
    expect(policy.verdict).toBe("ineffective")
    expect(policy.detail).toMatch(/comma/i)
  })

  it("still trims the optional whitespace around each comma-separated token", () => {
    expect(effectiveReferrerPolicy([" no-referrer ,  origin "])).toBe("origin")
    expect(effectiveReferrerPolicy(["no-referrer", "same-origin"])).toBe("same-origin")
    expect(effectiveReferrerPolicy(["strict-origin, no-referrer origin"])).toBe("strict-origin")
  })

  it("counts tokens by comma when noting that the last one wins", () => {
    const notes = (value: string) =>
      assess([`referrer-policy: ${value}`])("referrer-policy").notes.join(" ")
    expect(notes("no-referrer, strict-origin-when-cross-origin")).toMatch(/^2 values/)
    expect(notes("strict-origin, no-referrer origin")).toMatch(/^2 values/)
  })
})

describe("cross-origin isolation headers", () => {
  // chromium, firefox and webkit acted on the first two and on none of the rest
  it("accepts only the exact spelling browsers accept", () => {
    const COOP = "cross-origin-opener-policy"
    expect(points(COOP, 'same-origin; report-to="x"')).toBe(10)
    expect(points("cross-origin-embedder-policy", 'require-corp;report-to="x"')).toBe(10)
    for (const [key, value] of [
      [COOP, "Same-Origin"],
      [COOP, "same-origin;"],
      [COOP, "same-origin; report-to='x'"],
      ["cross-origin-embedder-policy", "Require-Corp"],
      ["cross-origin-embedder-policy", "require-corp;"],
      ["cross-origin-resource-policy", "Same-Origin"],
      ["cross-origin-resource-policy", "same-origin;"],
      ["cross-origin-resource-policy", 'same-origin; report-to="x"'],
    ]) {
      expect(points(key, value), `${key}: ${value}`).toBe(-5)
    }
  })

  it("gives extra points for real isolation only", () => {
    const COOP = "cross-origin-opener-policy"
    expect(points(COOP, "same-origin")).toBe(10)
    expect(assess([`${COOP}: unsafe-none`])(COOP)).toMatchObject({
      verdict: "ineffective",
      points: 0,
    })
    expect(points(COOP, "bogus")).toBe(-5)
    expect(points("cross-origin-embedder-policy", "credentialless")).toBe(10)
    expect(points("cross-origin-resource-policy", "cross-origin")).toBe(0)
    expect(assess([])(COOP)).toMatchObject({ verdict: "not-scored", points: 0 })
    // html obtains the opener and embedder policies in a secure context only
    expect(points(COOP, "same-origin", { https: false })).toBe(0)
    expect(points(COOP, "same-origin", { https: false, host: "localhost.example.com" })).toBe(0)
    // chromium, firefox and webkit isolate a plain http page on these
    for (const host of ["localhost", "app.localhost", "127.0.0.1", "[::1]"]) {
      expect(points(COOP, "same-origin", { https: false, host }), host).toBe(10)
      expect(points("cross-origin-embedder-policy", "require-corp", { https: false, host })).toBe(
        10
      )
    }
    expect(points("cross-origin-resource-policy", "same-origin", { https: false })).toBe(10)
  })
})

describe("permissions-policy", () => {
  const PP = "permissions-policy"
  const detail = (value: string) => assess([`${PP}: ${value}`])(PP).detail

  it("counts a feature open to every site as no limit", () => {
    const ignored = "Firefox and Safari ignore this header."
    expect(detail("camera=(), usb=(self)")).toBe(`2 browser features are limited. ${ignored}`)
    expect(detail("camera=(), usb=*;report-to=x, midi=(self *)")).toBe(
      `1 browser feature is limited, 2 opened to every site. ${ignored}`
    )
    expect(assess([`${PP}: ch-ua-arch=*, ch-ua-model=*`])(PP)).toMatchObject({
      verdict: "ineffective",
      points: 0,
      detail: "2 browser features are opened to every site, and none is limited.",
    })
  })

  it("is dropped whole for one bad entry, as browsers do", () => {
    for (const value of ["camera=(), usb 'none'", "camera=(),", "Camera=()", "usb=('self')"]) {
      expect(detail(value), value).toMatch(/drop the whole header/)
    }
  })
})

describe("cookies", () => {
  const HSTS = "strict-transport-security: max-age=31536000"
  const cookie = (line: string, hsts = false) =>
    assess([`set-cookie: ${line}`, ...(hsts ? [HSTS] : [])])("set-cookie").points

  it.each([
    ["a=1; Secure; SameSite=Lax", false, 5],
    ["a=1; Secure", false, 0],
    ["a=1", true, -5],
    ["a=1", false, -20],
    ["a=1; Secure; SameSite=Sometimes", false, -20],
    ["csrftoken=1; Secure", false, -20],
    ["sessionid=1; HttpOnly", true, -10],
    ["sessionid=1; Secure", false, -30],
    ["sessionid=1; HttpOnly", false, -40],
    ["sessionid=; Max-Age=0", false, 0],
  ])("scores %s, hsts %s, as %i", (line, hsts, expected) => {
    expect(cookie(line, hsts)).toBe(expected)
  })

  it("does not say a cookie goes over http while a short https rule is in force", () => {
    const lines = [
      "strict-transport-security: max-age=2592000",
      "set-cookie: sessionid=1; HttpOnly",
    ]
    expect(assess(lines)("set-cookie")).toMatchObject({
      points: -40,
      detail:
        "A login cookie has no Secure flag. Only HSTS protects it, and for less than six months.",
    })
  })

  // rfc 6265 5.3; observatory's own cookie jar drops them too
  it("does not grade a cookie browsers throw away", () => {
    const grade = (line: string, host?: string) =>
      assess([`set-cookie: ${line}`], { host })("set-cookie").points
    const other = "session=1; Domain=other.example; Path=/"
    expect(grade(other, "shop.example")).toBe(0)
    // a paste that names no address cannot show it
    expect(grade(other)).toBe(-40)
    expect(grade("session=1; Domain=shop.example", "www.shop.example")).toBe(-40)
    expect(grade("__Host-session=1; Secure; Domain=shop.example", "shop.example")).toBe(0)
  })

  // rfc 6797 14.4
  it("knows which cookies the https rule cannot cover", () => {
    const reach = (hsts: string, line: string, host?: string) =>
      hstsReach(blockOf([`strict-transport-security: ${hsts}`]), { host })(parseCookie(line)!)
    const [short, all] = ["max-age=2592000", "max-age=2592000; includeSubDomains"]
    expect(reach(short, "a=1")).toBe("all")
    expect(reach("max-age=0", "a=1")).toBe("none")
    expect(reach(short, "a=1; Domain=example.com")).toBe("some")
    expect(reach(all, "a=1; Domain=.Example.com", "example.com")).toBe("all")
    expect(reach(all, "a=1; Domain=example.com", "www.example.com")).toBe("some")
  })
})

describe("gradeBlock", () => {
  const BROKEN = [
    "strict-transport-security: max-age=0",
    "content-security-policy: report-uri /r",
    "x-frame-options: ALLOW-FROM https://example.com",
    "x-content-type-options: sniff",
    "referrer-policy: bogus",
    "permissions-policy: ",
    "cross-origin-opener-policy: unsafe-none",
  ]

  it("never scores a header that is present but doing nothing", () => {
    const grade = gradeBlock(blockOf(BROKEN))
    // 100 - 20 - 20 - 20 - 5 - 5
    expect(grade).toMatchObject({ score: 30, grade: "D" })
    expect(grade.assessments.some((a) => a.verdict === "effective")).toBe(false)
    // every one of them was sent, so "missing" would have been the wrong word
    expect(grade.assessments.filter((a) => a.verdict === "missing")).toEqual([])
  })

  it("counts extras on top of a clean response", () => {
    const grade = gradeBlock(
      blockOf([
        "strict-transport-security: max-age=63072000; includeSubDomains; preload",
        "content-security-policy: default-src 'none'; script-src 'self'",
        "x-frame-options: DENY",
        "x-content-type-options: nosniff",
        "referrer-policy: strict-origin-when-cross-origin",
        "cross-origin-opener-policy: same-origin",
      ])
    )
    expect(grade).toMatchObject({ score: 130, grade: "A+", extrasCounted: true })
  })

  it("holds extras back below 90 points", () => {
    const grade = gradeBlock(
      blockOf([
        "strict-transport-security: max-age=63072000",
        "x-frame-options: DENY",
        "x-content-type-options: nosniff",
        "referrer-policy: no-referrer",
      ])
    )
    expect(grade).toMatchObject({ score: 75, grade: "B", extrasCounted: false })
  })

  it("takes the redirect from plain http into account", () => {
    const score = (httpEntry: GradeContext["httpEntry"]) =>
      gradeBlock(blockOf(BROKEN), { httpEntry }).score
    expect(score("upgrades")).toBe(30)
    expect(score("closed")).toBe(30)
    expect(score("leaves")).toBe(25)
    expect(score("stays-http")).toBe(20)
    expect(score("no-redirect")).toBe(10)
  })

  it.each([
    [100, "A+"],
    [95, "A"],
    [90, "A"],
    [85, "A-"],
    [80, "B+"],
    [75, "B"],
    [70, "B"],
    [65, "B-"],
    [60, "C+"],
    [55, "C"],
    [50, "C"],
    [45, "C-"],
    [40, "D+"],
    [35, "D"],
    [30, "D"],
    [25, "D-"],
    [20, "F"],
    [0, "F"],
  ])("maps %i to %s", (score, letter) => {
    expect(gradeFor(score)).toBe(letter)
  })

  it("does not count the deprecated xss filter either way", () => {
    const base = ["x-content-type-options: nosniff"]
    expect(gradeBlock(blockOf([...base, "x-xss-protection: 1; mode=block"])).score).toBe(
      gradeBlock(blockOf(base)).score
    )
  })
})

describe("gradeFindings", () => {
  it("tells sent but useless apart from missing, with the line to add", () => {
    const grade = gradeBlock(blockOf(["strict-transport-security: max-age=0"]))
    const findings = gradeFindings(grade)
    expect(findings.find(({ id }) => id === "strict-transport-security")).toMatchObject({
      severity: "risk",
      title: "Strict-Transport-Security does nothing",
      evidence: "max-age=0",
      fix: "Strict-Transport-Security: max-age=31536000; includeSubDomains",
    })
    expect(findings.find(({ id }) => id === "content-security-policy")?.title).toBe(
      "No Content-Security-Policy"
    )
  })

  it("offers no line that would not help or would do harm", () => {
    const fix = (line: string, key: string, context?: GradeContext) =>
      assess([line], context)(key).fix
    const XFO = "x-frame-options"
    const HSTS = "strict-transport-security"
    expect(fix("content-security-policy: frame-ancestors *", XFO)).toBeUndefined()
    expect(fix(`${XFO}: ALLOW-FROM https://partner.example`, XFO)).toBeUndefined()
    expect(fix(`${HSTS}: max-age=31536000`, HSTS, { certificateOk: false })).toBeUndefined()
    expect(fix(`${XFO}: bogus`, XFO)).toBe("X-Frame-Options: SAMEORIGIN")
  })
})

describe("reviewSecurity", () => {
  const site = "https://www.example.com/"
  const SAFE = [
    "x-frame-options: DENY",
    "x-content-type-options: nosniff",
    "referrer-policy: no-referrer",
  ]
  const review = (lines: string[], start = site) =>
    reviewSecurity({ trace: traceFromPaste(parseResponseBlocks(lines.join("\n")), start) })
  const ids = (csp: string) =>
    review(["HTTP/2 200", ...SAFE, `content-security-policy: ${csp}`]).findings.map(({ id }) => id)

  it("never takes points off a policy without saying why", () => {
    expect(ids("report-uri /r")).toContain("content-security-policy")
    expect(ids("style-src 'unsafe-eval'; script-src 'self'; object-src 'none'")).toContain(
      "content-security-policy"
    )
    expect(ids("script-src 'unsafe-inline'")).not.toContain("content-security-policy")
  })

  it("marks the lines that take the place of one sent already", () => {
    const { missing } = review(["HTTP/2 200", "x-frame-options: bogus", "referrer-policy: x"])
    const replaced = missing.filter(({ replaces }) => replaces).map(({ name }) => name)
    expect(replaced).toEqual(["X-Frame-Options", "Referrer-Policy"])
    expect(missing.map(({ name }) => name)).toContain("Strict-Transport-Security")
  })

  it("puts a refused certificate before every header", () => {
    const trace = traceFromPaste(parseResponseBlocks("HTTP/2 200"), site)
    const tls = { trusted: false, protocol: "TLSv1.3", error: "CERT_HAS_EXPIRED" }
    const hops = trace.hops.map((hop) => ({ ...hop, tls }))
    const { findings } = reviewSecurity({ trace: { ...trace, hops } })
    expect(sortFindings(findings)[0]).toMatchObject({
      id: "certificate-www.example.com",
      evidence: "The certificate has expired",
    })
    const unseen = reviewSecurity({ trace }).findings.map(({ id }) => id)
    expect(unseen.filter((id) => id.startsWith("certificate"))).toEqual([])
  })

  it("judges the preload list by the bare domain when the way here shows it", () => {
    const hsts = "strict-transport-security: max-age=31536000; includeSubDomains; preload"
    const { preload } = review(
      [
        "HTTP/1.1 301 Moved Permanently",
        "location: https://example.com/",
        "",
        "HTTP/2 301",
        hsts,
        `location: ${site}`,
        "",
        "HTTP/2 200",
        "server: nginx",
      ],
      "http://example.com/"
    )
    expect(preload.host).toBe("example.com")
    expect(preload.checks.map(({ state }) => state)).toEqual(["ok", "ok", "ok", "unknown", "ok"])
    expect(review(["HTTP/2 200", hsts]).preload.host).toBe("www.example.com")
  })
})

describe("preloadChecks (hstspreload.org)", () => {
  const states = (value: string, context: GradeContext) =>
    preloadChecks(blockOf([`strict-transport-security: ${value}`]), context).map(
      ({ state }) => state
    )

  it("needs a year, subdomains, the preload token, a good certificate and a clean redirect", () => {
    expect(
      states("max-age=31536000; includeSubDomains; preload", {
        certificateOk: true,
        httpEntry: "upgrades",
      })
    ).toEqual(["ok", "ok", "ok", "ok", "ok"])
    expect(states("max-age=31535999", { certificateOk: false, httpEntry: "leaves" })).toEqual([
      "fail",
      "fail",
      "fail",
      "fail",
      "fail",
    ])
  })

  it("says what pasted headers cannot show", () => {
    expect(states("max-age=31536000; includeSubDomains; preload", {}).slice(3)).toEqual([
      "unknown",
      "unknown",
    ])
  })
})
