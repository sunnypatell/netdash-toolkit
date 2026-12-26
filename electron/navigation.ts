export type NavigationDecision =
  { action: "allow" } | { action: "external"; url: string } | { action: "block"; reason: string }

export const APP_SCHEME = "app"
export const APP_ORIGIN = `${APP_SCHEME}://netdash`
export const DEV_ORIGIN = "http://localhost:3000"

export const appOrigin = (isDev: boolean): string => (isDev ? DEV_ORIGIN : APP_ORIGIN)

// url.origin is the string "null" for a custom scheme, so the parts are joined by hand
export function originOf(rawUrl: string): string | null {
  if (!URL.canParse(rawUrl)) return null
  const { protocol, host } = new URL(rawUrl)
  return host ? `${protocol}//${host}` : null
}

export function decideNavigation(rawUrl: string, origin: string): NavigationDecision {
  if (!URL.canParse(rawUrl)) return { action: "block", reason: "unparseable url" }
  // the whole origin: a prefix check would let localhost:3000.example.com through
  if (originOf(rawUrl) === origin) return { action: "allow" }

  // handing any other scheme to the system opens whatever program registered it
  const url = new URL(rawUrl)
  if (["http:", "https:", "mailto:"].includes(url.protocol)) {
    return { action: "external", url: url.href }
  }
  return { action: "block", reason: `refused scheme ${url.protocol}` }
}

// an allow-list, so whatever electron adds next is refused; copying is all any tool asks for
const ALLOWED_PERMISSIONS = new Set(["clipboard-sanitized-write"])

export function isPermissionAllowed(permission: string): boolean {
  return ALLOWED_PERMISSIONS.has(permission)
}
