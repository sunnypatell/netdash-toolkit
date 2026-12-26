import { COPPER_CATEGORIES, COPPER_SPECS, FIBER_GRADES, FIBER_SPECS } from "@/lib/cable-specs"
import { administrativeDistances } from "@/lib/routing"
import { rfc, toolLink, type ReferenceEntry, type ReferenceLink } from "../entry"

const vlan = (
  key: string,
  name: string,
  text: string,
  aliases: readonly string[] = []
): ReferenceEntry => ({ table: "vlans", key, name, text, aliases })

const VLANS: readonly ReferenceEntry[] = [
  vlan(
    "0",
    "Priority tag",
    "Not a VLAN. The tag only carries a priority, and the switch uses the port's own VLAN."
  ),
  vlan(
    "1",
    "Default VLAN",
    "Every port starts here, and it is the native VLAN of a trunk until you change it. Keep users and management off it.",
    ["native", "native vlan"]
  ),
  vlan("2-1001", "Normal range", "Usable on every switch. On Cisco these are stored in vlan.dat."),
  vlan(
    "1002-1005",
    "Reserved on Cisco",
    "Kept for FDDI and Token Ring. They cannot be deleted or used, other makers allow them.",
    ["1002", "1003", "1004", "1005"]
  ),
  vlan(
    "1006-4094",
    "Extended range",
    "Usable. On Cisco, VTP version 1 and 2 do not carry them, and routed ports borrow numbers from here.",
    ["extended"]
  ),
  vlan(
    "3968-4095",
    "Reserved on Cisco Nexus",
    "NX-OS keeps this block for itself by default. The start can be moved with system vlan reserve.",
    ["3968"]
  ),
  vlan("4094", "Highest usable VLAN", "The last number a switch accepts.", ["max"]),
  vlan("4095", "Reserved", "Must not be used. Some hypervisors use it to mean every VLAN.", [
    "0xfff",
  ]),
]

type Class = readonly [name: string, value: number, text: string, source: number, alias?: string]

const DSCP_CLASSES: readonly Class[] = [
  ["CS0", 0, "Default. Best effort, everything unmarked.", 2474, "df"],
  ["LE", 1, "Lower effort: backups and updates that may wait.", 8622, "lower effort"],
  ["CS1", 8, "Low priority, the scavenger class before LE existed.", 4594, "scavenger"],
  ["AF11", 10, "Bulk data, dropped last in its class.", 2597],
  ["AF12", 12, "Bulk data, dropped second.", 2597],
  ["AF13", 14, "Bulk data, dropped first.", 2597],
  ["CS2", 16, "Network management: SNMP, SSH, syslog.", 4594],
  ["AF21", 18, "Interactive business applications, dropped last.", 2597],
  ["AF22", 20, "Interactive business applications, dropped second.", 2597],
  ["AF23", 22, "Interactive business applications, dropped first.", 2597],
  ["CS3", 24, "Broadcast video. Cisco uses it for call signalling.", 4594],
  ["AF31", 26, "Streaming media, dropped last.", 2597],
  ["AF32", 28, "Streaming media, dropped second.", 2597],
  ["AF33", 30, "Streaming media, dropped first.", 2597],
  ["CS4", 32, "Real-time interactive: gaming, remote control.", 4594],
  ["AF41", 34, "Video conferencing, dropped last.", 2597],
  ["AF42", 36, "Video conferencing, dropped second.", 2597],
  ["AF43", 38, "Video conferencing, dropped first.", 2597],
  ["CS5", 40, "Call signalling in RFC 4594. Cisco uses it for broadcast video.", 4594],
  ["VOICE-ADMIT", 44, "Voice that passed admission control.", 5865],
  ["NQB", 45, "Non-queue-building: sparse, latency sensitive traffic.", 9956],
  ["EF", 46, "Expedited forwarding: voice. Usually a strict priority queue.", 3246, "voice"],
  ["CS6", 48, "Routing protocols: OSPF, BGP, HSRP.", 4594],
  ["CS7", 56, "Reserved for the network itself.", 4594],
]

const DSCP: readonly ReferenceEntry[] = DSCP_CLASSES.map(([name, value, text, source, alias]) => {
  const tos = `0x${(value * 4).toString(16).padStart(2, "0")}`
  return {
    table: "dscp",
    key: String(value),
    name,
    note: `ToS byte ${tos}, ${value * 4}`,
    text,
    source: rfc(source),
    aliases: [tos, ...(alias ? [alias] : [])],
  }
})

const JUNOS: ReferenceLink = {
  label: "Junos routing overview",
  href: "https://www.juniper.net/documentation/us/en/software/junos/routing-overview/index.html",
}

const JUNOS_PREFERENCES: readonly (readonly [number, string])[] = [
  [0, "Directly connected"],
  [5, "Static"],
  [7, "RSVP"],
  [9, "LDP"],
  [10, "OSPF internal"],
  [15, "IS-IS level 1 internal"],
  [18, "IS-IS level 2 internal"],
  [100, "RIP"],
  [130, "Aggregate"],
  [150, "OSPF external"],
  [160, "IS-IS level 1 external"],
  [165, "IS-IS level 2 external"],
  [170, "BGP, internal and external"],
]

const DISTANCES: readonly ReferenceEntry[] = [
  ...administrativeDistances.map(({ protocol, distance, description }): ReferenceEntry => ({
    table: "distance",
    key: String(distance),
    subject: `Cisco administrative distance ${distance}`,
    name: protocol,
    note: "Cisco",
    text: `${description}.`,
    group: "Cisco administrative distance",
  })),
  ...JUNOS_PREFERENCES.map(([value, name]): ReferenceEntry => ({
    table: "distance",
    key: String(value),
    subject: `Junos preference ${value}`,
    name,
    note: "Juniper",
    text: "The default route preference in Junos. The lowest value wins, as on Cisco.",
    source: JUNOS,
    group: "Junos route preference",
    tool: undefined,
    rare: true,
  })),
]

type Community = readonly [low: number, name: string, text: string, source: number | null]

const COMMUNITY_ROWS: readonly Community[] = [
  [
    65281,
    "NO_EXPORT",
    "Do not send this route outside your AS, or outside the confederation.",
    1997,
  ],
  [65282, "NO_ADVERTISE", "Do not send this route to any other router.", 1997],
  [
    65283,
    "NO_EXPORT_SUBCONFED",
    "Do not send this route to another AS, not even inside the confederation. Cisco calls it local-AS.",
    1997,
  ],
  [65284, "NOPEER", "Do not send this route to peers, only to customers and transit.", 3765],
  [
    666,
    "BLACKHOLE",
    "Drop all traffic to this prefix. Used to stop a DDoS, usually on a /32 or /128 your provider agreed to accept.",
    7999,
  ],
  [
    0,
    "GRACEFUL_SHUTDOWN",
    "This path is about to go away, move traffic to another one first.",
    8326,
  ],
  [1, "ACCEPT_OWN", "Lets a router take back its own VPN route with changed targets.", 7611],
  [6, "LLGR_STALE", "The route outlived its session and is kept only as a last resort.", 9494],
  [7, "NO_LLGR", "Do not keep this route once the session is gone.", 9494],
  [2, "ROUTE_FILTER_TRANSLATED_v4", "Registered for legacy VPN route filtering.", null],
  [3, "ROUTE_FILTER_v4", "Registered for legacy VPN route filtering.", null],
  [4, "ROUTE_FILTER_TRANSLATED_v6", "Registered for legacy VPN route filtering.", null],
  [5, "ROUTE_FILTER_v6", "Registered for legacy VPN route filtering.", null],
  [8, "accept-own-nexthop", "Registered from a draft.", null],
  [9, "Standby PE", "The sender is the backup router for a multicast VPN.", 9026],
  [10, "DOWNGRADE", "Registered from a draft.", null],
]

const COMMUNITIES: readonly ReferenceEntry[] = COMMUNITY_ROWS.map(([low, name, text, source]) => ({
  table: "communities",
  key: `65535:${low}`,
  name,
  text,
  ...(source && { source: rfc(source) }),
  aliases: [
    `0xffff${low.toString(16).padStart(4, "0")}`,
    name.toLowerCase().replaceAll("_", "-"),
    name.toLowerCase().replaceAll("_", " "),
  ],
  ...(source === null && { rare: true }),
}))

const IEEE_POE: ReferenceLink = { label: "IEEE 802.3", href: "https://www.ieee802.org/3/" }

const metres = (value: number) => `${value.toLocaleString("en-US")} m`

const CABLING: readonly ReferenceEntry[] = [
  ...COPPER_CATEGORIES.map((id): ReferenceEntry => {
    const spec = COPPER_SPECS[id]
    return {
      table: "cabling",
      key: spec.name.split(" ")[0],
      name: `${spec.bandwidthMhz} MHz, ${spec.class}`,
      text: `${spec.fullLengthBaseT} over ${metres(spec.maxChannelM)}. ${
        spec.tenGigMaxM > 0 && spec.fullLengthBaseT !== "10GBASE-T"
          ? `10GBASE-T up to ${metres(spec.tenGigMaxM)}. `
          : ""
      }${spec.notes[0]}.`,
      source: { label: spec.source.split(";")[0], href: "https://tiaonline.org/" },
      aliases: [`category ${id.slice(3)}`, `cat ${id.slice(3)}`, spec.class.toLowerCase()],
      group: "Copper",
      tool: toolLink("cable-calculator", "Cable Calculator", { tab: "copper" }),
    }
  }),
  ...FIBER_GRADES.map((id): ReferenceEntry => {
    const spec = FIBER_SPECS[id]
    return {
      table: "cabling",
      key: id.toUpperCase(),
      name: spec.multimode ? "Multimode fibre" : "Single-mode fibre",
      text: `${spec.core.replace(" um", " µm")}. ${Object.entries(spec.reach)
        .map(([type, reach]) => `${type} ${metres(reach)}`)
        .join(", ")}.`,
      source: { label: spec.attenuationSource.split(" (")[0], href: "https://tiaonline.org/" },
      group: "Fibre",
      tool: toolLink("cable-calculator", "Cable Calculator", { tab: "fiber" }),
    }
  }),
  {
    table: "cabling",
    key: "T568B",
    name: "RJ45 pinout",
    text: "Pin 1 white orange, 2 orange, 3 white green, 4 blue, 5 white blue, 6 green, 7 white brown, 8 brown.",
    check:
      "Use the same pinout at both ends. A at one end and B at the other is a crossover cable.",
    aliases: ["568b", "rj45", "pinout"],
    group: "Connectors",
  },
  {
    table: "cabling",
    key: "T568A",
    name: "RJ45 pinout",
    text: "Pin 1 white green, 2 green, 3 white orange, 4 blue, 5 white blue, 6 orange, 7 white brown, 8 brown.",
    check:
      "Use the same pinout at both ends. A at one end and B at the other is a crossover cable.",
    aliases: ["568a", "rj45", "pinout"],
    group: "Connectors",
  },
  ...(
    [
      ["802.3af", "PoE, type 1", "15.4 W at the switch, 12.95 W at the device.", ["poe"]],
      ["802.3at", "PoE+, type 2", "30 W at the switch, 25.5 W at the device.", ["poe+", "poe"]],
      ["802.3bt type 3", "PoE++", "60 W at the switch, 51 W at the device.", ["802.3bt", "poe++"]],
      [
        "802.3bt type 4",
        "PoE++",
        "90 W at the switch, 71.3 W at the device.",
        ["802.3bt", "poe++"],
      ],
    ] as const
  ).map(([key, name, text, aliases]): ReferenceEntry => ({
    table: "cabling",
    key,
    name,
    text,
    check: "The difference is lost as heat in 100 m of cable.",
    source: IEEE_POE,
    aliases,
    group: "Power over Ethernet",
  })),
]

type Layer = readonly [number: number, name: string, text: string, check: string]

const OSI: readonly ReferenceEntry[] = (
  [
    [
      7,
      "Application",
      "What programs speak: HTTP, DNS, SMTP, SSH.",
      "The port answers and the service returns an error.",
    ],
    [
      6,
      "Presentation",
      "Encoding and encryption. In practice TLS and character sets.",
      "Certificate errors and garbled text.",
    ],
    [
      5,
      "Session",
      "Opening, keeping and closing a conversation. In practice part of the application.",
      "Logins that drop, connections cut by an idle timeout.",
    ],
    [
      4,
      "Transport",
      "TCP and UDP: ports, order, retransmission.",
      "Ping works and the port does not. Look at firewalls.",
    ],
    [
      3,
      "Network",
      "IP addresses and routing.",
      "The local gateway answers and nothing beyond it does. Look at routes and masks.",
    ],
    [
      2,
      "Data link",
      "Frames, MAC addresses, VLANs, switches and Wi-Fi.",
      "The link is up and the gateway does not answer ARP. Look at the VLAN.",
    ],
    [
      1,
      "Physical",
      "Cable, fibre, radio, connectors.",
      "No link light, rising CRC errors, wrong optics.",
    ],
  ] satisfies Layer[]
).map(([number, name, text, check]) => ({
  table: "osi",
  key: String(number),
  name,
  text,
  check,
  aliases: [`l${number}`, `layer ${number}`],
}))

export const smallEntries: readonly ReferenceEntry[] = [
  ...VLANS,
  ...DSCP,
  ...DISTANCES,
  ...COMMUNITIES,
  ...CABLING,
  ...OSI,
]
