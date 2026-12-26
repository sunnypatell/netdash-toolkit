import { protocol, session } from "electron"
import { readFile, stat } from "fs/promises"
import * as path from "path"
import { SITE_URL } from "@/lib/site"
import { CONTENT_SECURITY_POLICY } from "./csp"
import { APP_ORIGIN, APP_SCHEME, originOf } from "./navigation"

// the export is served inside the process: with no port open, nothing can reach it or stand in for it

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
}

// the same headers vercel.json sends
const HEADERS = {
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), midi=()",
  "cross-origin-opener-policy": "same-origin-allow-popups",
}

// before the app is ready, or the scheme keeps an opaque origin with no storage
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
    },
  ])
}

// null for anything that would leave the export: "..", a drive, a backslash or a stream name
export function assetPath(root: string, pathname: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (/[\\:\0]/.test(decoded)) return null
  const file = path.join(root, decoded)
  return file === root || file.startsWith(root + path.sep) ? file : null
}

// next asks for "__next.a.b.txt", but a build made on windows stores it as "__next.a/b.txt"
const segmentPath = (pathname: string) =>
  pathname.replace(
    /\/__next\.([^/]+)\.txt$/,
    (_, name: string) => `/__next.${name.replaceAll(".", "/")}.txt`
  )

const kindOf = async (file: string) => {
  const found = await stat(file).catch(() => null)
  return found?.isFile() ? "file" : found?.isDirectory() ? "folder" : null
}

export async function serve(root: string, request: Request): Promise<Response> {
  if (originOf(request.url) !== APP_ORIGIN) return new Response(null, { status: 404 })
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } })
  }
  const { pathname, search } = new URL(request.url)
  const send = async (file: string, status = 200) =>
    new Response(request.method === "HEAD" ? null : new Uint8Array(await readFile(file)), {
      status,
      headers: {
        ...HEADERS,
        "content-type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
      },
    })

  const file = assetPath(root, pathname)
  if (file) {
    const kind = await kindOf(file)
    if (kind === "file" && !pathname.endsWith("/")) return send(file)
    if (kind === "folder") {
      // the export links with a trailing slash, and relative links only work with it
      if (!pathname.endsWith("/")) {
        const location = `${APP_ORIGIN}${pathname}/${search}`
        return new Response(null, { status: 308, headers: { ...HEADERS, location } })
      }
      const index = path.join(file, "index.html")
      if (await kindOf(index)) return send(index)
    }
  }
  const segment = assetPath(root, segmentPath(pathname))
  if (segment && (await kindOf(segment)) === "file") return send(segment)

  const missing = path.join(root, "404.html")
  return (await kindOf(missing)) ? send(missing, 404) : new Response("Not found", { status: 404 })
}

// refuses a request without a referer, and a page on a custom scheme never sends one
const WANTS_REFERER = ["https://speed.cloudflare.com/meta*"]

export function serveApp(root: string): void {
  protocol.handle(APP_SCHEME, (request) => serve(root, request))
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: WANTS_REFERER },
    ({ requestHeaders }, send) =>
      send({ requestHeaders: { ...requestHeaders, Referer: `${SITE_URL}/` } })
  )
}
