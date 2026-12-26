import type { EventEmitter } from "node:events"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DesktopOp } from "@/types/desktop"

// ipc and spawn replaced: proves who may call, what would have been started, and that it stops

interface Child extends EventEmitter {
  stdout: EventEmitter
  killed: boolean
}

interface Spawned {
  command: string
  args: string[]
  options: Record<string, unknown>
  child: Child
}

type Handler = (event: unknown, ...args: unknown[]) => unknown

const state = vi.hoisted(() => ({
  handlers: new Map<string, unknown>(),
  spawned: [] as unknown[],
  // what each started tool prints; null leaves it running
  output: null as string | null,
}))

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: unknown) => state.handlers.set(channel, handler),
    on: (channel: string, handler: unknown) => state.handlers.set(channel, handler),
  },
}))

vi.mock("child_process", async () => {
  const { EventEmitter: Emitter } = await import("node:events")
  const stream = () => Object.assign(new Emitter(), { setEncoding: () => {} })
  return {
    spawn: (command: string, args: string[], options: Record<string, unknown>) => {
      const child = Object.assign(new Emitter(), {
        stdout: stream(),
        stderr: stream(),
        killed: false,
        kill() {
          child.killed = true
          return true
        },
      })
      state.spawned.push({ command, args, options, child })
      const { output } = state
      if (output !== null) {
        queueMicrotask(() => {
          child.stdout.emit("data", output)
          child.emit("close", 0)
        })
      }
      return child
    },
  }
})

vi.mock("fs", async (original) => ({
  ...(await original<typeof import("fs")>()),
  existsSync: () => true,
}))

const { registerNetwork, shutdownNetwork } = await import("@/electron/network/ipc")
const { CHANNELS } = await import("@/electron/channels")
const { EventEmitter: Emitter } = await import("node:events")

const { platform } = process
const spawned = state.spawned as Spawned[]
const REPLY = "64 bytes from 192.0.2.1: icmp_seq=1 ttl=57 time=12.5 ms\n"

function page(id: number) {
  const sent: unknown[][] = []
  return Object.assign(new Emitter(), {
    id,
    sent,
    isDestroyed: () => false,
    send: (...message: unknown[]) => sent.push(message),
  })
}

const mine = page(1)
const other = page(2)
const stranger = page(3)

const call = (sender: unknown, channel: string, ...args: unknown[]) =>
  (state.handlers.get(channel) as Handler)({ sender }, ...args)

const run = (op: unknown, args: unknown, id: unknown = "run-1", sender: unknown = mine) =>
  Promise.resolve(call(sender, CHANNELS.run, id, op, args))

const failure = (code: string) => ({ ok: false, error: expect.objectContaining({ code }) })

const started = (count: number) => vi.waitFor(() => expect(spawned).toHaveLength(count))

beforeEach(() => {
  Object.defineProperty(process, "platform", { value: "linux" })
  spawned.length = 0
  mine.sent.length = 0
  state.output = null
  registerNetwork(({ sender }) => (sender as unknown) !== stranger)
})

afterEach(() => {
  shutdownNetwork()
  Object.defineProperty(process, "platform", { value: platform })
})

describe("who may call", () => {
  it("refuses a page that is not the app's", () => {
    expect(() => call(stranger, CHANNELS.run, "run-1", "ping", { host: "192.0.2.1" })).toThrow(
      /may not use/
    )
    expect(spawned).toHaveLength(0)
  })

  it("lets one window stop only its own work", async () => {
    const done = run("ping", { host: "192.0.2.1", count: 1 })
    await started(1)
    call(other, CHANNELS.cancel, "run-1")
    call(stranger, CHANNELS.cancel, "run-1")
    expect(spawned[0].child.killed).toBe(false)
    call(mine, CHANNELS.cancel, "run-1")
    expect(await done).toEqual(failure("cancelled"))
    expect(spawned[0].child.killed).toBe(true)
  })
})

describe("what may be asked", () => {
  it.each(["nope", "constructor", "toString", "__proto__", "", 1, null, ["ping"]])(
    "has no operation %j",
    async (op) => expect(await run(op, {})).toEqual(failure("invalid"))
  )

  it.each([null, undefined, "192.0.2.1", ["192.0.2.1"]])("refuses %j as arguments", async (args) =>
    expect(await run("ping", args)).toEqual(failure("invalid"))
  )

  it.each(["", "a b", "x".repeat(65), 7, undefined])("refuses the run id %j", async (id) =>
    expect(await run("interfaces", {}, id ?? null)).toEqual(failure("invalid"))
  )

  const HOST_OPS: [DesktopOp, Record<string, unknown>][] = [
    ["ping", {}],
    ["trace", {}],
    ["mtu", {}],
    ["scan", { ports: [80] }],
    ["tls", {}],
  ]
  it.each(HOST_OPS)("starts nothing for a hostile host in %s", async (op, rest) => {
    for (const host of ["-c", "a;id", "$(id)", "a\nb", "", undefined, { host: "a" }]) {
      expect(await run(op, { ...rest, host }), String(host)).toEqual(failure("invalid"))
    }
    expect(spawned).toHaveLength(0)
  })

  it.each([
    ["ping", { host: "192.0.2.1", count: "4" }],
    ["ping", { host: "192.0.2.1", count: Number.NaN }],
    ["ping", { host: "192.0.2.1", family: 5 }],
    ["scan", { host: "192.0.2.1", ports: [] }],
    ["scan", { host: "192.0.2.1", ports: [80], banners: "yes" }],
    ["dns", { name: "example.com", type: "NOPE" }],
    ["dns", { name: "example.com", type: "constructor" }],
    ["dns", { name: "example.com", type: "A", server: "-x" }],
    ["dnsTrace", { name: "", type: "A" }],
    ["http", { url: "file:///etc/hosts" }],
    ["http", { url: "https://192.0.2.1/", method: "POST" }],
    ["tls", { host: "192.0.2.1", port: 70000 }],
    ["tls", { host: "192.0.2.1", servername: "a\r\nb" }],
    ["tls", { host: "192.0.2.1", starttls: "toString" }],
    ["whois", { query: "example.com\r\nother" }],
  ])("refuses %s with %j", async (op, args) => {
    expect(await run(op, args)).toEqual(failure("invalid"))
  })
})

describe("what gets started", () => {
  it("runs a known binary with separate arguments and no shell", async () => {
    state.output = REPLY
    const outcome = await run("ping", { host: "192.0.2.1", count: 1 })
    expect(outcome).toEqual({
      ok: true,
      result: {
        ip: "192.0.2.1",
        sent: 1,
        received: 1,
        replies: [{ seq: 1, ms: 12.5, ttl: 57 }],
      },
    })
    const [{ command, args, options }] = spawned
    expect(command).toBe("/sbin/ping")
    expect(args.at(-1)).toBe("192.0.2.1")
    expect(options.shell).toBeUndefined()
    expect(options.env).toMatchObject({ LC_ALL: "C" })
  })

  it("tells the page about each reply as it arrives", async () => {
    state.output = REPLY
    await run("ping", { host: "192.0.2.1", count: 1 }, "run-7")
    expect(mine.sent).toEqual([[CHANNELS.event, "run-7", { seq: 1, ms: 12.5, ttl: 57 }]])
  })

  it("refuses a second run under the same id", async () => {
    const first = run("ping", { host: "192.0.2.1", count: 1 })
    await started(1)
    expect(await run("ping", { host: "192.0.2.1" })).toEqual(failure("invalid"))
    call(mine, CHANNELS.cancel, "run-1")
    await first
  })

  it("stops everything when the page goes somewhere else, but not for an in-page move", async () => {
    const done = run("ping", { host: "192.0.2.1", count: 1 })
    await started(1)
    mine.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true })
    expect(spawned[0].child.killed).toBe(false)
    mine.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false })
    expect(await done).toEqual(failure("cancelled"))
    expect(spawned[0].child.killed).toBe(true)
  })

  it("leaves nothing running on quit", async () => {
    const done = run("trace", { host: "192.0.2.1", maxHops: 5 })
    await started(5)
    shutdownNetwork()
    expect(await done).toEqual(failure("cancelled"))
    expect(spawned.every(({ child }) => child.killed)).toBe(true)
  })
})
