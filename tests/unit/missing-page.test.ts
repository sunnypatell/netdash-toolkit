import { describe, expect, it } from "vitest"
import { suggestTools, wordsInPath } from "@/lib/missing-page"

const first = (path: string) => suggestTools(wordsInPath(path)).tools[0].slug

describe("the 404 page", () => {
  it.each([
    ["/tools/subnet-calc/", "subnet calc"],
    ["/dns_lookup.html", "dns lookup"],
    ["/tools/%E0%A4%A/", "e0 a4 a"],
    ["/", ""],
  ])("reads %s as '%s'", (path, words) => {
    expect(wordsInPath(path)).toBe(words)
  })

  it("puts the tool someone was after first", () => {
    expect(first("/tools/subnet-calc/")).toBe("subnet-calculator")
    expect(first("/tools/jwt/")).toBe("jwt-decoder")
  })

  it("falls back to one word when the whole phrase matches nothing", () => {
    const { tools, matched } = suggestTools("vlan zzzzqqqq")
    expect(matched).toBe(true)
    expect(tools.map((tool) => tool.slug)).toContain("vlan-manager")
  })

  it("says when it is only showing popular tools", () => {
    const { tools, matched } = suggestTools("zzzzqqqq")
    expect(matched).toBe(false)
    expect(tools.length).toBeGreaterThan(0)
  })
})
