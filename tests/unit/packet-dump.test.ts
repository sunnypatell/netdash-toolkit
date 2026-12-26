import { describe, expect, it } from "vitest"
import { parseDump, toHexDump } from "@/lib/packet/dump"
import { exampleDump, exampleFrame } from "@/lib/packet/examples"

const frame = exampleFrame("syn")
const digits = Buffer.from(frame).toString("hex")
const two = (byte: number) => byte.toString(16).padStart(2, "0")

function read(text: string): Uint8Array[] {
  const parsed = parseDump(text)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.packets
}

describe("one packet, however it was copied", () => {
  const rows = toHexDump(frame).split("\n")
  const shapes: Record<string, string> = {
    "xxd -g1": rows.join("\n"),
    "windows line ends": rows.join("\r\n"),
    "spaces collapsed by a chat window": rows.join("\n").replace(/ +/g, " "),
    "wireshark, hex and text": rows.map((r) => `${r.slice(4, 8)}  ${r.slice(10)}`).join("\n"),
    "wireshark, hex only": rows
      .map((r) => `${r.slice(4, 8)}   ${r.slice(10, 57).trimEnd()}`)
      .join("\n"),
    "tcpdump -XX": rows
      .map((r) => {
        const pairs = r.slice(10, 57).trim().split(" ")
        const words = pairs.reduce((all, p, i) => all + (i % 2 || i === 0 ? "" : " ") + p, "")
        return `\t0x${r.slice(4, 8)}:  ${words.padEnd(39)}  ${r.slice(59)}`
      })
      .join("\n"),
    "a hex stream": digits,
    "upper case": digits.toUpperCase(),
    "wrapped plain hex": digits.match(/.{1,60}/g)!.join("\n"),
    colons: digits.match(/../g)!.join(":"),
    "0x and commas": Array.from(frame, (b) => `0x${b.toString(16)}`).join(", "),
    "a c array": `static const unsigned char pkt1[${frame.length}] = {\n${Array.from(
      frame,
      (b) => `0x${two(b)}`
    ).join(", ")} /* .!<..^.. E. */\n};`,
    "an escaped string": `"${Array.from(frame, (b) => `\\x${two(b)}`).join("")}"`,
    "decimal bytes": `[${frame.join(", ")}]`,
    base64: Buffer.from(frame).toString("base64"),
    "base64 in quotes": `"${Buffer.from(frame).toString("base64")}",`,
    "a suricata alert": JSON.stringify({
      event_type: "alert",
      packet: Buffer.from(frame).toString("base64"),
      packet_info: { linktype: 1 },
    }),
    "snort, text but no offsets": rows.map((r) => r.slice(10)).join("\n"),
    "a kernel log": rows.map((r) => `Dec 26 12:00:01 host kernel: [ 12.5] skb: ${r}`).join("\n"),
    "a quoted message": rows.map((r) => `> ${r}`).join("\n"),
    hexyl: rows
      .map((r) => `│${r.slice(0, 8)}│ ${r.slice(10, 33)} ┊ ${r.slice(34, 57)} │${r.slice(59)}│`)
      .join("\n"),
  }

  it.each(Object.entries(shapes))("%s", (_, text) => {
    expect(read(text)).toEqual([frame])
  })

  // printed by od and hexdump themselves
  it("od and hexdump words", () => {
    const bytes = Uint8Array.from([0x45, 0x00, 0x00, 0x3c, 0x1c])
    expect(read("0000000 0045 3c00 001c\n0000005\n")).toEqual([bytes])
    expect(read("0000000 000105 036000 000034\n0000005\n")).toEqual([bytes])
    expect(read("0000000 45 00 00 3c 1c\n0000005\n")).toEqual([bytes])
  })
})

describe("dumps with more to them", () => {
  it("splits several packets", () => {
    const packets = read(exampleDump("several"))
    expect(packets).toHaveLength(5)
    expect(packets[3]).toEqual(frame)
  })

  it("reads hex streams on lines of their own as packets", () => {
    const arp = Buffer.from(exampleFrame("arp")).toString("hex")
    expect(read(`${digits}\n${arp}\n${digits}`)).toHaveLength(3)
    expect(read(`${digits}\n${digits}`)).toEqual([frame, frame])
    expect(read(`${digits}\n\n${arp}`)).toEqual([frame, exampleFrame("arp")])
  })

  it("does not take a first column of data for offsets", () => {
    const words = "4500 003c 1c46 4000 4006 b1e6 0a00 0005\n0000 0001 c738 01bb 5d3f 1a20 0000 0000"
    expect(read(words)).toEqual([Uint8Array.from(Buffer.from(words.replace(/\s/g, ""), "hex"))])
  })

  it("does not choke on a row no tool would print", () => {
    const start = performance.now()
    parseDump(`00000000: ${"45  ".repeat(20_000)}`)
    parseDump(`00000000: 45${" ".repeat(100_000)}x`)
    expect(performance.now() - start).toBeLessThan(2000)
  })

  it("ignores the summary lines tcpdump prints between packets", () => {
    const dump = `12:00:00.000001 IP 10.0.0.5.51000 > 93.184.216.34.443: Flags [S], length 0
\t0x0000:  4500 0014 0001 0000 4001 0000 0a00 0005
\t0x0010:  0a00 0006
12:00:00.000002 IP 10.0.0.6.443 > 10.0.0.5.51000: Flags [R], length 0
\t0x0000:  4500 0014 0002 0000 4001 0000 0a00 0006
\t0x0010:  0a00 0005`
    expect(read(dump).map((packet) => [packet.length, packet[5]])).toEqual([
      [20, 1],
      [20, 2],
    ])
  })

  it("fills in the lines a star stands for", () => {
    const zeros = "00 ".repeat(16).trim()
    const [bytes] = read(`00000000  ${zeros}\n*\n00000040  01 02\n00000042`)
    expect(bytes).toHaveLength(0x42)
    expect(bytes[0x41]).toBe(2)
  })

  it("does not read the text column as bytes", () => {
    const [bytes] = read(
      "00000000: 61 62 63 64 65 66 61 62 63 64 65 66 61 62 63 64  abcdefabcdefabcd"
    )
    expect(bytes).toHaveLength(16)
  })

  it("says when lines are missing", () => {
    const row = "45 ".repeat(16).trim()
    const parsed = parseDump(`0000  ${row}\n0010  ${row}\n0040  ${row}\n0050  ${row}`)
    expect(parsed).toMatchObject({ ok: true, notes: ["Bytes are missing before offset 0040."] })
  })

  it("says when a digit is left over", () => {
    const parsed = parseDump(`${digits}4`)
    expect(parsed).toMatchObject({ ok: true, packets: [frame] })
    expect(parsed.ok && parsed.notes[0]).toMatch(/one hex digit too many/)
  })
})

describe("text that is not a dump", () => {
  it.each(["hello world", "45 00 0g", "12:34:56 IP 10.0.0.1 > 10.0.0.2: Flags [S]", "{}", ""])(
    "%j is refused with a reason",
    (text) => {
      const parsed = parseDump(text)
      expect(parsed.ok).toBe(false)
      expect(!parsed.ok && parsed.error).toMatch(/45 00 00 3c/)
    }
  )

  it("points at the line and the word", () => {
    const parsed = parseDump("45 00 00 3c\n1c 46 4q 00")
    expect(!parsed.ok && parsed.error).toMatch(/^Line 2 has "4q"/)
  })

  it("never throws, whatever is pasted", () => {
    const words = [
      "0x",
      "45",
      "\\x4",
      "{",
      "}",
      "*",
      "0000",
      ":",
      '"',
      "=",
      "zz",
      "\n",
      " ",
      "00000010",
    ]
    let seed = 7
    for (let round = 0; round < 5000; round++) {
      let text = ""
      for (let i = 0; i < 12; i++) {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 1
        text += words[seed % words.length]
      }
      expect(() => parseDump(text)).not.toThrow()
    }
  })
})
