import type { DesktopOps, ListeningPort, NetworkAddress } from "@/types/desktop"

type Settings = DesktopOps["interfaces"]["result"]

export interface AddressRow extends NetworkAddress {
  name: string
  mac: string
}

const USEFULNESS: NetworkAddress["scope"][] = ["global", "private", "link-local", "loopback"]

// the addresses other machines use come first
export function addressRows({ interfaces }: Settings): AddressRow[] {
  return interfaces
    .flatMap(({ name, mac, addresses }) => addresses.map((entry) => ({ ...entry, name, mac })))
    .sort(
      (a, b) => USEFULNESS.indexOf(a.scope) - USEFULNESS.indexOf(b.scope) || a.family - b.family
    )
}

export function machineSentence(settings: Settings): string {
  const { exit } = settings
  if (exit) {
    const here = `This machine is ${exit.address}${exit.interface ? ` on ${exit.interface}` : ""}`
    return exit.gateway
      ? `${here} and reaches the internet through ${exit.gateway}.`
      : `${here}, and internet traffic goes straight into that link, as with a VPN.`
  }
  const main = addressRows(settings).find(({ scope }) => ["global", "private"].includes(scope))
  if (!main) return "No interface has an address, so this machine is not on a network."
  const here = `This machine is ${main.address} on ${main.name}`
  return exit === null ? `${here}, with no route to the internet.` : `${here}.`
}

const LOOPBACK = /^(?:127\.|::1$|::ffff:127\.)/
const ANY = /^(?:\*|0\.0\.0\.0|::)$/

export const onlyHere = ({ address }: ListeningPort): boolean => LOOPBACK.test(address)

export interface PortRow {
  key: string
  port: number
  protocol: ListeningPort["protocol"]
  addresses: string[]
  process: string
  pid?: number
}

// one program on one port is one row, however many addresses it bound
export function portRows(ports: readonly ListeningPort[]): PortRow[] {
  const rows = new Map<string, PortRow>()
  for (const { port, protocol, address, process = "", pid } of ports) {
    const key = `${port} ${protocol} ${pid ?? ""}`
    const row = rows.get(key)
    if (row) row.addresses.push(address)
    else rows.set(key, { key, port, protocol, addresses: [address], process, pid })
  }
  return [...rows.values()]
}

const list = new Intl.ListFormat("en", { type: "conjunction" })

export function whoCanReach(addresses: readonly string[]): string {
  if (addresses.some((address) => ANY.test(address))) return "Any network this machine is on"
  const outside = addresses
    .filter((address) => !LOOPBACK.test(address))
    .map((address) => address.replace(/%.*$/, ""))
  if (outside.length === 0) return "This machine only"
  return `The ${outside.length === 1 ? "network" : "networks"} of ${list.format(outside)}`
}
