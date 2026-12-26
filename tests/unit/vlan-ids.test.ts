import { describe, expect, it } from "vitest"
import {
  VLAN_ID_MAX,
  VLAN_ID_MIN,
  formatVlanIds,
  isValidVLANId,
  parseVLANList,
  readVlanIds,
} from "@/lib/vlan-utils"

describe("vlan ids (ieee 802.1q)", () => {
  it("accepts 1 through 4094 and nothing outside it", () => {
    expect([VLAN_ID_MIN, VLAN_ID_MAX]).toEqual([1, 4094])
    for (const id of [1, 2, 1002, 4094]) expect(isValidVLANId(id)).toBe(true)
    for (const id of [-1, 0, 4095, 4096, 65535]) expect(isValidVLANId(id)).toBe(false)
  })

  it("rejects a non-integer rather than rounding it", () => {
    for (const id of [20.7, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isValidVLANId(id)).toBe(false)
    }
  })
})

describe("vlan lists", () => {
  it("expands ranges, sorts and removes repeats", () => {
    expect(parseVLANList("30, 10,20-22,21")).toEqual([10, 20, 21, 22, 30])
  })

  it("hands back every part it could not read", () => {
    expect(readVlanIds("10,abc,5000,30-20,20x,0")).toEqual({
      ids: [10],
      bad: ["abc", "5000", "30-20", "20x", "0"],
    })
  })

  it("refuses a huge range instead of walking it", () => {
    expect(readVlanIds("1-1000000000")).toEqual({ ids: [], bad: ["1-1000000000"] })
  })

  it("writes neighbours as a range", () => {
    expect(formatVlanIds([30, 10, 31, 32, 40])).toBe("10,30-32,40")
    expect(formatVlanIds([])).toBe("")
  })
})
