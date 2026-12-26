import { createSocket } from "dgram"
import { readFile, readdir, readlink } from "fs/promises"
import { isIP } from "net"
import { networkInterfaces } from "os"
import type { DesktopOps, ListeningPort, Neighbour, NetworkInterface } from "@/types/desktop"
import { scopeOf } from "./address"
import { systemServers } from "./dns"
import { Failure } from "./failure"
import {
  readBsdArp,
  readBsdNdp,
  readBsdRouters,
  readIpNeighbours,
  readIpRouters,
  readLsof,
  readNetstat,
  readProcArp,
  readProcRouters,
  readProcSockets,
  readTasklist,
  readWindowsArp,
  readWindowsNdp,
  readWindowsRouters,
  tidyPorts,
  type Router,
} from "./local-output"
import { stateOf } from "./scan"
import { runTool, type Tool } from "./system"

interface Context {
  signal: AbortSignal
}

const output = async (tool: Tool, args: string[], signal: AbortSignal) =>
  (await runTool(tool, args, { signal, timeoutMs: 10_000 })).stdout

// null instead of an error: these are the optional halves of an answer
async function optional<T>(work: Promise<T>, signal: AbortSignal): Promise<T | null> {
  try {
    return await work
  } catch (error) {
    if (signal.aborted) throw error
    return null
  }
}

async function defaultRouters(signal: AbortSignal): Promise<Router[]> {
  if (process.platform === "win32") {
    const v4 = readWindowsRouters(await output("route", ["print", "-4", "0.0.0.0"], signal))
    if (v4.length > 0) return v4
    return readWindowsRouters(await output("route", ["print", "-6", "::/0"], signal))
  }
  if (process.platform === "darwin") {
    return readBsdRouters(await output("route", ["-n", "get", "default"], signal))
  }
  const v4 = readProcRouters(await readFile("/proc/net/route", "utf8"))
  if (v4.length > 0) return v4
  return readIpRouters(await output("ip", ["-6", "route", "show", "default"], signal))
}

const addressNames = () =>
  new Map(
    Object.entries(networkInterfaces()).flatMap(([name, entries]) =>
      (entries ?? []).map((entry): [string, string] => [entry.address, name])
    )
  )

// connecting a datagram socket sends nothing, but the system has to pick the address it leaves from
const leavesFrom = (type: "udp4" | "udp6", to: string) =>
  new Promise<string | null | undefined>((resolve) => {
    const socket = createSocket(type)
    const finish = (address: string | null | undefined) => {
      resolve(address)
      socket.close()
    }
    socket.on("error", (error) => finish(stateOf(error) === "unreachable" ? null : undefined))
    socket.on("connect", () => finish(socket.address().address))
    socket.connect(53, to)
  })

// a vpn takes the traffic without touching the default route, so the table alone would mislead
export async function wayOut(
  routers: readonly Router[],
  ask = leavesFrom
): Promise<DesktopOps["interfaces"]["result"]["exit"]> {
  const asked = [await ask("udp4", "1.1.1.1")]
  if (!asked[0]) asked.push(await ask("udp6", "2606:4700:4700::1111"))
  const address = asked.find(Boolean)
  if (!address) return asked.includes(undefined) ? undefined : null
  const on = addressNames().get(address)
  const router = routers.find(
    ({ gateway, on: link }) =>
      isIP(gateway.replace(/%.*$/, "")) === isIP(address) &&
      (link === undefined || link === address || link === on)
  )
  return {
    address,
    ...(on ? { interface: on } : {}),
    ...(router ? { gateway: router.gateway } : {}),
  }
}

export async function interfaces(
  _args: Record<string, never>,
  { signal }: Context
): Promise<DesktopOps["interfaces"]["result"]> {
  const list = Object.entries(networkInterfaces()).flatMap(([name, entries]): NetworkInterface[] =>
    entries?.length
      ? [
          {
            name,
            mac: entries[0].mac,
            internal: entries[0].internal,
            addresses: entries.map((entry) => ({
              address: entry.address,
              prefix: Number(entry.cidr?.split("/")[1] ?? 0),
              family: entry.family === "IPv4" ? 4 : 6,
              scope: scopeOf(entry.address),
            })),
          },
        ]
      : []
  )
  const routers = (await optional(defaultRouters(signal), signal)) ?? []
  const exit = await wayOut(routers)
  return {
    interfaces: list,
    dnsServers: systemServers(),
    ...(routers[0] ? { gateway: routers[0].gateway } : {}),
    ...(exit === undefined ? {} : { exit }),
  }
}

export async function neighbours(
  _args: Record<string, never>,
  { signal }: Context
): Promise<DesktopOps["neighbours"]["result"]> {
  const names = addressNames()
  const sources: Promise<Neighbour[]>[] =
    process.platform === "win32"
      ? [
          output("arp", ["-a"], signal).then((text) => readWindowsArp(text, names)),
          output("netsh", ["interface", "ipv6", "show", "neighbors"], signal).then(readWindowsNdp),
        ]
      : process.platform === "darwin"
        ? [
            output("arp", ["-an"], signal).then(readBsdArp),
            output("ndp", ["-an"], signal).then(readBsdNdp),
          ]
        : [
            readFile("/proc/net/arp", "utf8").then(readProcArp),
            output("ip", ["-6", "neigh", "show"], signal).then(readIpNeighbours),
          ]
  const [v4, v6] = await Promise.all(sources.map((source) => optional(source, signal)))
  // an unreadable table is not an empty one
  if (!v4 && !v6) {
    throw new Failure("failed", "The system did not let NetDash read its neighbour table.")
  }
  return { entries: [...(v4 ?? []), ...(v6 ?? [])] }
}

// only processes this account owns can be read without root; the rest keep an empty name
async function linuxOwners(): Promise<Map<string, { pid: number; process: string }>> {
  const owners = new Map<string, { pid: number; process: string }>()
  const pids = (await readdir("/proc")).filter((entry) => /^\d+$/.test(entry))
  await Promise.all(
    pids.map(async (pid) => {
      const handles = await readdir(`/proc/${pid}/fd`).catch(() => [])
      if (handles.length === 0) return
      const name = (await readFile(`/proc/${pid}/comm`, "utf8").catch(() => "")).trim()
      for (const handle of handles) {
        const target = await readlink(`/proc/${pid}/fd/${handle}`).catch(() => "")
        const inode = /^socket:\[(\d+)\]$/.exec(target)?.[1]
        if (inode) owners.set(inode, { pid: Number(pid), process: name })
      }
    })
  )
  return owners
}

async function linuxPorts(): Promise<ListeningPort[]> {
  const table = (file: string, protocol: "tcp" | "udp") =>
    readFile(`/proc/net/${file}`, "utf8").then(
      (text) => readProcSockets(text, protocol),
      () => null
    )
  const tables = await Promise.all([
    table("tcp", "tcp"),
    table("tcp6", "tcp"),
    table("udp", "udp"),
    table("udp6", "udp"),
  ])
  if (tables.every((entry) => entry === null)) {
    throw new Failure("denied", "The system did not let NetDash read its open sockets.")
  }
  const owners = await linuxOwners()
  return tables
    .flatMap((entry) => entry ?? [])
    .map(({ inode, ...port }) => ({ ...port, ...owners.get(inode) }))
}

export async function listening(
  _args: Record<string, never>,
  { signal }: Context
): Promise<DesktopOps["listening"]["result"]> {
  if (process.platform === "linux") return { ports: tidyPorts(await linuxPorts()) }
  if (process.platform === "darwin") {
    const args = ["-nP", "-iTCP", "-sTCP:LISTEN", "-iUDP", "-FpcPn"]
    return { ports: tidyPorts(readLsof(await output("lsof", args, signal))) }
  }
  const [sockets, tasks] = await Promise.all([
    output("netstat", ["-ano"], signal),
    optional(output("tasklist", ["/fo", "csv", "/nh"], signal), signal),
  ])
  const names = readTasklist(tasks ?? "")
  return {
    ports: tidyPorts(
      readNetstat(sockets).map((port) => {
        const name = names.get(port.pid ?? 0)
        return name ? { ...port, process: name } : port
      })
    ),
  }
}
