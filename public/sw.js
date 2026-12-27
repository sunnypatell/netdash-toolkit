// makes opened pages work offline. only this site's own pages and files are stored, never a lookup result.
// to switch it off for everyone, delete this file: every installed copy removes itself within a day.
const BUILD = new URL(self.location.href).searchParams.get("v") ?? "dev"
const PAGES = "netdash-pages-1"
const ASSETS = "netdash-assets-1"
const PAYLOADS = `netdash-payloads-${BUILD}`

const SLOW_MS = 3000
const DAY_MS = 86_400_000
const MAX_PAGES = 100
const MAX_ASSETS = 800

const HASHED = /^\/(?:_next\/static|docs\/_astro|data\/oui)\//
const NEVER = /^\/(?:auth|_vercel)\//

self.addEventListener("install", (event) => {
  self.skipWaiting()
  event.waitUntil(markChecked())
})

self.addEventListener("activate", (event) => event.waitUntil(activate()))

self.addEventListener("fetch", (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (retired || request.method !== "GET" || url.origin !== self.location.origin) return
  // a tool that measures the network asks for no-store and must not be answered from disk
  if (request.cache === "no-store" || request.headers.has("range")) return
  // safari downloads these again for every page
  if (request.destination === "manifest" || url.pathname === "/_vercel/insights/script.js")
    return event.respondWith(fromStore(event, PAYLOADS, url.pathname, () => fetch(request)))
  if (NEVER.test(url.pathname)) return
  if (request.mode === "navigate") event.respondWith(page(event, url.pathname))
  else if (HASHED.test(url.pathname))
    event.respondWith(fromStore(event, ASSETS, url.pathname, () => fetch(request)))
  // the router's page data, which belongs to one build and never changes within it
  else if (url.searchParams.has("_rsc") && url.pathname.endsWith("/index.txt"))
    event.respondWith(payload(event, url.pathname.slice(0, -"index.txt".length)))
})

self.addEventListener("message", (event) => {
  const { type } = event.data ?? {}
  if (type === "opened") event.waitUntil(keepOpened(event).catch(() => {}))
  // someone is about to click a link
  if (type === "expected")
    event.waitUntil(documentOf(event, pageKey(event.data.pathname)).catch(() => {}))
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

const running = new Map()

// a full disk or a damaged profile makes storage fail, and then the network has to answer
async function savedIn(store, key) {
  try {
    return await (await caches.open(store)).match(key, { ignoreVary: true })
  } catch {
    return undefined
  }
}

const save = async (store, key, response) => (await caches.open(store)).put(key, response)

async function fromStore(event, store, key, download) {
  const saved = await savedIn(store, key)
  if (saved) return saved
  // a link pointed at and then clicked asks again before the first answer is stored
  const id = store + key
  if (!running.has(id)) {
    const answer = download()
    running.set(id, answer)
    const stored = answer.then((r) => r.status === 200 && save(store, key, r.clone()))
    event.waitUntil(stored.catch(() => {}).finally(() => running.delete(id)))
  }
  return (await running.get(id)).clone()
}

const keepFiles = (event, paths) =>
  Promise.all(
    [...new Set(paths)]
      .filter((path) => HASHED.test(path))
      .map((path) => fromStore(event, ASSETS, path, () => fetch(path, { cache: "force-cache" })))
  )

// the html of a page in this build
async function documentOf(event, key) {
  const saved = await savedIn(PAGES, key)
  if (saved && (await saved.clone().text()).includes(BUILD)) return saved
  return fromStore(event, PAYLOADS, key, async () => {
    const response = await fetch(key, { cache: "no-cache" })
    if (isPage(response)) event.waitUntil(startFiles(event, response.clone()).catch(() => {}))
    return response
  })
}

// the head names the script a page needs, which then downloads beside the rest of the html and not after it
async function startFiles(event, response) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let head = ""
  for (let done = false; !done && !head.includes("</head>");) {
    const read = await reader.read()
    done = read.done
    head += read.value ?? ""
  }
  await Promise.all([keepFiles(event, assetsIn(head)), reader.cancel()])
}

// the html carries the same data as index.txt and has to be saved anyway, so one request does for both
async function payload(event, key) {
  const response = await documentOf(event, key)
  const data = isPage(response) ? payloadIn(await response.text()) : ""
  if (!data) return fetch(event.request)
  return new Response(data, { headers: { "content-type": "text/plain; charset=utf-8" } })
}

function payloadIn(html) {
  const calls = html.matchAll(/<script>self\.__next_f\.push\((\[[1-9],.*?\])\)<\/script>/gs)
  const parts = [...calls].map(([, call]) => JSON.parse(call))
  return parts.every(([kind]) => kind === 1) ? parts.map(([, text]) => text).join("") : ""
}

// the network first, the saved copy when it fails or is slow
async function page(event, pathname) {
  const key = pageKey(pathname)
  const network = Promise.resolve(event.preloadResponse).then((early) => {
    // offline, firefox answers with an error response where the others reject
    if (early?.type === "error") throw new TypeError("The preload failed")
    return early ?? fetch(event.request)
  })
  const copied = network.then((response) => (isPage(response) ? response.clone() : null))
  event.waitUntil(
    copied
      .then(async (copy) => copy && (await stillPublished()) && save(PAGES, key, copy))
      .catch(() => {})
  )

  const saved = await savedIn(PAGES, key)
  if (!saved) return network.catch(offlinePage)
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_MS, saved))
  return Promise.race([network.then((r) => (r.status >= 500 ? saved : r)), slow]).catch(() => saved)
}

// the browser asked for this page before the worker was there to see it, or a link inside the app opened it
async function keepOpened(event) {
  const { pathname, fromDocument, assets } = event.data
  if (NEVER.test(pathname) || !(await stillPublished())) return
  const key = pageKey(pathname)
  const response = fromDocument
    ? ((await savedIn(PAGES, key)) ?? (await fetch(key, { cache: "force-cache" })))
    : await documentOf(event, key)
  if (!isPage(response)) return
  await save(PAGES, key, response.clone())
  await keepFiles(event, [...assets, ...assetsIn(await response.text())])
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

const markChecked = () => save(PAYLOADS, "/sw.js", new Response(String(Date.now()))).catch(() => {})

// the file is cached for a year, since each build asks for it by a new address, so the day is counted here.
// the read in between comes from the browser's cache, and without it safari downloads the file for every page
async function checkPublished() {
  const checked = await savedIn(PAYLOADS, "/sw.js")
  const recent = checked && Math.abs(Date.now() - Number(await checked.text())) < DAY_MS
  const response = await fetch(self.location.href, {
    cache: recent ? "default" : "no-cache",
  }).catch(() => null)
  if (response?.ok && !recent) await markChecked()
  if (response?.status !== 404 && response?.status !== 410) return true
  retired = true
  await removeCaches(() => true).catch(() => {})
  await self.registration.unregister()
  return false
}

async function offlinePage() {
  const links = (await savedPages().catch(() => []))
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
