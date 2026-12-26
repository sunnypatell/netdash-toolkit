// 802.1q: the id is 12 bits, 0 means "priority tag, no vlan" and 4095 is kept for the switch itself
export const VLAN_ID_MIN = 1
export const VLAN_ID_MAX = 4094

export const isValidVLANId = (id: number): boolean =>
  Number.isInteger(id) && id >= VLAN_ID_MIN && id <= VLAN_ID_MAX

export interface VlanIdList {
  ids: number[]
  // the parts that are not ids, so nobody loses one to a typo
  bad: string[]
}

// "10,20,30-35"
export function readVlanIds(text: string): VlanIdList {
  const ids = new Set<number>()
  const bad: string[] = []
  for (const part of text.split(",").map((item) => item.trim())) {
    if (!part) continue
    const match = /^(\d{1,4})(?:\s*-\s*(\d{1,4}))?$/.exec(part)
    const from = Number(match?.[1])
    const to = match?.[2] === undefined ? from : Number(match[2])
    if (!match || !isValidVLANId(from) || !isValidVLANId(to) || from > to) {
      bad.push(part)
      continue
    }
    for (let id = from; id <= to; id++) ids.add(id)
  }
  return { ids: [...ids].sort((a, b) => a - b), bad }
}

export const parseVLANList = (text: string): number[] => readVlanIds(text).ids

// 30,31,32 becomes 30-32
export function vlanRanges(ids: readonly number[]): string[] {
  const ranges: Array<[from: number, to: number]> = []
  for (const id of [...new Set(ids)].sort((a, b) => a - b)) {
    const last = ranges.at(-1)
    if (last && last[1] === id - 1) last[1] = id
    else ranges.push([id, id])
  }
  return ranges.map(([from, to]) => (from === to ? String(from) : `${from}-${to}`))
}

export const formatVlanIds = (ids: readonly number[]): string => vlanRanges(ids).join(",")
