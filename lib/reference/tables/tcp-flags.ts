import { headerLink, rfc, type ReferenceEntry } from "../entry"

interface Row {
  key: string
  name: string
  value: number
  // the letters tcpdump prints
  dump: string
  text: string
  check?: string
  aliases?: readonly string[]
  source?: number
}

const FLAGS: readonly Row[] = [
  {
    key: "FIN",
    name: "Finish",
    value: 0x01,
    dump: "F",
    text: "The sender has no more data. Each side closes its own half.",
  },
  {
    key: "SYN",
    name: "Synchronise",
    value: 0x02,
    dump: "S",
    text: "Opens a connection and sets the first sequence number.",
    check:
      "Repeated SYNs with no answer mean a firewall drops them, or the replies take another path.",
  },
  {
    key: "RST",
    name: "Reset",
    value: 0x04,
    dump: "R",
    text: "Ends the connection at once.",
    check:
      "Right after a SYN it means the port is closed. In mid-stream, suspect an idle timeout or an inspection device.",
  },
  {
    key: "PSH",
    name: "Push",
    value: 0x08,
    dump: "P",
    text: "Hand the data to the application now instead of waiting for more.",
  },
  {
    key: "ACK",
    name: "Acknowledge",
    value: 0x10,
    dump: ".",
    text: "The acknowledgment number is valid. Set on every packet after the first.",
  },
  {
    key: "URG",
    name: "Urgent",
    value: 0x20,
    dump: "U",
    text: "The urgent pointer is valid. Hardly used, new applications should not.",
  },
  {
    key: "ECE",
    name: "ECN echo",
    value: 0x40,
    dump: "E",
    text: "A router marked a packet for congestion. In a SYN it asks to use ECN.",
    source: 3168,
  },
  {
    key: "CWR",
    name: "Congestion window reduced",
    value: 0x80,
    dump: "W",
    text: "The sender slowed down after an ECN echo.",
    source: 3168,
  },
  {
    key: "AE",
    name: "Accurate ECN",
    value: 0x100,
    dump: "e",
    text: "Counts congestion marks together with ECE and CWR. Once called NS, for nonce sum.",
    aliases: ["ns", "nonce sum"],
    source: 9768,
  },
]

const COMBINATIONS: readonly Row[] = [
  {
    key: "SYN, ACK",
    name: "Second step of the handshake",
    value: 0x12,
    dump: "S.",
    text: "The port is open and the server agrees to talk.",
  },
  {
    key: "PSH, ACK",
    name: "Data",
    value: 0x18,
    dump: "P.",
    text: "The usual packet with data in it.",
  },
  {
    key: "FIN, ACK",
    name: "Normal close",
    value: 0x11,
    dump: "F.",
    text: "One side is done. The other answers with an ACK and later its own FIN.",
  },
  {
    key: "RST, ACK",
    name: "Refused",
    value: 0x14,
    dump: "R.",
    text: "The answer to a SYN on a closed port: connection refused.",
    check: "Some firewalls send it too when a rule rejects instead of dropping.",
  },
  {
    key: "No flags",
    name: "Null scan",
    value: 0x00,
    dump: "none",
    text: "Never sent by a normal system. Port scanners use it to find open ports quietly.",
    aliases: ["null"],
  },
  {
    key: "FIN, PSH, URG",
    name: "Xmas scan",
    value: 0x29,
    dump: "FPU",
    text: "Never sent by a normal system. Port scanners use it for the same reason.",
    aliases: ["xmas", "christmas tree"],
  },
  {
    key: "SYN, FIN",
    name: "Invalid",
    value: 0x03,
    dump: "FS",
    text: "Opens and closes at once, which no system does. Drop it.",
  },
]

const hex = (value: number) => `0x${value.toString(16).padStart(2, "0")}`

const read = (rows: readonly Row[], group: string): ReferenceEntry[] =>
  rows.map(({ key, name, value, dump, text, check, aliases = [], source = 9293 }) => ({
    table: "tcp-flags",
    key,
    name,
    note: `${hex(value)}, tcpdump [${dump}]`,
    text,
    ...(check && { check }),
    source: rfc(source),
    aliases: [
      hex(value),
      `[${dump.toLowerCase()}]`,
      ...(key.includes(", ")
        ? [key.toLowerCase().replaceAll(", ", "-"), key.toLowerCase().replaceAll(", ", " ")]
        : []),
      ...aliases,
    ],
    group,
    tool: headerLink("tcp", "TCP header, field by field"),
  }))

export const entries: readonly ReferenceEntry[] = [
  ...read(FLAGS, "Single flags"),
  ...read(COMBINATIONS, "What a capture shows"),
]
