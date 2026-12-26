import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  APP_ORIGIN,
  DEV_ORIGIN,
  appOrigin,
  decideNavigation,
  isPermissionAllowed,
  originOf,
} from "@/electron/navigation"

// the preload runs for every navigation, so the question is whether any can land a non-app origin

const decide = (url: string) => decideNavigation(url, APP_ORIGIN)

describe("the app's origin", () => {
  it("is its own scheme when packaged and the dev server only in development", () => {
    expect(appOrigin(false)).toBe("app://netdash")
    expect(appOrigin(true)).toBe(DEV_ORIGIN)
    expect(decide(`${DEV_ORIGIN}/`).action).toBe("external")
    expect(decideNavigation(`${APP_ORIGIN}/`, DEV_ORIGIN).action).toBe("block")
  })

  it("is read from the parts, since a custom scheme has the origin null", () => {
    expect(new URL(`${APP_ORIGIN}/`).origin).toBe("null")
    expect(originOf(`${APP_ORIGIN}/tools/dns-lookup/?name=a#b`)).toBe(APP_ORIGIN)
    expect(originOf("data:text/html,x")).toBeNull()
    expect(originOf("not a url")).toBeNull()
  })
})

describe("navigation", () => {
  it.each(["/", "/tools/subnet-calculator/", "/tools/mtu-calculator/?mtu=1500#results"])(
    "stays in the window for %s",
    (path) => expect(decide(`${APP_ORIGIN}${path}`)).toEqual({ action: "allow" })
  )

  it.each([
    "https://example.com/",
    "http://example.com/page",
    // where versions before 4 served the app: any program may listen there now
    "http://localhost:17890/",
    "https://netdash/",
    "mailto:someone@example.com",
  ])("hands %s to the system", (url) => expect(decide(url)).toEqual({ action: "external", url }))

  it.each([
    "http://localhost:3000.example.com/",
    "http://localhost.example.com:3000/",
    "http://localhost:3000@example.com/",
    "https://localhost:3000/",
  ])("is not fooled by %s, which only looks like the dev server", (url) => {
    expect(decideNavigation(url, DEV_ORIGIN).action).not.toBe("allow")
  })

  it.each([
    "app://other/",
    "app://netdash.example.com/",
    "app://netdash:81/",
    "file:///etc/hosts",
    "other-app://payload",
    "ms-settings:about",
    "javascript:void(0)",
    "data:text/html,<script></script>",
    "about:blank",
    "http://",
    "///",
    "",
  ])("blocks %j and gives the system nothing to open", (url) => {
    const decision = decide(url)
    expect(decision.action).toBe("block")
    expect(decision).not.toHaveProperty("url")
  })
})

describe("permissions", () => {
  it("allows the clipboard write every copy button depends on", () => {
    expect(isPermissionAllowed("clipboard-sanitized-write")).toBe(true)
  })

  it.each([
    "clipboard-read",
    "media",
    "geolocation",
    "notifications",
    "usb",
    "serial",
    "hid",
    "openExternal",
    "display-capture",
    "a-permission-that-does-not-exist-yet",
  ])("denies %s", (permission) => expect(isPermissionAllowed(permission)).toBe(false))
})

// a perfect decision function that nothing calls protects nothing
describe("main.ts", () => {
  const main = readFileSync(join(process.cwd(), "electron", "main.ts"), "utf8")

  it.each([
    /on\("will-navigate"/,
    /on\("will-redirect"/,
    /on\("will-attach-webview"/,
    /setWindowOpenHandler/,
    /setPermissionRequestHandler/,
    /setPermissionCheckHandler/,
    /setDevicePermissionHandler/,
    /requestSingleInstanceLock/,
  ])("wires %s", (pattern) => expect(main).toMatch(pattern))

  it("keeps the page away from node", () => {
    expect(main).toMatch(/sandbox:\s*true/)
    expect(main).toMatch(/contextIsolation:\s*true/)
    expect(main).toMatch(/nodeIntegration:\s*false/)
    expect(main).toMatch(/webSecurity:\s*true/)
  })

  it("does not let the spellchecker download dictionaries", () => {
    expect(main).toMatch(/spellcheck:\s*false/)
  })

  it("reads the environment only when unpackaged", () => {
    expect(main).toMatch(/isDev = !app\.isPackaged &&/)
  })
})
