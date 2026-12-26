import { describe, expect, it } from "vitest"
import { configFor, likelyServer, parseHeaderLine } from "@/lib/server-config"

const headers = [
  parseHeaderLine("X-Content-Type-Options: nosniff"),
  parseHeaderLine(`Reporting-Endpoints: csp="https://example.com/r"`),
]

describe("configFor", () => {
  it("writes each server's own syntax and escapes quotes", () => {
    expect(configFor("nginx", headers)).toBe(
      'add_header X-Content-Type-Options "nosniff" always;\n' +
        'add_header Reporting-Endpoints "csp=\\"https://example.com/r\\"" always;'
    )
    expect(configFor("apache", headers)).toContain(
      'Header always set X-Content-Type-Options "nosniff"'
    )
    expect(configFor("caddy", headers)).toMatch(/^header \{\n\tX-Content-Type-Options "nosniff"/)
    expect(configFor("cloudflare", headers)).toBe(
      '/*\n  X-Content-Type-Options: nosniff\n  Reporting-Endpoints: csp="https://example.com/r"'
    )
  })

  it("writes json and javascript that parse", () => {
    expect(JSON.parse(configFor("vercel", headers)).headers[0].headers[1]).toEqual({
      key: "Reporting-Endpoints",
      value: 'csp="https://example.com/r"',
    })
    const config = new Function(`return ({${configFor("next", headers)}})`)()
    return expect(config.headers()).resolves.toEqual([
      {
        source: "/:path*",
        headers: headers.map(({ name, value }) => ({ key: name, value })),
      },
    ])
  })
})

it("opens the platform the headers point at", () => {
  expect(likelyServer([{ name: "Vercel" }, { name: "Next.js" }])).toBe("vercel")
  expect(likelyServer([{ name: "Cloudflare" }, { name: "Apache" }])).toBe("apache")
  expect(likelyServer([])).toBe("nginx")
})
