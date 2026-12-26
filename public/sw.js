// makes opened pages work offline. only this site's own pages and files are stored, never a lookup result.
// to switch it off for everyone, delete this file: every installed copy removes itself within a day.
const BUILD = new URL(self.location.href).searchParams.get("v") ?? "dev"
const PAGES = "netdash-pages-1"
const ASSETS = "netdash-assets-1"
const PAYLOADS = `netdash-payloads-${BUILD}`

const SLOW_MS = 3000
const MAX_PAGES = 100
const MAX_ASSETS = 800

const HASHED = /^\/(?:_next\/static|docs\/_astro|data\/oui)\//
const NEVER = /^\/(?:auth|_vercel)\//

self.addEventListener("install", () => self.skipWaiting())

self.addEventListener("activate", (event) => event.waitUntil(activate()))

self.addEventListener("fetch", (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (retired || request.method !== "GET" || url.origin !== self.location.origin) return
  // a tool that measures the network asks for no-store and must not be answered from disk
  if (request.cache === "no-store" || request.headers.has("range") || NEVER.test(url.pathname))
    return
  if (request.mode === "navigate") event.respondWith(page(event, url.pathname))
  else if (HASHED.test(url.pathname)) event.respondWith(fromStore(event, ASSETS, url.pathname))
  // the router's page data, which belongs to one build and never changes within it
  else if (url.searchParams.has("_rsc") && url.pathname.endsWith(".txt"))
    event.respondWith(fromStore(event, PAYLOADS, url.pathname))
})

self.addEventListener("message", (event) => {
  if (event.data?.type === "opened") event.waitUntil(keepOpened(event.data).catch(() => {}))
})

async function activate() {
  const current = new Set([PAGES, ASSETS, PAYLOADS])
  await removeCaches((name) => !current.has(name))
  await prune()
  await self.registration.navigationPreload?.enable()
  await self.clients.claim()
}

async function removeCaches(matches) {
  const names = await caches.keys()
  await Promise.all(
    names.filter((n) => n.startsWith("netdash-") && matches(n)).map((n) => caches.delete(n))
  )
}

// keyed by path: the query holds what someone typed into a tool, and the html is the same without it
const pageKey = (pathname) => (/\/$|\.\w+$/.test(pathname) ? pathname : `${pathname}/`)

const isPage = (response) =>
  response.status === 200 &&
  !response.redirected &&
  (response.headers.get("content-type") ?? "").includes("text/html")

async function fromStore(event, store, key) {
  const cache = await caches.open(store)
  const saved = await cache.match(key, { ignoreVary: true })
  if (saved) return saved
  const response = await fetch(event.request)
  if (response.status === 200) event.waitUntil(cache.put(key, response.clone()).catch(() => {}))
  return response
}

// the network first, the saved copy when it fails or is slow
async function page(event, pathname) {
  const key = pageKey(pathname)
  const network = Promise.resolve(event.preloadResponse).then(
    (early) => early ?? fetch(event.request)
  )
  const copied = network.then((response) => (isPage(response) ? response.clone() : null))
  event.waitUntil(
    copied
      .then(
        async (copy) =>
          copy && (await stillPublished()) && (await caches.open(PAGES)).put(key, copy)
      )
      .catch(() => {})
  )

  const saved = await (await caches.open(PAGES)).match(key, { ignoreVary: true })
  if (!saved) return network.catch(offlinePage)
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_MS, saved))
  return Promise.race([network.then((r) => (r.status >= 500 ? saved : r)), slow]).catch(() => saved)
}

// links inside the app never ask for html, so an opened page has its document and files fetched here
async function keepOpened({ pathname, fromDocument, assets }) {
  if (NEVER.test(pathname) || !(await stillPublished())) return
  const pages = await caches.open(PAGES)
  const key = pageKey(pathname)
  let document = await pages.match(key, { ignoreVary: true })
  if (!document) {
    document = await fetch(key, { cache: fromDocument ? "force-cache" : "no-cache" })
    if (!isPage(document)) return
    await pages.put(key, document.clone())
  }
  const wanted = new Set([...assets, ...assetsIn(await document.text())])
  const store = await caches.open(ASSETS)
  await Promise.all(
    [...wanted].map(async (path) => {
      if (!HASHED.test(path) || (await store.match(path, { ignoreVary: true }))) return
      const response = await fetch(path, { cache: "force-cache" })
      if (response.status === 200) await store.put(path, response)
    })
  )
}

function assetsIn(html) {
  // the nomodule polyfills are for browsers that have no service workers either
  const modern = html.replace(/<script[^>]*\bnomodule\b[^>]*>/gi, "")
  return modern.match(/\/(?:_next\/static|docs\/_astro)\/[^"'\\?)\s]+/g) ?? []
}

// oldest first, but nothing a saved page still points at
async function prune() {
  const pages = await caches.open(PAGES)
  const assets = await caches.open(ASSETS)
  const pageKeys = await pages.keys()
  await Promise.all(pageKeys.slice(0, -MAX_PAGES).map((key) => pages.delete(key)))
  const assetKeys = await assets.keys()
  let extra = assetKeys.length - MAX_ASSETS
  if (extra <= 0) return
  const used = new Set()
  for (const { html } of await savedPages()) for (const path of assetsIn(html)) used.add(path)
  for (const key of assetKeys) {
    if (extra <= 0) return
    if (used.has(new URL(key.url).pathname)) continue
    await assets.delete(key)
    extra--
  }
}

async function savedPages() {
  const cache = await caches.open(PAGES)
  const keys = await cache.keys()
  return Promise.all(
    keys.map(async (key) => ({
      path: new URL(key.url).pathname,
      html: await (await cache.match(key)).text(),
    }))
  )
}

let retired = false
let published = null

// browsers keep a worker whose file is gone, so it has to notice for itself, once each time it starts
function stillPublished() {
  published ??= checkPublished()
  return published
}

async function checkPublished() {
  const response = await fetch(self.location.href).catch(() => null)
  if (response?.status !== 404 && response?.status !== 410) return true
  retired = true
  await removeCaches(() => true)
  await self.registration.unregister()
  return false
}

async function offlinePage() {
  const links = (await savedPages())
    .map(({ path, html }) => {
      const title = /<title>([^<]*)/.exec(html)?.[1].split(" | ")[0] || path
      return `<li><a href="${path}">${title}</a></li>`
    })
    .sort()
  const list = links.length
    ? `<p>These pages are saved on this device and still open:</p><ul>${links.join("")}</ul>`
    : "<p>No pages are saved on this device yet. A page is saved once you have opened it.</p>"
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>You are offline | NetDash Toolkit</title><style>
:root { color-scheme: light dark }
body { font: 1rem/1.6 system-ui, sans-serif; max-width: 40rem; margin: 0 auto; padding: 3rem 1.25rem; background: light-dark(#fafaf8, #0d0e10); color: light-dark(#16181b, #eceef0) }
h1 { font-size: 1.5rem; line-height: 1.2 }
a { color: light-dark(#1a57c7, #7fb2ff) }
ul { padding: 0; list-style: none; columns: 16rem }
li a { display: block; padding: 0.375rem 0 }
</style></head><body><main><h1>You are offline and this page is not saved</h1>${list}<p><a href="">Try this page again</a></p></main></body></html>`,
    { status: 503, headers: { "content-type": "text/html; charset=utf-8" } }
  )
}
