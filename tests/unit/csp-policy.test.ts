import { describe, expect, it } from "vitest"
import { cspFindings, metaPolicies, parsePolicies } from "@/lib/csp-policy"

const ids = (...values: string[]) => cspFindings(parsePolicies(values)).map(({ id }) => id)
const STRICT = "object-src 'none'; base-uri 'none'; form-action 'self'"

describe("cspFindings", () => {
  it("has nothing to say about a strict policy", () => {
    expect(
      ids(`script-src 'nonce-abc' 'strict-dynamic' https: 'unsafe-inline'; ${STRICT}`)
    ).toEqual([])
  })

  it("flags unsafe-inline only while no nonce or hash switches it off", () => {
    expect(ids(`script-src 'self' 'unsafe-inline'; ${STRICT}`)).toEqual(["csp-unsafe-inline"])
    expect(ids(`script-src 'self' 'unsafe-inline' 'sha256-abc='; ${STRICT}`)).toEqual([])
  })

  it("sees handlers that stay open beside a strict rule for script tags", () => {
    expect(ids(`script-src-elem 'self'; script-src-attr 'unsafe-inline'; ${STRICT}`)).toEqual([
      "csp-inline-handlers",
    ])
    expect(ids(`script-src-elem 'self'; ${STRICT}`)).toEqual(["csp-inline-handlers"])
    expect(ids(`script-src 'self'; script-src-elem 'self'; ${STRICT}`)).toEqual([])
  })

  it("flags wildcards, plain schemes and data: for scripts", () => {
    for (const source of ["*", "https:", "data:"]) {
      expect(ids(`script-src ${source}; ${STRICT}`), source).toContain("csp-wildcard")
    }
    expect(ids(`script-src https://*.example.com; ${STRICT}`)).toEqual([])
  })

  it("names hosts that open a way around the policy, unless the exact file is given", () => {
    const [bypass] = cspFindings(
      parsePolicies([`script-src 'self' https://cdn.jsdelivr.net; ${STRICT}`])
    )
    expect(bypass).toMatchObject({ id: "csp-bypass", evidence: "https://cdn.jsdelivr.net" })
    expect(ids(`script-src https://cdn.jsdelivr.net/npm/a@1/a.js; ${STRICT}`)).toEqual([])
    expect(ids(`script-src *.googleapis.com; ${STRICT}`)).toEqual(["csp-bypass"])
    // the folders google asks sites to allow for recaptcha hold no such address
    expect(ids(`script-src https://www.google.com/recaptcha/; ${STRICT}`)).toEqual([])
    expect(ids(`script-src https://cdn.jsdelivr.net/npm/; ${STRICT}`)).toEqual(["csp-bypass"])
    // a nonce with strict-dynamic makes browsers ignore the host list
    expect(
      ids(`script-src 'nonce-a' 'strict-dynamic' https://cdn.jsdelivr.net; ${STRICT}`)
    ).toEqual([])
  })

  it("reports the directives that have no fallback", () => {
    expect(ids("default-src 'self'")).toEqual(["csp-base", "csp-form"])
    expect(ids("script-src 'self'; base-uri 'self'; form-action 'self'")).toEqual(["csp-object"])
    expect(ids("img-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'")).toEqual([
      "csp-no-script",
    ])
  })

  it("closes a hole when any one policy closes it", () => {
    expect(ids(`script-src 'unsafe-inline'; ${STRICT}`, "script-src 'self'")).toEqual([])
  })

  it("catches the mistakes browsers swallow", () => {
    expect(ids(`script-src self; ${STRICT}`)).toContain("csp-unquoted")
    expect(ids(`script-src 'none' https://a.example; ${STRICT}`)).toContain("csp-none")
    expect(ids(`scripts-src 'self'; default-src 'self'; ${STRICT}`)).toContain("csp-unknown")
    expect(ids(`default-src 'self'; default-src 'none'; ${STRICT}`)).toContain("csp-repeated")
    expect(ids(`script-src 'strict-dynamic'; ${STRICT}`)).toContain("csp-strict-dynamic")
  })

  it("says nothing when nothing is enforced", () => {
    expect(ids("report-uri /csp")).toEqual([])
  })
})

it("finds the policy a page sets on itself", () => {
  expect(
    metaPolicies(
      `<head><meta charset="utf-8"><meta content="default-src &#39;self&#39;" http-equiv="content-security-policy">`
    )
  ).toEqual(["default-src 'self'"])
})
