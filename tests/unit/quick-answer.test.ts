import { describe, expect, it } from "vitest"
import { quickAnswer } from "@/lib/quick-answer"
import { getToolBySlug } from "@/lib/tool-registry"

const fact = (q: string, label: string) =>
  quickAnswer(q)?.facts.find((f) => f.label === label)?.value

describe("quick answers", () => {
  it.each([
    ["10.0.0.0/22", "ipv4-network"],
    ["192.0.2.77 255.255.255.0", "ipv4-network"],
    ["203.0.113.9", "ipv4-address"],
    ["2001:db8::1/48", "ipv6"],
    ["fe80::1", "ipv6"],
    ["02:00:5e:00:53:01", "mac"],
    ["0200.5e00.5301", "mac"],
    ["443", "port"],
    ["1764300000", "timestamp"],
    ["1764300000123", "timestamp"],
    ["*/5 * * * *", "cron"],
    ["@daily", "cron"],
    ["example.com", "domain"],
  ])("recognises %j as %s", (q, kind) => {
    expect(quickAnswer(q)?.kind).toBe(kind)
  })

  it.each([
    "",
    "subnet calculator",
    "dns lookup",
    "10.0.0.0/33",
    "999.1.1.1",
    "a b c d e",
    "0",
    "70000",
  ])("stays quiet on %j", (q) => {
    expect(quickAnswer(q)).toBeNull()
  })

  it("answers a network with the numbers an engineer needs", () => {
    expect(fact("10.0.0.0/22", "Network")).toBe("10.0.0.0/22")
    expect(fact("10.0.0.0/22", "Broadcast")).toBe("10.0.3.255")
    expect(fact("10.0.0.0/22", "Usable hosts")).toBe("1,022")
    expect(fact("192.0.2.77 255.255.255.0", "Network")).toBe("192.0.2.0/24")
  })

  it("reads the local bit of a mac", () => {
    expect(fact("02:00:5e:00:53:01", "Kind")).toMatch(/locally administered/)
  })

  it("opens the owning tool with the input already in its url", () => {
    expect(quickAnswer("10.0.0.0/22")?.actions[0].href).toBe(
      "/tools/subnet-calculator/?ip=10.0.0.0&prefix=22"
    )
    const cron = new URL(quickAnswer("*/5 * * * *")!.actions[0].href, "https://example.com")
    expect(cron.searchParams.get("cron")).toBe("*/5 * * * *")
  })

  it("only points at tools that exist", () => {
    const inputs = [
      "10.0.0.0/22",
      "203.0.113.9",
      "2001:db8::1",
      "02:00:5e:00:53:01",
      "443",
      "1764300000",
      "@daily",
      "example.com",
    ]
    for (const q of inputs) {
      for (const action of quickAnswer(q)!.actions)
        expect(getToolBySlug(action.slug), action.slug).toBeDefined()
    }
  })
})
