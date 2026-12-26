import { parseCidrList, type ParsedList } from "@/lib/cidr-list"
import {
  aggregate,
  bigIntToAddress,
  blockSize,
  commonParent,
  formatBlock,
  rangeOf,
  type AddressRange,
  type Block,
  type IpVersion,
} from "@/lib/net/cidr"
import { prefixToNetmask } from "@/lib/network-utils"

export interface OneRoute {
  block: Block
  // addresses it adds that nothing in the list asked for
  extra: bigint
}

export interface Summary {
  list: ParsedList
  blocks: Block[]
  addresses: bigint
  // the single prefix around each family, where that is not already the answer
  single: OneRoute[]
  // blocks listed as they are while others merged: a summary of the same length blocks the route
  untouched: Block[]
}

const rangeKey = ({ version, start, end }: AddressRange) => `${version} ${start} ${end}`

export function summarise(text: string): Summary {
  const list = parseCidrList(text)
  const blocks = aggregate(list.entries.map((entry) => entry.range))
  const sizeOf = (version: IpVersion) =>
    blocks
      .filter((block) => block.version === version)
      .reduce((sum, block) => sum + blockSize(block), 0n)
  const single = ([4, 6] as const).flatMap((version): OneRoute[] => {
    const ranges = list.entries.map((entry) => entry.range).filter((r) => r.version === version)
    const block = commonParent(ranges)
    const extra = block ? blockSize(block) - sizeOf(version) : 0n
    return block && extra > 0n ? [{ block, extra }] : []
  })
  const listed = new Set(list.entries.map(({ range }) => rangeKey(range)))
  const kept = blocks.filter((block) => listed.has(rangeKey(rangeOf(block))))
  const untouched = kept.length < blocks.length ? kept : []
  return { list, blocks, addresses: sizeOf(4) + sizeOf(6), single, untouched }
}

export const ANNOUNCE = ["bgp", "ospf-area", "ospf-external", "eigrp", "static"] as const
export type Announce = (typeof ANNOUNCE)[number]

export const ANNOUNCE_LABELS: Record<Announce, string> = {
  bgp: "BGP aggregate",
  "ospf-area": "OSPF, between areas",
  "ospf-external": "OSPF, redistributed routes",
  eigrp: "EIGRP, on an interface",
  static: "Static route to Null0",
}

// cisco ios, with 65000, 1 and 100 standing in for the reader's own numbers
export function announceConfig(blocks: readonly Block[], kind: Announce): string {
  const four = blocks
    .filter((block) => block.version === 4)
    .map((block) => `${bigIntToAddress(block.base, 4)} ${prefixToNetmask(block.prefix)}`)
  const six = blocks.filter((block) => block.version === 6).map(formatBlock)
  const under = (head: string[], items: string[], row: (item: string) => string): string[] =>
    items.length === 0 ? [] : [...head, ...items.map(row)]

  const rows: Record<Announce, () => string[]> = {
    bgp: () => [
      "router bgp 65000",
      ...under(
        [" address-family ipv4"],
        four,
        (item) => `  aggregate-address ${item} summary-only`
      ),
      ...under([" address-family ipv6"], six, (item) => `  aggregate-address ${item} summary-only`),
    ],
    "ospf-area": () => [
      ...under(["router ospf 1"], four, (item) => ` area 1 range ${item}`),
      ...under(
        ["router ospfv3 1", " address-family ipv6 unicast"],
        six,
        (item) => `  area 1 range ${item}`
      ),
    ],
    "ospf-external": () => [
      ...under(["router ospf 1"], four, (item) => ` summary-address ${item}`),
      ...under(
        ["router ospfv3 1", " address-family ipv6 unicast"],
        six,
        (item) => `  summary-prefix ${item}`
      ),
    ],
    eigrp: () => [
      "interface GigabitEthernet0/1",
      ...four.map((item) => ` ip summary-address eigrp 100 ${item}`),
      ...six.map((item) => ` ipv6 summary-address eigrp 100 ${item}`),
    ],
    static: () => [
      ...four.map((item) => `ip route ${item} Null0 254`),
      ...six.map((item) => `ipv6 route ${item} Null0 254`),
    ],
  }
  return blocks.length === 0 ? "" : `${rows[kind]().join("\n")}\n`
}
