import { createSocket } from "node:dgram"
import { once } from "node:events"
import { createServer as createHttp } from "node:http"
import { createServer, type AddressInfo, type Server } from "node:net"
import { afterEach, describe, expect, it, vi } from "vitest"
import { dns } from "@/electron/network/dns"
import { http } from "@/electron/network/http"
import { scan } from "@/electron/network/scan"

// real sockets against servers this file starts on loopback; nothing leaves the machine

vi.mock("electron", () => ({}))
vi.mock("os", async (original) => ({
  ...(await original<typeof import("os")>()),
  networkInterfaces: () => ({ lan: [{ family: "IPv4", address: "192.168.1.20" }] }),
}))
// what windows and the dns servers say about a name, on a device without ipv6
vi.mock("dns/promises", () => {
  const no = async (code: string): Promise<never> => {
    throw Object.assign(new Error(code), { code })
  }
  const codeOf = (host: string) => (host === "broken.example" ? "ESERVFAIL" : "ENOTFOUND")
  return {
    lookup: () => no("ENOTFOUND"),
    Resolver: class {
      resolve4 = (host: string) => no({ "v6.example": "ENODATA" }[host] ?? codeOf(host))
      resolve6 = async (host: string) =>
        host === "v6.example" ? ["2001:db8::1"] : no(codeOf(host))
    },
  }
})

const closers: (() => void)[] = []
afterEach(() => closers.splice(0).forEach((close) => close()))

async function open(server: Server): Promise<number> {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  closers.push(() => server.close())
  return (server.address() as AddressInfo).port
}

const context = () => ({ signal: new AbortController().signal, emit: vi.fn() })

describe("scan", () => {
  it("reports an open port and what the service said first", async () => {
    const port = await open(createServer((socket) => socket.end("220 mail ready\r\n250 more\r\n")))
    const asked = context()
    const result = await scan(
      { host: "127.0.0.1", ports: [port], timeoutMs: 2000, concurrency: 4, banners: true },
      asked
    )
    expect(result).toMatchObject({
      ip: "127.0.0.1",
      ports: [{ port, state: "open", banner: "220 mail ready" }],
    })
    expect(asked.emit).toHaveBeenCalledWith(result.ports[0])
  })
})

describe("a name the system calls unknown", () => {
  it("is only said to have no address when the dns servers say so", async () => {
    const ask = (host: string) =>
      scan({ host, ports: [443], timeoutMs: 100, concurrency: 1, banners: false }, context())
    await expect(ask("v6.example")).rejects.toMatchObject({
      code: "unreachable",
      message: "v6.example has only an IPv6 address, and this device has no IPv6.",
    })
    await expect(ask("nope.example")).rejects.toMatchObject({
      message: "nope.example has no address in DNS (ENOTFOUND).",
    })
    // windows remembers a failed lookup as an unknown name for a few seconds
    await expect(ask("broken.example")).rejects.toMatchObject({
      message: "The DNS lookup for broken.example failed (EAI_AGAIN).",
    })
  })
})

describe("scan of a service that hangs up", () => {
  it("still calls the port open, because it took the connection", async () => {
    const port = await open(createServer((socket) => socket.resetAndDestroy()))
    const { ports } = await scan(
      { host: "127.0.0.1", ports: [port], timeoutMs: 2000, concurrency: 1, banners: true },
      context()
    )
    expect(ports[0].state).toBe("open")
  })
})

describe("http", () => {
  const args = { method: "HEAD", timeoutMs: 3000 } as const

  it("follows redirects one hop at a time and keeps headers as sent", async () => {
    const port = await open(
      createHttp((request, response) => {
        if (request.url === "/") return response.writeHead(302, { Location: "/end" }).end()
        response.writeHead(200, ["X-Mixed-Case", "yes", "set-cookie", "a=1", "set-cookie", "b=2"])
        response.end()
      })
    )
    const url = new URL(`http://127.0.0.1:${port}/`)
    const { hops } = await http({ ...args, url, follow: 5 }, context())
    expect(hops.map((hop) => [hop.status, hop.location])).toEqual([
      [302, "/end"],
      [200, undefined],
    ])
    expect(hops[1].headers.slice(0, 3)).toEqual([
      ["X-Mixed-Case", "yes"],
      ["set-cookie", "a=1"],
      ["set-cookie", "b=2"],
    ])
    expect(hops[1]).toMatchObject({ ip: "127.0.0.1", httpVersion: "1.1" })

    const stay = await http({ ...args, url, follow: 0 }, context())
    expect(stay.hops).toHaveLength(1)
  })

  it("does not lose the headers of an answer whose body never ends", async () => {
    const port = await open(
      createHttp((_request, response) => {
        response.writeHead(200, { "content-type": "text/event-stream" }).write("data: 1\n\n")
      })
    )
    const url = new URL(`http://127.0.0.1:${port}/`)
    const { hops } = await http(
      { url, method: "GET", follow: 0, timeoutMs: 500 },
      { signal: new AbortController().signal, emit: vi.fn() }
    )
    expect(hops[0]).toMatchObject({ status: 200 })
  })

  it("says when the port speaks something else", async () => {
    const port = await open(
      createServer((socket) => socket.on("error", () => {}).write("SSH-2.0-test\r\n"))
    )
    const url = new URL(`http://127.0.0.1:${port}/`)
    await expect(http({ ...args, url, follow: 0 }, context())).rejects.toMatchObject({
      code: "failed",
      message: expect.stringMatching(/does not match the HTTP protocol/),
    })
  })
})

describe("dns", () => {
  // the question back with one address in answer to it
  const answer = (query: Buffer, { truncated = false, code = 0 } = {}) => {
    const end = query.indexOf(0, 12) + 5
    const head = Buffer.from(query.subarray(0, end))
    head[2] = 0x81 | (truncated ? 0x02 : 0)
    head[3] = 0x80 | code
    head.writeUInt16BE(truncated || code ? 0 : 1, 6)
    head.writeUInt32BE(0, 8)
    const record = [0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 192, 0, 2, 7]
    return truncated || code ? head : Buffer.concat([head, Buffer.from(record)])
  }

  async function server(
    reply: (query: Buffer) => Buffer
  ): Promise<{ port: number; seen: number[] }> {
    const seen: number[] = []
    const tcp = createServer((socket) =>
      socket.on("data", (data: Buffer) => {
        const body = answer(data.subarray(2))
        const size = Buffer.alloc(2)
        size.writeUInt16BE(body.length)
        socket.write(Buffer.concat([size, body]))
      })
    )
    const port = await open(tcp)
    const udp = createSocket("udp4")
    udp.on("message", (query, from) => {
      seen.push(query.length)
      udp.send(reply(query), from.port, from.address)
    })
    udp.bind(port, "127.0.0.1")
    await once(udp, "listening")
    closers.push(() => udp.close())
    return { port, seen }
  }

  const ask = (port: number) =>
    dns(
      {
        name: "example.com",
        type: "A",
        server: { host: "127.0.0.1", port },
        tcp: false,
        dnssec: false,
      },
      context()
    )

  it("reads an answer and names the server that gave it", async () => {
    const { port } = await server((query) => answer(query))
    expect(await ask(port)).toMatchObject({
      server: `127.0.0.1:${port}`,
      status: "NOERROR",
      answers: [{ name: "example.com", type: "A", ttl: 60, data: "192.0.2.7" }],
    })
  })

  it("reports a server this device has no route to instead of failing outside the call", async () => {
    // reserved for documentation: no route on an ipv4-only device, silence on any other
    const asked = dns(
      {
        name: "example.com",
        type: "A",
        server: { host: "2001:db8::53", port: 53 },
        tcp: false,
        dnssec: false,
      },
      { signal: AbortSignal.timeout(400) }
    )
    await expect(asked).rejects.toMatchObject({
      code: expect.stringMatching(/^(?:unreachable|cancelled)$/),
    })
  })

  it("asks again over tcp when the answer did not fit", async () => {
    const { port } = await server((query) => answer(query, { truncated: true }))
    expect((await ask(port)).answers).toHaveLength(1)
  })

  it("asks again without edns when an old server refuses it", async () => {
    const { port, seen } = await server((query) =>
      answer(query, { code: query.readUInt16BE(10) > 0 ? 1 : 0 })
    )
    expect((await ask(port)).answers).toHaveLength(1)
    expect(seen[0] - seen[1]).toBe(11)
  })
})
