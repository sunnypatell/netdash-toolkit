import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { describe, expect, it, vi } from "vitest"

// public/sw.js run against an in-memory cache storage

const SOURCE = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8")
const ORIGIN = "https://app.test"

class MemoryCache {
  entries = new Map<string, Response>()
  key = (key: string | { url: string }) =>
    new URL(typeof key === "string" ? key : key.url, ORIGIN).href
  match = async (key: string | { url: string }) => this.entries.get(this.key(key))?.clone()
  put = async (key: string, response: Response) => void this.entries.set(this.key(key), response)
  delete = async (key: string | { url: string }) => this.entries.delete(this.key(key))
  keys = async () => [...this.entries.keys()].map((url) => ({ url }))
}

type Handler = (event: Record<string, unknown>) => void

function worker(network: (url: string) => Response | Promise<Response>, build = "one") {
  const stores = new Map<string, MemoryCache>()
  const handlers: Record<string, Handler> = {}
  const unregister = vi.fn()
  const seen: string[] = []
  const modes = new Map<string, string | undefined>()
  const fetchMock = async (input: string | { url: string }, init?: { cache?: string }) => {
    const url = new URL(typeof input === "string" ? input : input.url, ORIGIN).href
    seen.push(url)
    modes.set(url, init?.cache)
    return network(url)
  }
  const storage = { broken: false }
  const works = () => {
    if (storage.broken) throw new Error("UnknownError")
  }
  const caches = {
    open: async (name: string) => {
      works()
      const found = stores.get(name) ?? new MemoryCache()
      stores.set(name, found)
      return found
    },
    keys: async () => {
      works()
      return [...stores.keys()]
    },
    delete: async (name: string) => stores.delete(name),
  }
  const self = {
    location: new URL(`${ORIGIN}/sw.js?v=${build}`),
    registration: { unregister },
    clients: { claim: async () => {} },
    skipWaiting: () => {},
    addEventListener: (type: string, handler: Handler) => (handlers[type] = handler),
  }
  runInNewContext(SOURCE, {
    self,
    caches,
    fetch: fetchMock,
    URL,
    Response,
    TextDecoderStream,
    setTimeout,
  })

  async function send(type: string, event: Record<string, unknown>) {
    const work: unknown[] = []
    let answer: Promise<Response> | undefined
    handlers[type]({
      ...event,
      waitUntil: (task: unknown) => work.push(task),
      respondWith: (response: Promise<Response>) => (answer = response),
    })
    const response = await answer
    for (let i = 0; i < work.length; i++) await work[i]
    return response
  }
  const get = (
    url: string,
    init: { mode?: string; cache?: string; method?: string; destination?: string } = {}
  ) =>
    send("fetch", {
      request: {
        url: new URL(url, ORIGIN).href,
        method: "GET",
        mode: "no-cors",
        cache: "default",
        headers: new Headers(),
        ...init,
      },
    })
  return {
    stores,
    storage,
    seen,
    unregister,
    modes,
    send,
    get,
    visit: (url: string) => get(url, { mode: "navigate" }),
  }
}

const html = (body: string, title = "Page | NetDash Toolkit") =>
  new Response(`<title>${title}</title>${body}`, { headers: { "content-type": "text/html" } })
const down = () => Promise.reject(new TypeError("Failed to fetch"))

describe("service worker", () => {
  it("leaves other sites, writes and uncached measurements to the browser", async () => {
    const w = worker(() => html(""))
    expect(await w.get("https://cloudflare-dns.com/dns-query?name=a.test")).toBeUndefined()
    expect(await w.get("/tools/lookup/", { method: "POST" })).toBeUndefined()
    expect(await w.get("/_next/static/a.js", { cache: "no-store" })).toBeUndefined()
    expect(await w.visit("/auth/action/?oobCode=secret")).toBeUndefined()
    expect(w.stores.size).toBe(0)
  })

  it("stores a page by its path, so nothing typed into a tool is written down", async () => {
    const w = worker(() => html("x"))
    await w.visit("/tools/dns-tools/?domain=private.example")
    const [page] = w.stores.get("netdash-pages-1")!.entries.keys()
    expect(page).toBe(`${ORIGIN}/tools/dns-tools/`)
  })

  it("serves the saved page offline, with or without the trailing slash", async () => {
    let online = true
    const w = worker(() => (online ? html("saved") : down()))
    await w.visit("/tools/dns-tools/")
    online = false
    expect(await (await w.visit("/tools/dns-tools"))!.text()).toContain("saved")
  })

  it("lists what is saved when the page asked for is not", async () => {
    let online = true
    const w = worker(() => (online ? html("x", "Subnet calculator | NetDash Toolkit") : down()))
    await w.visit("/tools/subnet-calculator/")
    online = false
    const response = await w.visit("/tools/lookup/")
    const text = await response!.text()
    expect(response!.status).toBe(503)
    expect(text).toContain('<a href="/tools/subnet-calculator/">Subnet calculator</a>')
  })

  it("prefers a saved page to a server error, and never saves the error", async () => {
    let status = 200
    const w = worker(() =>
      status === 200
        ? html("good")
        : new Response("bad", { status, headers: { "content-type": "text/html" } })
    )
    await w.visit("/")
    status = 502
    expect(await (await w.visit("/"))!.text()).toContain("good")
    expect((await w.visit("/about/"))!.status).toBe(502)
    expect(w.stores.get("netdash-pages-1")!.entries.size).toBe(1)
  })

  it("passes on what the network says when the browser's storage is broken", async () => {
    let status = 200
    const w = worker(
      () => new Response("live", { status, headers: { "content-type": "text/html" } })
    )
    w.storage.broken = true
    await w.send("install", {})
    for (const url of ["/tools/lookup/", "/about/"])
      expect(await (await w.visit(url))!.text()).toBe("live")
    expect(await (await w.get("/_next/static/a.js"))!.text()).toBe("live")
    expect(await (await w.get("/about/index.txt?_rsc=abc"))!.text()).toBe("live")
    status = 502
    expect((await w.visit("/"))!.status).toBe(502)
  })

  it("still removes itself when the browser's storage is broken", async () => {
    const w = worker((url) => (url.includes("/sw.js") ? new Response("", { status: 404 }) : down()))
    w.storage.broken = true
    expect((await w.visit("/"))!.status).toBe(503)
    await w.send("message", { data: { type: "opened", pathname: "/", assets: [] } })
    expect(w.unregister).toHaveBeenCalled()
  })

  it("asks for a hashed file once, whatever deployment query it carries", async () => {
    const w = worker(() => new Response("js"))
    await w.get("/_next/static/chunks/a.js?dpl=1")
    await w.get("/_next/static/chunks/a.js?dpl=2")
    expect(w.seen.filter((url) => url.includes("chunks/a.js"))).toHaveLength(1)
  })

  it("saves a page opened by a link, with the files it needs", async () => {
    const w = worker((url) =>
      url.endsWith("/tools/lookup/")
        ? html(
            '<script src="/_next/static/a.js"></script><script src="/_next/static/old.js" noModule=""></script>'
          )
        : new Response("file")
    )
    await w.send("message", {
      data: {
        type: "opened",
        pathname: "/tools/lookup/",
        assets: ["/_next/static/lazy.js", "/x.png"],
      },
    })
    const files = [...w.stores.get("netdash-assets-1")!.entries.keys()].map(
      (u) => new URL(u).pathname
    )
    expect(files.sort()).toEqual(["/_next/static/a.js", "/_next/static/lazy.js"])
  })

  it("gets a page ready for a click, and answers the click, with one request for its html", async () => {
    const page = html(
      '<head><script src="/_next/static/page.js"></script></head>' +
        "<script>(self.__next_f=self.__next_f||[]).push([0])</script>" +
        '<script>self.__next_f.push([1,"1:\\"one\\"\\n2:[]"])</script>' +
        '<script>self.__next_f.push([1,"\\n3:\\"\\u003c/script\\u003e])\\""])</script>'
    )
    const w = worker((url) => (url.endsWith("/tools/lookup/") ? page.clone() : new Response("js")))
    await w.send("message", { data: { type: "expected", pathname: "/tools/lookup/" } })
    const data = await w.get("/tools/lookup/index.txt?_rsc=abc")
    expect(await data!.text()).toBe('1:"one"\n2:[]\n3:"</script>])"')
    await w.get("/_next/static/page.js")
    await w.send("message", { data: { type: "opened", pathname: "/tools/lookup/", assets: [] } })
    expect(w.seen.filter((url) => !url.includes("/sw.js"))).toEqual([
      `${ORIGIN}/tools/lookup/`,
      `${ORIGIN}/_next/static/page.js`,
    ])
    expect(w.stores.get("netdash-pages-1")!.entries.size).toBe(1)
  })

  it("lets the router have its own file when the html holds no page data", async () => {
    const w = worker((url) => (url.includes(".txt") ? new Response("data") : html("old format")))
    expect(await (await w.get("/tools/lookup/index.txt?_rsc=abc"))!.text()).toBe("data")
  })

  it("drops the page data of the previous build when a new one takes over", async () => {
    const w = worker(() => new Response("x"), "two")
    w.stores.set("netdash-payloads-one", new MemoryCache())
    w.stores.set("someone-elses", new MemoryCache())
    await w.send("activate", {})
    expect(w.stores.has("netdash-payloads-one")).toBe(false)
    expect(w.stores.has("someone-elses")).toBe(true)
  })

  it("removes itself and everything it stored once its file is gone", async () => {
    let published = true
    const network = (url: string) =>
      url.includes("/sw.js") && !published ? new Response("", { status: 404 }) : html("x")
    const w = worker(network)
    published = false
    await w.visit("/")
    expect(w.unregister).toHaveBeenCalled()
    expect([...w.stores.values()].every((store) => store.entries.size === 0)).toBe(true)
    expect(await w.visit("/")).toBeUndefined()
  })

  it("asks the site for its own file once a day, and the browser's cache in between", async () => {
    const askedAfter = async (age: number) => {
      const w = worker(() => html("x"))
      await w.send("install", {})
      const checked = new Response(String(Date.now() - age))
      await w.stores.get("netdash-payloads-one")!.put("/sw.js", checked)
      await w.visit("/")
      return w.modes.get(`${ORIGIN}/sw.js?v=one`)
    }
    expect(await askedAfter(23 * 3_600_000)).toBe("default")
    expect(await askedAfter(25 * 3_600_000)).toBe("no-cache")
    expect(await askedAfter(-48 * 3_600_000), "a clock that was wrong").toBe("no-cache")
  })

  it("asks once per build for what safari otherwise downloads for every page", async () => {
    const w = worker(() => new Response("x"))
    for (let page = 0; page < 3; page++) {
      expect(await w.get("/manifest.webmanifest", { destination: "manifest" })).toBeDefined()
      expect(await w.get("/_vercel/insights/script.js")).toBeDefined()
    }
    expect(w.seen).toHaveLength(2)
    expect(await w.get("/_vercel/insights/view", { method: "POST" })).toBeUndefined()
    expect([...w.stores.keys()], "gone with the next build").toEqual(["netdash-payloads-one"])
  })
})
