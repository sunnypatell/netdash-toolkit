import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { CSP_DIRECTIVES, CONTENT_SECURITY_POLICY } from "@/electron/csp"
import { APP_ORIGIN, originOf } from "@/electron/navigation"
import { SERVICES } from "@/lib/net/services"

// the hosts the code calls, lib/net/services.ts and SECURITY.md have to agree, or ci fails

const repoRoot = process.cwd()
const SCAN_DIRS = ["lib", "components", "app", "contexts"]
const WEB_ORIGIN = new URL(
  JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).homepage
).origin
const DESKTOP_ORIGIN = APP_ORIGIN

// policy parsing and source matching

type Directives = Record<string, string[]>

function parsePolicy(policy: string): Directives {
  const directives: Directives = {}
  for (const part of policy.split(";")) {
    const [name, ...values] = part.trim().split(/\s+/)
    if (name) directives[name.toLowerCase()] = values
  }
  return directives
}

// csp source matching, minus the parts this policy never uses (paths, ports, nonces, hashes)
function permits(sources: string[], target: string, selfOrigin: string): boolean {
  let url: URL
  try {
    url = new URL(target)
  } catch {
    return false
  }
  return sources.some((source) => {
    if (source === "'none'") return false
    if (source === "'self'") return originOf(target) === selfOrigin
    if (source.startsWith("'")) return false
    if (/^[a-z][a-z0-9+.-]*:$/i.test(source)) return url.protocol === source.toLowerCase()
    const match = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([^/:]+)(?::(\d+|\*))?/i.exec(source)
    if (!match) return false
    const [, scheme, wildcard, host, port] = match
    if (scheme && url.protocol !== `${scheme.toLowerCase()}:`) return false
    if (port && port !== "*" && url.port !== port) return false
    const hostname = url.hostname.toLowerCase()
    const pattern = host.toLowerCase()
    return wildcard ? hostname.endsWith(`.${pattern}`) : hostname === pattern
  })
}

// egress derived from the source tree

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.tsx?$/.test(entry) ? [full] : []
  })
}

const REQUESTS = /\bfetch\w*\(|\/request"|new RTCPeerConnection/
const HOST_LITERAL = /(?:https?:\/\/|\bSTUN_HOST = ")([a-z0-9][a-z0-9.-]*\.[a-z0-9]+)/gi
const SCRIPT_SRC = /\b(?:script\w*\.src|const SCRIPT\w*)\s*=\s*["'`]$/
// a page the visitor may open, not a request the app makes
const LINK = /\b(?:home|href|link|\w+Page)\b[^"'`]*["'`]$/
const LINK_ONLY = new Set(["check.spamhaus.org", "globalping.io", "www.stopforumspam.com"])

interface Egress {
  connect: Map<string, string[]>
  script: Map<string, string[]>
  // files that request a host the visitor typed
  interpolated: string[]
}

function scanSource(src: string, rel: string, into: Egress) {
  const requests = REQUESTS.test(src)
  for (const m of src.matchAll(HOST_LITERAL)) {
    const host = m[1].toLowerCase()
    if (host === new URL(WEB_ORIGIN).hostname) continue // 'self' on the web build
    const before = src.slice(Math.max(0, m.index - 120), m.index)
    const where = `${rel}:${src.slice(0, m.index).split("\n").length}`
    const map = SCRIPT_SRC.test(before) ? into.script : into.connect
    if (map === into.connect && (!requests || LINK.test(before) || LINK_ONLY.has(host))) continue
    map.set(host, [...(map.get(host) ?? []), where])
  }
  if (requests && /https?:\/\/\$\{|\}:\/\//.test(src)) into.interpolated.push(rel)
}

function emptyEgress(): Egress {
  return { connect: new Map(), script: new Map(), interpolated: [] }
}

function scanEgress(): Egress {
  const out = emptyEgress()
  for (const dir of SCAN_DIRS) {
    for (const file of sourceFiles(join(repoRoot, dir))) {
      scanSource(readFileSync(file, "utf8"), file.slice(repoRoot.length + 1), out)
    }
  }
  return out
}

// the only thing between an undisclosed third-party call and a green ci run, so feed it known-bad
function connectHostsIn(src: string): string[] {
  const out = emptyEgress()
  scanSource(src, "synthetic.ts", out)
  return [...out.connect.keys()].sort()
}

const egress = scanEgress()
const CALLED = [...egress.connect.keys()].sort()
const DISCLOSED = SERVICES.map((service) => service.host).sort()
// a regional registry is reached by redirect, never by name
const REDIRECT_ONLY = ["rdap.afrinic.net", "rdap.apnic.net", "rdap.lacnic.net"]
// one registry per tld, covered by VARIABLE_HOSTS
const isRegistry = (host: string) => host.startsWith("rdap.") && !DISCLOSED.includes(host)

const securityDoc = readFileSync(join(repoRoot, ".github", "SECURITY.md"), "utf8")

const marked = (marker: string) =>
  new RegExp(`<!-- egress:${marker}:start -->([\\s\\S]*?)<!-- egress:${marker}:end -->`)
    .exec(securityDoc)?.[1]
    .trim() ?? ""

const documentedRows = marked("app")
  .split("\n")
  .filter((line) => line.startsWith("| `"))
  .map((line) =>
    line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim())
      .join(" | ")
  )

// the firebase sdk hardcodes these in node_modules, so the doc is their only source here
const SDK_HOSTS = [...marked("sdk").matchAll(/`([^`]+)`/g)].map((m) => m[1])

const REQUIRED_DIRECTIVES = [
  "default-src",
  "script-src",
  "style-src",
  "img-src",
  "font-src",
  "connect-src",
  "frame-src",
  "worker-src",
  "object-src",
  "base-uri",
  "form-action",
  "frame-ancestors",
]

const LOCKED_DIRECTIVES: Array<[string, string[]]> = [
  ["object-src", ["'none'"]],
  ["base-uri", ["'self'"]],
  ["form-action", ["'self'"]],
  ["frame-ancestors", ["'none'"]],
]

const vercelConfig = JSON.parse(readFileSync(join(repoRoot, "vercel.json"), "utf8"))
const catchAll = vercelConfig.headers.find((h: { source: string }) => h.source === "/(.*)")
const webHeader = catchAll?.headers.find(
  (h: { key: string }) => h.key.toLowerCase() === "content-security-policy"
)
const web = parsePolicy(webHeader?.value ?? "")
const desktop = parsePolicy(CONTENT_SECURITY_POLICY)

const BUILDS: Array<[string, Directives, string]> = [
  ["web", web, WEB_ORIGIN],
  ["desktop", desktop, DESKTOP_ORIGIN],
]

describe("source matching", () => {
  it("rejects a host no source names", () => {
    expect(permits(["'self'", "https://dns.google"], "https://unlisted.example/", WEB_ORIGIN)).toBe(
      false
    )
  })

  it("matches a wildcard source as a suffix, not as a substring", () => {
    const sources = ["https://*.firebaseapp.com"]
    expect(permits(sources, "https://netdash-toolkit.firebaseapp.com/__/auth/iframe", "")).toBe(
      true
    )
    expect(permits(sources, "https://firebaseapp.com.example/", "")).toBe(false)
  })

  it("resolves 'self' against the build's own origin", () => {
    expect(permits(["'self'"], `${DESKTOP_ORIGIN}/tools/`, DESKTOP_ORIGIN)).toBe(true)
    expect(permits(["'self'"], `${WEB_ORIGIN}/tools/`, DESKTOP_ORIGIN)).toBe(false)
  })
})

describe("the web build ships a policy", () => {
  it("sends it on every path", () => {
    expect(catchAll, "no catch-all header block in vercel.json").toBeTruthy()
    expect(webHeader?.value, "no Content-Security-Policy header in vercel.json").toBeTruthy()
  })

  it("keeps COOP at same-origin-allow-popups", () => {
    // signInWithPopup needs the opener handle; plain same-origin breaks google sign-in on the web
    const coop = catchAll.headers.find(
      (h: { key: string }) => h.key.toLowerCase() === "cross-origin-opener-policy"
    )
    expect(coop?.value).toBe("same-origin-allow-popups")
  })
})

describe.each(BUILDS)("%s policy", (_name, policy, selfOrigin) => {
  it.each(REQUIRED_DIRECTIVES)("declares %s", (directive) => {
    expect(policy[directive], `missing ${directive}`).toBeTruthy()
  })

  it.each(LOCKED_DIRECTIVES)("locks %s to %s", (directive, expected) => {
    expect(policy[directive]).toEqual(expected)
  })

  it("allows no eval", () => {
    expect(policy["script-src"]).not.toContain("'unsafe-eval'")
  })

  it("does not upgrade insecure requests", () => {
    // the port scanner and ping fallback probe http:// on purpose, and this would rewrite them
    expect(Object.keys(policy)).not.toContain("upgrade-insecure-requests")
  })

  it("allows the blob worker the regex tester runs patterns in", () => {
    expect(permits(policy["worker-src"], "blob:whatever", selfOrigin)).toBe(true)
  })

  it("allows the data: urls qrcode produces", () => {
    expect(permits(policy["img-src"], "data:image/png;base64,AAAA", selfOrigin)).toBe(true)
  })

  it("serves its own document origin", () => {
    expect(permits(policy["default-src"], `${selfOrigin}/`, selfOrigin)).toBe(true)
  })

  it("allows firebase auth's gapi loader and its auth-handler iframe", () => {
    expect(permits(policy["script-src"], "https://apis.google.com/js/api.js", selfOrigin)).toBe(
      true
    )
    expect(
      permits(policy["frame-src"], "https://netdash-toolkit.firebaseapp.com/__/auth/iframe", "")
    ).toBe(true)
  })

  it("allows the stylesheet the google sign-in prompt brings", () => {
    expect(permits(policy["style-src"], "https://accounts.google.com/gsi/style", selfOrigin)).toBe(
      true
    )
  })

  it.each(SDK_HOSTS)("reaches %s", (host) => {
    expect(permits(policy["connect-src"], `https://${host}/v1/projects`, selfOrigin)).toBe(true)
  })

  it.each(DISCLOSED)("reaches %s", (host) => {
    expect(permits(policy["connect-src"], `https://${host}/`, selfOrigin)).toBe(true)
  })

  it.each([...egress.script.keys()])("loads the %s script", (host) => {
    expect(permits(policy["script-src"], `https://${host}/`, selfOrigin)).toBe(true)
  })

  it("permits a host the user types, because some tools fetch one", () => {
    // if this reaches zero, re-derive whether connect-src can drop its scheme sources
    expect(egress.interpolated.length).toBeGreaterThan(0)
    expect(policy["connect-src"]).toContain("https:")
    expect(
      permits(policy["connect-src"], "https://whatever-the-user-typed.example/", selfOrigin)
    ).toBe(true)
  })
})

describe("the egress scan sees the shapes a third-party call is written in", () => {
  it.each([
    ["a direct fetch argument", 'await fetch("https://probe.example/v1")'],
    [
      "a constant used by a later fetch",
      'const probeBase = "https://probe.example"\nconst go = () => fetch(`${probeBase}/v1`)',
    ],
    [
      "a property passed to the request layer",
      'import { getJson } from "@/lib/net/request"\nconst target = { url: "https://probe.example/v1" }',
    ],
  ])("catches %s", (_shape, source) => {
    expect(connectHostsIn(source)).toEqual(["probe.example"])
  })

  it("skips a link in a file that never requests anything", () => {
    expect(connectHostsIn('const learnMore = "https://developer.mozilla.org/en-US/"')).toEqual([])
  })

  it("skips a link beside a request", () => {
    expect(connectHostsIn('fetch("/x")\nconst a = { home: "https://probe.example/" }')).toEqual([])
  })
})

describe("every outside service is disclosed", () => {
  it("finds the calls at all", () => {
    // guards against a scanner that silently matches nothing
    expect(egress.connect.size).toBeGreaterThan(20)
    expect(egress.script.size).toBeGreaterThan(0)
  })

  it("lists every host the code calls in lib/net/services.ts", () => {
    const missing = [...egress.connect]
      .filter(([host]) => !DISCLOSED.includes(host) && !isRegistry(host))
      .map(([host, where]) => `${host} <- ${where.join(", ")}`)
    expect(missing).toEqual([])
  })

  it("lists no host the code stopped calling", () => {
    expect(DISCLOSED.filter((host) => !CALLED.includes(host))).toEqual(REDIRECT_ONLY)
  })

  it("lists each host once", () => {
    expect(DISCLOSED).toEqual([...new Set(DISCLOSED)])
  })

  it("prints the same table in SECURITY.md", () => {
    expect(documentedRows).toEqual(
      SERVICES.map(({ host, name, receives }) => `\`${host}\` | ${name} | ${receives}`)
    )
  })

  it("names the firebase hosts, which only the sdk knows", () => {
    expect(SDK_HOSTS.length).toBeGreaterThan(0)
  })
})

describe("the two builds do not drift", () => {
  it("ships the same directives, since both run the same static export", () => {
    expect(desktop).toEqual(web)
  })

  it("resolves 'self' to the app's own origin in each build", () => {
    expect(permits(desktop["connect-src"], `${DESKTOP_ORIGIN}/tools/`, DESKTOP_ORIGIN)).toBe(true)
    expect(permits(web["connect-src"], `${WEB_ORIGIN}/tools/`, WEB_ORIGIN)).toBe(true)
  })

  it("keeps electron/csp.ts the single source for the desktop policy", () => {
    const serialized = Object.entries(CSP_DIRECTIVES)
      .map(([name, values]) => `${name} ${values.join(" ")}`)
      .join("; ")
    expect(CONTENT_SECURITY_POLICY).toBe(serialized)
  })
})

describe("the desktop policy reaches every page the app serves", () => {
  const protocol = readFileSync(join(repoRoot, "electron", "app-protocol.ts"), "utf8")

  it("is a header on the app's own responses instead of a meta tag", () => {
    expect(protocol).toMatch(/"content-security-policy": CONTENT_SECURITY_POLICY/)
  })
})
