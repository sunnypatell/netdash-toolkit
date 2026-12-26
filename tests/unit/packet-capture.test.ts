import { gzipSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import {
  captureOf,
  decodeCaptured,
  gunzip,
  readCapture,
  writePcap,
  type Capture,
} from "@/lib/packet/capture"
import { exampleFrame } from "@/lib/packet/examples"
import { stampText } from "@/lib/packet/format"

const syn = exampleFrame("syn")
const arp = exampleFrame("arp")

function open(bytes: Uint8Array): Capture {
  const read = readCapture(bytes)
  if (!read.ok) throw new Error(read.error)
  return read
}

const packetBytes = (capture: Capture) =>
  capture.packets.map(({ start, end }) => capture.bytes.slice(start, end))

function pcap(options: {
  little: boolean
  nano?: boolean
  link?: number
  packets: Array<{ time: [number, number]; bytes: Uint8Array; original?: number }>
}): Uint8Array {
  const { little, nano = false, link = 1, packets } = options
  const size = packets.reduce((sum, { bytes }) => sum + 16 + bytes.length, 24)
  const file = new Uint8Array(size)
  const view = new DataView(file.buffer)
  view.setUint32(0, nano ? 0xa1b23c4d : 0xa1b2c3d4, little)
  view.setUint32(16, 65535, little)
  view.setUint32(20, link, little)
  let at = 24
  for (const { time, bytes, original } of packets) {
    const header = [time[0], time[1], bytes.length, original ?? bytes.length]
    header.forEach((value, i) => view.setUint32(at + i * 4, value, little))
    file.set(bytes, at + 16)
    at += 16 + bytes.length
  }
  return file
}

function block(type: number, body: Uint8Array): Uint8Array {
  const padded = Math.ceil(body.length / 4) * 4
  const bytes = new Uint8Array(12 + padded)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, type, true)
  view.setUint32(4, bytes.length, true)
  view.setUint32(8 + padded, bytes.length, true)
  bytes.set(body, 8)
  return bytes
}

const words = (...values: number[]) => new Uint8Array(Uint32Array.from(values).buffer)
const join = (...parts: Uint8Array[]) => Uint8Array.from(Buffer.concat(parts))
const SECTION = block(0x0a0d0d0a, words(0x1a2b3c4d, 0x00000001, 0xffffffff, 0xffffffff))

describe("pcap", () => {
  it.each([
    [true, false],
    [false, false],
    [true, true],
    [false, true],
  ])("little endian %s, nanoseconds %s", (little, nano) => {
    const capture = open(
      pcap({
        little,
        nano,
        packets: [
          { time: [1700000000, 5], bytes: syn },
          { time: [1700000001, 0], bytes: arp },
        ],
      })
    )
    expect(packetBytes(capture)).toEqual([syn, arp])
    expect(capture.packets[0].time).toBeCloseTo(1700000000 + 5 / (nano ? 1e9 : 1e6), 6)
    expect(capture).toMatchObject({ format: "pcap", problem: null, more: false })
  })

  it("keeps what comes before a cut", () => {
    const file = pcap({
      little: true,
      packets: [
        { time: [1, 0], bytes: syn },
        { time: [2, 0], bytes: arp },
      ],
    })
    const capture = open(file.subarray(0, file.length - 10))
    expect(capture.packets).toHaveLength(2)
    expect(capture.problem).toMatch(/ends in the middle of packet 2/)
  })

  it("says when a snap length cut the packet", () => {
    const file = pcap({
      little: true,
      packets: [{ time: [1, 0], bytes: syn.subarray(0, 60), original: 74 }],
    })
    const [finding] = decodeCaptured(open(file), 0).findings
    expect(finding.title).toBe("The capture kept 60 bytes of the 74 bytes this packet had.")
  })

  it("names a link type it cannot read", () => {
    const file = pcap({ little: true, link: 127, packets: [{ time: [1, 0], bytes: syn }] })
    const packet = decodeCaptured(open(file), 0)
    expect(packet.verdict).toBe(
      "74 bytes of 802.11 Wi-Fi with radiotap, which this page does not decode."
    )
    expect(decodeCaptured(open(file), 0, "ethernet").info).toContain("TCP SYN")
  })
})

describe("pcapng", () => {
  const file = join(
    SECTION,
    // ethernet, with nanosecond stamps
    block(1, join(words(1, 0), Uint8Array.from([9, 0, 1, 0, 9, 0, 0, 0]), words(0))),
    block(6, join(words(0, 0x18bcfe56, 0x12345678, syn.length, syn.length), syn)),
    // a name block, to be skipped
    block(4, words(0)),
    block(3, join(words(arp.length), arp))
  )

  it("reads enhanced and simple packets", () => {
    const capture = open(file)
    expect(packetBytes(capture)).toEqual([syn, arp])
    expect(capture).toMatchObject({ format: "pcapng", problem: null, more: false })
    expect(capture.packets[0].time).toBeCloseTo((0x18bcfe56 * 2 ** 32 + 0x12345678) / 1e9, 3)
    expect(capture.packets[1].time).toBeNull()
    expect(decodeCaptured(capture, 0).info).toContain("TCP SYN")
  })

  it("reports a damaged block", () => {
    const broken = file.slice()
    broken[SECTION.length + 4] = 3
    expect(open(broken).problem).toMatch(/damaged/)
    expect(open(file.subarray(0, file.length - 6)).problem).toMatch(/ends in the middle/)
  })
})

describe("files that are not captures", () => {
  it("are refused with a way forward", () => {
    expect(readCapture(new Uint8Array())).toMatchObject({ ok: false })
    expect(
      readCapture(new TextEncoder().encode("this is a text file, not a capture"))
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/pcapng/),
    })
  })

  it("never throw, even when every length is nonsense", () => {
    const seeds = [pcap({ little: true, packets: [{ time: [1, 0], bytes: syn }] }), SECTION]
    let seed = 99
    for (let round = 0; round < 3000; round++) {
      const bytes = join(seeds[round % 2], syn, arp)
      for (let i = 0; i < 6; i++) {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 1
        bytes[4 + (seed % (bytes.length - 4))] = seed >> 8
      }
      const read = readCapture(bytes)
      if (!read.ok) continue
      read.packets.forEach((packet, i) => {
        expect(packet.end).toBeLessThanOrEqual(bytes.length)
        expect(packet.start).toBeLessThanOrEqual(packet.end)
        decodeCaptured(read, i)
      })
    }
  })
})

describe("capture times", () => {
  it("keep their microseconds", () => {
    expect(stampText(1554995799.74321)).toBe("2019-04-11 15:16:39.743210 UTC")
    expect(stampText(0)).toBe("1970-01-01 00:00:00.000000 UTC")
    expect(stampText(1.8e13)).toMatch(/after 1970/)
  })
})

describe("the way back", () => {
  it("writes a file it can read", () => {
    const capture = open(
      writePcap([{ bytes: syn, time: 1735689600.123457, original: 90 }, { bytes: arp }], "ethernet")
    )
    expect(packetBytes(capture)).toEqual([syn, arp])
    expect(decodeCaptured(capture, 1).protocol).toBe("ARP")
  })

  it("gives pasted packets the same shape", () => {
    const capture = captureOf([syn, arp])
    expect(packetBytes(capture)).toEqual([syn, arp])
    expect(decodeCaptured(capture, 0).firstLayer).toBe("ethernet")
  })

  it("unpacks gzip", async () => {
    expect(await gunzip(Uint8Array.from(gzipSync(syn)))).toEqual(syn)
    await expect(gunzip(Uint8Array.from([0x1f, 0x8b, 0]))).rejects.toThrow()
  })
})
