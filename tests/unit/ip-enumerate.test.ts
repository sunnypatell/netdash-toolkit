import { describe, expect, it } from "vitest"
import {
  EVERYTHING,
  buildListFile,
  fillLine,
  hasEnds,
  pageOf,
  parseNumbers,
  prefixesFor,
  readRanges,
  repeats,
  selectAddresses,
  type ListOptions,
} from "@/lib/ip-enumerate"
import { writeList } from "@/lib/list-format"
import { bigIntToAddress, formatBlock } from "@/lib/net/cidr"

const HOSTS: ListOptions = { ...EVERYTHING, includeNetwork: false, includeBroadcast: false }

const entriesOf = (text: string) => {
  const { entries, problems } = readRanges(text)
  expect(problems, text).toEqual([])
  return entries
}

function list(text: string, options: Partial<ListOptions> = {}, limit = 5000): string[] {
  const selection = selectAddresses(entriesOf(text), { ...HOSTS, ...options })
  return Array.from({ length: Math.min(limit, Number(selection.count)) }, (_, index) => {
    const { value, version } = selection.at(BigInt(index))
    return bigIntToAddress(value, version)
  })
}

const countOf = (text: string, options: Partial<ListOptions> = {}) =>
  selectAddresses(entriesOf(text), { ...HOSTS, ...options }).count

describe("what people paste", () => {
  it("counts what it left out or widened, over every line", () => {
    const read = readRanges(
      "ip route 10.9.0.0 255.255.0.0 192.0.2.1\npermit ip 10.0.1.5 0.0.0.255 any\n10.0.2-3.1"
    )
    expect(read).toMatchObject({ problems: [], hostBits: 1, anyLines: 1, asides: 1 })
    expect(read.entries).toHaveLength(3)
  })

  it.each([
    ["192.168.1.200/24", 254n, "192.168.1.1"],
    ["10.0.0.0 255.255.252.0", 1022n, "10.0.0.1"],
    ["10.0.0.5 - 10.0.0.9", 5n, "10.0.0.5"],
    ["10.0.0.5-10.0.0.9", 5n, "10.0.0.5"],
    ["10.0.0.5 to 10.0.0.9", 5n, "10.0.0.5"],
    ["10.0.0.5-9", 5n, "10.0.0.5"],
    ["10.0.0.5 to 9", 5n, "10.0.0.5"],
    ["10.0.0.5 ~ 10.0.0.9", 5n, "10.0.0.5"],
    ["10.0.*.*", 65534n, "10.0.0.1"],
    ["10.0.*", 65534n, "10.0.0.1"],
    ["10[.]0[.]0[.]0/30", 2n, "10.0.0.1"],
    ["2001:db8::/126", 4n, "2001:db8::"],
    ["2001:db8::a-2001:db8::f", 6n, "2001:db8::a"],
  ])("%s", (text, count, first) => {
    expect(countOf(text)).toBe(count)
    expect(list(text)[0]).toBe(first)
  })

  it("walks each octet of a pattern on its own", () => {
    expect(list("10.0.1-2.1,10.0.0.254-255")).toEqual([
      "10.0.1.1",
      "10.0.2.1",
      "10.0.0.254",
      "10.0.0.255",
    ])
    expect(countOf("10.1-3.*.1")).toBe(768n)
    expect(list("10.1-3.*.1").at(-1)).toBe("10.3.255.1")
  })

  it("joins several entries in the order they were written", () => {
    expect(list("10.0.1.0/30\n10.0.0.0/30")).toEqual([
      "10.0.1.1",
      "10.0.1.2",
      "10.0.0.1",
      "10.0.0.2",
    ])
    expect(repeats(entriesOf("10.0.0.0/24 10.0.0.128/25"))).toBe(1)
    expect(repeats(entriesOf("10.0.0.0/25 10.0.0.128/25"))).toBe(0)
  })

  it.each(["192.168.1.0/33", "not-an-ip/24", "192.168.1.256/24", "10.0.0.9-5", "10.0.300.*"])(
    "refuses %s with a reason",
    (text) => {
      const { entries, problems } = readRanges(text)
      expect(entries).toEqual([])
      expect(problems[0].reason.length).toBeGreaterThan(10)
    }
  )
})

describe("network and broadcast addresses", () => {
  it("leaves both out of a /28 and puts either back", () => {
    expect(list("192.168.1.0/28")).toHaveLength(14)
    expect(list("192.168.1.0/28", { includeNetwork: true })[0]).toBe("192.168.1.0")
    expect(list("192.168.1.0/28", { includeBroadcast: true }).at(-1)).toBe("192.168.1.15")
  })

  it("has none to leave out of a /31, a /32, a range or ipv6", () => {
    // rfc 3021: both ends of a /31 are usable
    expect(list("192.0.2.10/31")).toEqual(["192.0.2.10", "192.0.2.11"])
    expect(list("203.0.113.7/32")).toEqual(["203.0.113.7"])
    expect(list("10.0.0.0-10.0.0.2")).toEqual(["10.0.0.0", "10.0.0.1", "10.0.0.2"])
    for (const text of ["192.0.2.10/31", "10.0.0.0-10.0.0.2", "2001:db8::/126"])
      expect(hasEnds(entriesOf(text)[0]), text).toBe(false)
  })

  it("lists both ends of a range, also of one that is a whole prefix", () => {
    expect(countOf("10.0.0.0-10.0.0.255")).toBe(256n)
    expect(list("192.0.2.100-103")).toHaveLength(4)
    expect(countOf("10.0.0-3.*")).toBe(1024n)
    expect(countOf("10.0.0.*")).toBe(254n)
  })

  it("takes a star on its own for a bullet, and leaves comments alone", () => {
    expect(list("* 10.0.0.5\n* 10.0.0.6\n# not 10.0.9.*")).toEqual(["10.0.0.5", "10.0.0.6"])
    expect(list("10.0.0.5 # was 10.0.9.*\n10.0.0.6 ! 10.0.1-3.1")).toEqual(["10.0.0.5", "10.0.0.6"])
  })

  it("does not list what a line leaves out without a word", () => {
    const { entries, problems } = readRanges("10.0.1.*, !10.0.1.5")
    expect(entries).toHaveLength(1)
    expect(problems).toMatchObject([{ text: "!10.0.1.5" }])
  })

  it("reads a routing table as one piece, for the length its heading gives", () => {
    const table = "172.16.0.0/30 is subnetted, 1 subnets\nC 172.16.1.0 is directly connected, Gi0/0"
    expect(readRanges(table).entries.map(({ block }) => block && formatBlock(block))).toEqual([
      "172.16.1.0/30",
    ])
  })

  it("survives both edges of the address space", () => {
    expect(list("255.255.255.252/30", { includeBroadcast: true })).toEqual([
      "255.255.255.253",
      "255.255.255.254",
      "255.255.255.255",
    ])
    expect(countOf("0.0.0.0/0")).toBe(4294967294n)
    expect(list("0.0.0.0/0", {}, 2)).toEqual(["0.0.0.1", "0.0.0.2"])
    expect(list("0.0.0.0/0", { descending: true }, 2)).toEqual([
      "255.255.255.254",
      "255.255.255.253",
    ])
    expect(countOf("::/0")).toBe(1n << 128n)
  })
})

describe("filters", () => {
  it("agrees with walking the whole range", () => {
    const texts = ["10.0.0.0/22", "10.0.0.7-10.0.2.200", "10.0.1-3.5-90", "0.0.0.0/23"]
    const wanted = [
      { lastOctets: [1, 2, 3, 254] },
      { lastOctets: [0, 255] },
      { lastOctets: [100], every: 2 },
      { every: 7 },
      { every: 7, descending: true },
    ]
    for (const text of texts) {
      for (const filter of wanted) {
        const { lastOctets = null, every = 1, descending = false } = filter as Partial<ListOptions>
        const all = list(text).filter(
          (ip) => !lastOctets || lastOctets.includes(Number(ip.split(".")[3]))
        )
        const slow = all.filter((_, index) => index % every === 0)
        if (descending) slow.reverse()
        expect(list(text, filter), `${text} ${JSON.stringify(filter)}`).toEqual(slow)
      }
    }
  })

  it("answers for a /8 without walking it", () => {
    expect(countOf("10.0.0.0/8", { lastOctets: [1] })).toBe(65536n)
    expect(list("10.0.0.0/8", { lastOctets: [1], descending: true }, 1)).toEqual(["10.255.255.1"])
  })

  it("reads lists of numbers strictly", () => {
    expect(parseNumbers("1-3, 254 10", 0, 255)).toEqual([1, 2, 3, 10, 254])
    expect(parseNumbers("1 - 3", 0, 255)).toEqual([1, 2, 3])
    for (const text of ["", "3-1", "256", "1-", "a", "1.5"])
      expect(parseNumbers(text, 0, 255), text).toBeNull()
  })
})

describe("output", () => {
  it("fills in a line", () => {
    const [address] = [selectAddresses(entriesOf("10.0.0.0/24"), HOSTS).at(4n)]
    expect(fillLine("{ip}", address, 4n)).toBe("10.0.0.5")
    expect(fillLine("host-{n} {ip}/{prefix} {ptr} {other}", address, 4n)).toBe(
      "host-5 10.0.0.5/24 5.0.0.10.in-addr.arpa {other}"
    )
    // a range has no prefix of its own, so each address is a host
    const single = selectAddresses(entriesOf("10.0.0.1-10.0.0.9"), HOSTS).at(0n)
    expect(fillLine("{ip}/{prefix}", single, 0n)).toBe("10.0.0.1/32")
  })

  it("writes each format as the tool that reads it expects", () => {
    expect(writeList(["10.0.0.1", "10.0.0.2"], "lines")).toBe("10.0.0.1\n10.0.0.2\n")
    expect(writeList(["10.0.0.1", "10.0.0.2"], "comma")).toBe("10.0.0.1,10.0.0.2\n")
    expect(JSON.parse(writeList(["10.0.0.1", 'a"b'], "json"))).toEqual(["10.0.0.1", 'a"b'])
    expect(writeList(["10.0.0.1", "it's"], "powershell")).toBe("@(\n  '10.0.0.1',\n  'it''s'\n)\n")
    expect(writeList([], "json")).toBe("")
  })

  it("puts every address in the file, not the page on screen", async () => {
    const selection = selectAddresses(entriesOf("10.0.0.0/17"), HOSTS)
    expect(pageOf(selection, 0n, "{ip}")).toHaveLength(256)
    expect(pageOf(selection, 127n, "{ip}")).toHaveLength(254)

    const progress: number[] = []
    const options = { line: "{ip}", signal: new AbortController().signal }
    const file = await buildListFile(selection, {
      ...options,
      format: "json",
      onProgress: (done) => progress.push(done),
    })
    const addresses: string[] = JSON.parse(await file.text())
    expect(addresses).toHaveLength(32766)
    expect(new Set(addresses).size).toBe(32766)
    expect(addresses.at(-1)).toBe("10.0.127.254")
    expect(progress.at(-1)).toBe(1)
    const lines = await buildListFile(selection, {
      ...options,
      format: "lines",
      onProgress: () => {},
    })
    expect((await lines.text()).split("\n")).toHaveLength(32767)
  })

  it("stops when it is told to", async () => {
    const controller = new AbortController()
    const selection = selectAddresses(entriesOf("10.0.0.0/8"), HOSTS)
    const file = buildListFile(selection, {
      format: "lines",
      line: "{ip}",
      signal: controller.signal,
      onProgress: () => controller.abort(),
    })
    await expect(file).rejects.toThrow()
  })

  it("gives the prefixes that cover a range", () => {
    expect(prefixesFor(entriesOf("10.0.0.5-10.0.0.8")[0])).toEqual([
      "10.0.0.5/32",
      "10.0.0.6/31",
      "10.0.0.8/32",
    ])
    expect(prefixesFor(entriesOf("10.0.0.0/24")[0])).toBeNull()
  })
})
