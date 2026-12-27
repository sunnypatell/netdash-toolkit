import { afterEach, describe, expect, it, vi } from "vitest"
import {
  checkExposure,
  costOf,
  exposureSentence,
  formatPortRanges,
  nextSteps,
  parsePortList,
  placesFor,
  scanFromDevice,
  scanSentence,
  udpOnly,
  type DeviceScan,
  type Exposure,
} from "@/lib/port-probe"

// no socket is opened anywhere in here: fetch and the desktop bridge are both stand-ins

describe("parsePortList", () => {
  it("accepts a flat list", () => {
    expect(parsePortList("80,443, 22").ports).toEqual([22, 80, 443])
  })

  it("accepts ranges, spaced or not", () => {
    expect(parsePortList("8000-8004").ports).toEqual([8000, 8001, 8002, 8003, 8004])
    expect(parsePortList("80,8000 - 8002,443").ports).toEqual([80, 443, 8000, 8001, 8002])
  })

  it("de-duplicates overlapping input", () => {
    expect(parsePortList("80,80,79-81").ports).toEqual([79, 80, 81])
  })

  it("accepts service names and a transport suffix", () => {
    expect(parsePortList("rdp, ssh 443/tcp")).toEqual({ ports: [22, 443, 3389], errors: [] })
  })

  it("knows the two named sets", () => {
    const top = parsePortList("top 100").ports
    expect(top).toHaveLength(100)
    expect(top).toContain(443)
    const risky = parsePortList("risky").ports
    expect(risky).toContain(3389)
    // a tcp scan learns nothing about a udp-only service
    expect(risky).not.toContain(161)
  })

  it("reports what it rejected instead of dropping it silently", () => {
    const parsed = parsePortList("80,0,70000,abc,90-80")
    expect(parsed.ports).toEqual([80])
    expect(parsed.errors).toEqual([
      "0 is out of range. Ports run from 1 to 65535.",
      "70000 is out of range. Ports run from 1 to 65535.",
      "abc is not a port, a range or a known service.",
      "90-80 ends before it starts. Write 80-90.",
    ])
  })

  it("ignores empty segments", () => {
    expect(parsePortList("80,,443,").ports).toEqual([80, 443])
    expect(parsePortList("")).toEqual({ ports: [], errors: [] })
  })
})

describe("formatPortRanges", () => {
  it("folds runs together and says what it left out", () => {
    expect(formatPortRanges([7, 1, 2, 3])).toBe("1-3, 7")
    expect(formatPortRanges([1, 3, 5, 7], 2)).toBe("1, 3 and 2 more ranges")
    expect(formatPortRanges([])).toBe("")
  })
})

type Answer = "open" | "refused" | "silent" | "offline"

const probe = { country: "US", city: "Ashburn", network: "Example", asn: 64500, tags: [] }

// the summary lines globalping's probes print for { packets: 1, timeout: 5 }
function result(answer: Answer) {
  if (answer === "offline") return { status: "offline", rawOutput: "" }
  const open = answer === "open"
  const elapsed = { open: 14, refused: 15, silent: 5012 }[answer]
  return {
    status: "finished",
    rawOutput: `--- host ping statistics ---\n1 packets transmitted, ${open ? 1 : 0} received, ${open ? 0 : 100}% packet loss, time ${elapsed} ms`,
    resolvedAddress: "45.33.32.156",
    resolvedHostname: "host",
    timings: open ? [{ rtt: 14 }] : [],
    stats: {
      min: open ? 14 : null,
      max: open ? 14 : null,
      avg: open ? 14 : null,
      total: 1,
      loss: open ? 0 : 100,
      rcv: open ? 1 : 0,
      drop: open ? 0 : 1,
    },
  }
}

interface World {
  ports?: Record<number, Answer[]>
  dns?: Record<string, string[]>
  // the a lookup gets no usable answer, or neither lookup does
  lost?: boolean | "both"
  shodan?: object | null
  limited?: boolean
}

function serve({ ports = {}, dns = {}, lost, shodan = null, limited = false }: World) {
  const asked: { url: string; body?: { locations: unknown[]; measurementOptions: object } }[] = []
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    asked.push({ url, ...(body ? { body } : {}) })
    if (url.endsWith("/v1/measurements")) {
      if (limited) return reply({ error: { type: "too_many_probes", message: "limit" } }, 429)
      return reply({ id: `m${body.measurementOptions.port}`, probesCount: 1 }, 202)
    }
    const measured = /measurements\/m(\d+)$/.exec(url)
    if (measured) {
      return reply({
        id: `m${measured[1]}`,
        type: "ping",
        status: "finished",
        target: "host",
        results: ports[Number(measured[1])].map((answer) => ({ probe, result: result(answer) })),
      })
    }
    if (url.includes("internetdb.shodan.io")) {
      return shodan ? reply(shodan) : reply({ detail: "No information available" }, 404)
    }
    const { searchParams } = new URL(url)
    const type = searchParams.get("type")
    if (lost === "both" || (lost && type === "A")) return reply({ Status: 2 })
    const values = (dns[searchParams.get("name") ?? ""] ?? []).filter(
      (value) => value.includes(":") === (type === "AAAA" || type === "28")
    )
    return reply({
      Status: 0,
      Answer: values.map((data) => ({
        name: "x",
        type: data.includes(":") ? 28 : 1,
        TTL: 60,
        data,
      })),
    })
  })
  return asked
}

const check = (host: string, ports: number[]) =>
  checkExposure({ host, ports }, new AbortController().signal, () => {})

afterEach(() => vi.unstubAllGlobals())

describe("checkExposure", () => {
  it("tells open, refused and silent apart, and reads shodan's record", async () => {
    const asked = serve({
      ports: { 22: ["open", "open"], 443: ["refused", "refused"], 3389: ["silent", "silent"] },
      shodan: { ip: "45.33.32.156", ports: [22], hostnames: [], cpes: [], tags: [], vulns: [] },
    })
    const answer = await check("45.33.32.156", [22, 443, 3389])
    expect(answer.checks.map(({ port, state }) => [port, state])).toEqual([
      [22, "open"],
      [443, "closed"],
      [3389, "filtered"],
    ])
    expect(answer.checksError).toBeUndefined()
    expect(answer.seen).toMatchObject({ state: "done", record: { ports: [22] } })
    expect(exposureSentence(answer.host, answer.checks)).toEqual({
      lead: "1 of 3 ports is open",
      rest: " on 45.33.32.156: 22. Closed: 443. No answer: 3389.",
    })
    // one connection per place, and no more places than the form said it would spend
    const sent = asked.flatMap(({ body }) => body ?? [])
    expect(sent).toHaveLength(3)
    for (const { locations, measurementOptions } of sent) {
      expect(locations).toHaveLength(placesFor(3).length)
      expect(measurementOptions).toMatchObject({ protocol: "TCP", packets: 1 })
    }
  })

  it("calls a port open when one place gets through, and says the others did not", async () => {
    serve({ ports: { 8443: ["silent", "open", "refused"] } })
    const { checks } = await check("45.33.32.156", [8443])
    expect(checks[0].state).toBe("open")
    expect(exposureSentence("h", checks).rest).toMatch(/1 of 3 places connected, so a firewall/)
  })

  it("does not blame a firewall for a probe that failed", async () => {
    serve({ ports: { 8445: ["open", "offline", "open"] } })
    const { checks } = await check("45.33.32.156", [8445])
    expect(exposureSentence("h", checks).rest).toBe(
      " on h. Both places that could test it connected."
    )
  })

  it("never calls a port closed because a probe failed", async () => {
    serve({ ports: { 8444: ["offline", "offline"] } })
    const { checks } = await check("45.33.32.156", [8444])
    expect(checks[0].state).toBe("unknown")
    expect(exposureSentence("h", checks).lead).toBe("Could not check port 8444")
  })

  it("keeps shodan's half when the probe quota is spent", async () => {
    serve({ limited: true })
    const answer = await check("45.33.32.157", [443])
    expect(answer.checksError).toBeTruthy()
    expect(answer.checks[0]).toMatchObject({ state: "unknown", pending: false })
    expect(answer.seen).toEqual({ state: "done", ip: "45.33.32.157", record: null })
  })

  it.each(["192.168.1.10", "10.0.0.5", "100.64.0.1", "fe80::1", "127.0.0.1"])(
    "sends nothing anywhere for %s",
    async (host) => {
      const asked = serve({})
      const answer = await check(host, [443])
      expect(answer.local).toMatch(/not a public address/)
      expect(asked).toEqual([])
    }
  )

  it.each(["nas.local", "nas.private", "router.home.arpa", "printer"])(
    "keeps the name %s to itself",
    async (host) => {
      const asked = serve({})
      expect((await check(host, [443])).local).toBe(`${host} is a name only your network knows.`)
      expect(asked).toEqual([])
    }
  )

  it("stops at dns when a public name points at a private address", async () => {
    const asked = serve({ dns: { "nas.example.com": ["10.0.0.5"] } })
    const answer = await check("nas.example.com", [443])
    expect(answer.local).toBe(
      "nas.example.com points to 10.0.0.5, which is not a public address (private)."
    )
    expect(asked.filter(({ url }) => /globalping|shodan/.test(url))).toEqual([])
  })

  it("tests over ipv6 only when dns proves there is no ipv4 address", async () => {
    const version = async (host: string, lost: boolean) => {
      const asked = serve({ ports: { 443: ["open"] }, dns: { [host]: ["2606:4700::1111"] }, lost })
      await check(host, [443])
      return asked.flatMap(({ body }) => body ?? []).map((body) => body.measurementOptions)
    }
    expect(await version("v6.example.com", false)).toMatchObject([{ ipVersion: 6 }])
    expect((await version("dual.example.com", true))[0]).not.toHaveProperty("ipVersion")
  })

  it("fails on a name with no address before spending a probe", async () => {
    const asked = serve({})
    await expect(check("nope.example.com", [443])).rejects.toThrow(/has no address/)
    expect(asked.some(({ url }) => url.includes("globalping"))).toBe(false)
  })

  it("lets the probes try a name whose dns lookup failed, and never calls it misspelt", async () => {
    serve({ ports: { 443: ["open", "open", "open"] }, lost: "both" })
    const { checks, seen } = await check("broken.example.com", [443])
    expect(checks[0].state).toBe("open")
    expect(seen).toMatchObject({
      state: "failed",
      error: {
        message: "The DNS lookup for broken.example.com failed, so its address is not known",
      },
    })
  })
})

describe("what a run costs", () => {
  it("asks more places only when few ports are named", () => {
    expect([1, 2, 3, 5].map(costOf)).toEqual([3, 6, 6, 10])
  })
})

describe("nextSteps", () => {
  const answer = (port: number, state: "closed" | "filtered"): Exposure => ({
    host: "198.41.0.4",
    addresses: ["198.41.0.4"],
    checks: [{ port, pending: false, state, views: [], raw: "" }],
    seen: { state: "pending" },
  })

  it("covers the router, the provider and shared addresses for the visitor's own address", () => {
    const steps = nextSteps(answer(443, "filtered"), true).join(" ")
    expect(steps).toMatch(/forward TCP in the router/)
    expect(steps).toMatch(/CGNAT/)
    expect(steps).toMatch(/providers block 443 inbound/)
  })

  it("does not talk about routers for someone else's host", () => {
    expect(nextSteps(answer(443, "filtered"), false).join(" ")).not.toMatch(/router/)
    expect(nextSteps(answer(443, "closed"), false)).toHaveLength(1)
  })

  it("never asks for tcp when the service only speaks udp", () => {
    const own = nextSteps(answer(51820, "filtered"), true).join(" ")
    expect(own).toMatch(/^51820: forward UDP in the router/)
    expect(own).not.toMatch(/TCP/)
    // shared addresses stop udp as well
    expect(own).toMatch(/CGNAT/)
    expect(nextSteps(answer(19132, "closed"), true)).toEqual([
      "19132: forward UDP in the router, allow it in the machine's own firewall, and test with the app itself.",
    ])
    expect(nextSteps(answer(19132, "closed"), false).join(" ")).toMatch(/^19132: allow UDP/)
    expect(exposureSentence("192.0.2.1", answer(51820, "closed").checks).lead).toBe(
      "TCP port 51820 is closed"
    )
  })

  it("does not take a quick failure for proof that the host is up", () => {
    const { rest } = exposureSentence("h", answer(443, "closed").checks)
    expect(rest).toContain("a firewall or a missing route looks the same")
    expect(nextSteps(answer(443, "closed"), true).join(" ")).not.toContain("address answers")
  })

  it("gives tcp advice on the traceroute numbers, where no service is meant to listen", () => {
    for (const port of [33434, 33500, 33523]) {
      expect(nextSteps(answer(port, "filtered"), true)[0]).toContain(`${port}: forward TCP`)
      expect(nextSteps(answer(port, "closed"), true)[0]).toMatch(/start the service/)
      expect(udpOnly([port])).toEqual([expect.stringContaining(`Traceroute on ${port} uses UDP`)])
      expect(exposureSentence("192.0.2.1", answer(port, "closed").checks).lead).toBe(
        `Port ${port} is closed`
      )
    }
  })
})

describe("scanFromDevice", () => {
  function bridge(states: Record<number, "open" | "filtered">) {
    const runs: number[][] = []
    vi.stubGlobal("window", {
      netdash: {
        run(_op: string, { ports }: { ports: number[] }, onEvent: (report: object) => void) {
          runs.push(ports)
          const reports = ports.map((port) => ({ port, state: states[port] ?? "closed", ms: 1 }))
          reports.forEach(onEvent)
          const result = { ip: "192.168.1.10", ports: reports }
          return { done: Promise.resolve({ ok: true, result }), cancel: () => {} }
        },
      },
    })
    return runs
  }

  it("covers a whole range in batches and counts every port once", async () => {
    const runs = bridge({ 22: "open", 8080: "open", 9001: "filtered" })
    const ports = parsePortList("1-10000").ports
    const scan = await scanFromDevice(
      { host: "192.168.1.10", ports },
      new AbortController().signal,
      () => {}
    )
    expect(runs.flat()).toEqual(ports)
    expect(runs.length).toBeGreaterThan(1)
    expect(scan.done).toBe(10_000)
    expect(scan.open.map(({ port }) => port)).toEqual([22, 8080])
    expect(scan.rest.closed).toHaveLength(9997)
    expect(scan.rest.filtered).toEqual([9001])
    expect(scanSentence(scan)).toEqual({
      lead: "2 ports are open",
      rest: " on 192.168.1.10: 22 (SSH) and 8080 (HTTP Alternate). 9,997 refused, 1 gave no answer.",
    })
  })

  // reports arrive only when the test sends them, as a real scan's do
  function slowBridge() {
    let send: (report: object) => void = () => {}
    let end: (outcome: object) => void = () => {}
    vi.stubGlobal("window", {
      netdash: {
        run(_op: string, _args: object, onEvent: (report: object) => void) {
          send = onEvent
          const done = new Promise((resolve) => (end = resolve))
          return { done, cancel: () => end({ ok: false, error: { code: "cancelled" } }) }
        },
      },
    })
    return { send: (report: object) => send(report), end: (outcome: object) => end(outcome) }
  }

  it("shows every result of a burst, soon after it and when stopped", async () => {
    vi.useFakeTimers()
    try {
      const { send } = slowBridge()
      const controller = new AbortController()
      const drawn: DeviceScan[] = []
      const ports = parsePortList("1-2000").ports
      const run = scanFromDevice({ host: "nas", ports }, controller.signal, (scan) =>
        drawn.push(scan)
      ).catch((error: Error) => error.name)

      for (const port of [80, 443, 1443]) send({ port, state: "open", ms: 1 })
      for (let port = 1; port <= 50; port++) send({ port, state: "filtered" })
      expect(drawn.at(-1)?.done).toBe(0)
      vi.advanceTimersByTime(200)
      expect(drawn).toHaveLength(2)
      expect(drawn[1].open.map(({ port }) => port)).toEqual([80, 443, 1443])
      expect(drawn[1].rest.filtered).toHaveLength(50)

      send({ port: 1883, state: "open", ms: 1 })
      send({ port: 51, state: "closed" })
      controller.abort()
      expect(drawn).toHaveLength(3)
      expect(drawn[2]).toMatchObject({ done: 55, total: 2000, rest: { closed: [51] } })
      expect(drawn[2].open.map(({ port }) => port)).toContain(1883)

      send({ port: 52, state: "closed" })
      expect(await run).toBe("AbortError")
      vi.advanceTimersByTime(1000)
      expect(drawn).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps what it found when it fails halfway", async () => {
    const { send, end } = slowBridge()
    const drawn: DeviceScan[] = []
    const run = scanFromDevice(
      { host: "nas", ports: [22, 80] },
      new AbortController().signal,
      (scan) => drawn.push(scan)
    )
    send({ port: 22, state: "open", ms: 0.8636000000115018 })
    end({ ok: false, error: { code: "failed", message: "The network went away." } })
    await expect(run).rejects.toThrow("The network went away.")
    // rounded here, so no export carries the noise of the clock
    expect(drawn.at(-1)?.open).toEqual([{ port: 22, state: "open", ms: 0.9 }])
  })

  it("claims no more about a stopped scan than it saw", () => {
    const upTo = (closed: number, filtered: number, open: number[] = []) => {
      const list = (length: number) => Array.from({ length }, (_, index) => index + 100)
      const { lead, rest } = scanSentence({
        host: "nas",
        ip: null,
        total: 1024,
        done: closed + filtered + open.length,
        open: open.map((port) => ({ port, state: "open" })),
        rest: { closed: list(closed), filtered: list(filtered), unreachable: [] },
      })
      return lead + rest
    }
    expect(upTo(0, 200)).toBe(
      "Nothing answered on nas so far. Stopped after 200 of 1,024 ports. The machine may be off, or a firewall may be dropping the connections."
    )
    expect(upTo(3, 297)).toBe(
      "No open port so far on nas. Stopped after 300 of 1,024 ports. 3 refused, 297 gave no answer."
    )
    expect(upTo(1, 0, [22])).toBe(
      "1 port is open on nas: 22 (SSH). Stopped after 2 of 1,024 ports. 1 refused."
    )
    expect(upTo(0, 1024)).toBe(
      "Nothing answered on nas. It may be off, or a firewall may be dropping all 1,024 ports."
    )
  })
})
