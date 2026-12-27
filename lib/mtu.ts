import { parseNumber } from "./data-units"

export type IPVersion = "v4" | "v6"

// rfc 791 s3.1 and rfc 8200 s3
export const IP_HEADER: Readonly<Record<IPVersion, number>> = { v4: 20, v6: 40 }
// rfc 9293 s3.1 and rfc 768
export const TCP_HEADER = 20
export const UDP_HEADER = 8
export const ICMP_HEADER = 8

export const ETHERNET_HEADER = 14
export const ETHERNET_CHECKSUM = 4

// rfc 8200 s5: every ipv6 link has to carry this much
export const IPV6_MIN_MTU = 1280
// rfc 791 s3.2 and rfc 1122 s3.3.2: what every ipv4 host has to accept
export const IPV4_MIN_REASSEMBLY = 576
export const MIN_MTU = 68
export const MAX_MTU = 65535

export interface Part {
  label: string
  bytes: number
}

export interface Choice {
  id: string
  label: string
}

export interface LayerOption {
  id: string
  label: string
  // the first is the default and stays out of the link
  choices: readonly Choice[]
}

type Picked = Readonly<Record<string, string>>

export interface LayerKind {
  id: string
  label: string
  options: readonly LayerOption[]
  // fixed bytes, outermost first; cipher padding is worked out separately
  parts: (picked: Picked) => Part[]
  // the outer ip header this layer adds, for an esp transport layer around it
  outerHeader?: (picked: Picked) => number
  source: string
}

const OUTER: LayerOption = {
  id: "outer",
  label: "Travels over",
  choices: [
    { id: "v4", label: "IPv4" },
    { id: "v6", label: "IPv6" },
  ],
}

const outerIp = (picked: Picked): Part => {
  const version = picked.outer === "v6" ? "v6" : "v4"
  return { label: version === "v6" ? "outer IPv6" : "outer IPv4", bytes: IP_HEADER[version] }
}
const outerHeader = (picked: Picked): number => outerIp(picked).bytes
const udp: Part = { label: "UDP", bytes: UDP_HEADER }
const innerEthernet: Part = { label: "inner Ethernet", bytes: ETHERNET_HEADER }

interface Cipher extends Choice {
  iv: number
  // the encrypted part is a multiple of this
  block: number
  icv: number
}

export const CIPHERS: readonly Cipher[] = [
  { id: "gcm", label: "AES-GCM", iv: 8, block: 4, icv: 16 },
  { id: "chacha", label: "ChaCha20-Poly1305", iv: 8, block: 4, icv: 16 },
  { id: "sha256", label: "AES-CBC, HMAC-SHA-256", iv: 16, block: 16, icv: 16 },
  { id: "sha1", label: "AES-CBC, HMAC-SHA-1", iv: 16, block: 16, icv: 12 },
  { id: "sha384", label: "AES-CBC, HMAC-SHA-384", iv: 16, block: 16, icv: 24 },
  { id: "sha512", label: "AES-CBC, HMAC-SHA-512", iv: 16, block: 16, icv: 32 },
]

const cipherOf = (picked: Picked): Cipher =>
  CIPHERS.find((cipher) => cipher.id === picked.cipher) ?? CIPHERS[0]

export const LAYER_KINDS: readonly LayerKind[] = [
  {
    id: "vlan",
    label: "VLAN tag",
    options: [
      {
        id: "tags",
        label: "Tags",
        choices: [
          { id: "one", label: "One (802.1Q)" },
          { id: "two", label: "Two (QinQ)" },
        ],
      },
      {
        id: "frame",
        label: "Frame size",
        choices: [
          { id: "grows", label: "Frame grows with the tag" },
          { id: "fixed", label: "Frame limited to its untagged size" },
        ],
      },
    ],
    parts: ({ tags }) => [
      tags === "two" ? { label: "two tags", bytes: 8 } : { label: "tag", bytes: 4 },
    ],
    source: "IEEE 802.1Q",
  },
  {
    id: "pppoe",
    label: "PPPoE",
    options: [],
    parts: () => [
      { label: "PPPoE", bytes: 6 },
      { label: "PPP", bytes: 2 },
    ],
    source: "RFC 2516",
  },
  {
    id: "mpls",
    label: "MPLS",
    options: [
      {
        id: "labels",
        label: "Labels",
        choices: ["1", "2", "3", "4"].map((id) => ({ id, label: id })),
      },
    ],
    parts: ({ labels }) => [
      { label: labels === "1" ? "label" : `${labels} labels`, bytes: 4 * Number(labels) },
    ],
    source: "RFC 3032",
  },
  {
    id: "gre",
    label: "GRE",
    options: [
      OUTER,
      {
        id: "extra",
        label: "Header",
        choices: [
          { id: "plain", label: "Plain" },
          { id: "key", label: "With a key" },
          { id: "keyseq", label: "Key and sequence" },
        ],
      },
      {
        id: "carries",
        label: "Carries",
        choices: [
          { id: "ip", label: "IP packets" },
          { id: "eth", label: "Ethernet frames" },
        ],
      },
    ],
    parts: (picked) => [
      outerIp(picked),
      { label: "GRE", bytes: 4 },
      ...(picked.extra === "plain" ? [] : [{ label: "key", bytes: 4 }]),
      ...(picked.extra === "keyseq" ? [{ label: "sequence", bytes: 4 }] : []),
      ...(picked.carries === "eth" ? [innerEthernet] : []),
    ],
    outerHeader,
    source: "RFC 2784, RFC 2890",
  },
  {
    id: "ipip",
    label: "IP in IP",
    options: [OUTER],
    parts: (picked) => [outerIp(picked)],
    outerHeader,
    source: "RFC 2003, RFC 2473",
  },
  {
    id: "6in4",
    label: "6in4",
    options: [],
    parts: () => [{ label: "outer IPv4", bytes: IP_HEADER.v4 }],
    outerHeader: () => IP_HEADER.v4,
    source: "RFC 4213",
  },
  {
    id: "esp",
    label: "IPsec ESP",
    options: [
      { id: "cipher", label: "Cipher", choices: CIPHERS },
      {
        id: "mode",
        label: "Mode",
        choices: [
          { id: "tunnel", label: "Tunnel mode" },
          { id: "transport", label: "Transport mode" },
        ],
      },
      OUTER,
      {
        id: "nat",
        label: "NAT traversal",
        choices: [
          { id: "direct", label: "No NAT traversal" },
          { id: "natt", label: "NAT traversal (UDP 4500)" },
        ],
      },
    ],
    parts: (picked) => {
      const { iv, icv } = cipherOf(picked)
      return [
        ...(picked.mode === "tunnel" ? [outerIp(picked)] : []),
        ...(picked.nat === "natt" ? [udp] : []),
        { label: "ESP", bytes: 8 },
        { label: "IV", bytes: iv },
        { label: "trailer", bytes: 2 },
        { label: "checksum", bytes: icv },
      ]
    },
    source: "RFC 4303, RFC 3948, RFC 4106, RFC 4868",
  },
  {
    id: "wireguard",
    label: "WireGuard",
    options: [OUTER],
    parts: (picked) => [
      outerIp(picked),
      udp,
      { label: "WireGuard", bytes: 16 },
      { label: "tag", bytes: 16 },
    ],
    outerHeader,
    source: "WireGuard protocol, data message",
  },
  {
    id: "openvpn",
    label: "OpenVPN over UDP",
    options: [
      OUTER,
      {
        id: "carries",
        label: "Carries",
        choices: [
          { id: "ip", label: "IP packets (tun)" },
          { id: "eth", label: "Ethernet frames (tap)" },
        ],
      },
    ],
    parts: (picked) => [
      outerIp(picked),
      udp,
      { label: "OpenVPN", bytes: 8 },
      { label: "tag", bytes: 16 },
      ...(picked.carries === "eth" ? [innerEthernet] : []),
    ],
    outerHeader,
    source: "OpenVPN data channel v2 with AES-GCM",
  },
  {
    id: "l2tp",
    label: "L2TP",
    options: [OUTER],
    parts: (picked) => [
      outerIp(picked),
      udp,
      { label: "L2TP", bytes: 8 },
      { label: "PPP", bytes: 4 },
    ],
    outerHeader,
    source: "RFC 2661, with the length field",
  },
  {
    id: "vxlan",
    label: "VXLAN",
    options: [OUTER],
    parts: (picked) => [outerIp(picked), udp, { label: "VXLAN", bytes: 8 }, innerEthernet],
    outerHeader,
    source: "RFC 7348",
  },
  {
    id: "geneve",
    label: "Geneve",
    options: [
      OUTER,
      {
        id: "opts",
        label: "Options",
        choices: [
          { id: "none", label: "No options" },
          { id: "ovn", label: "8 bytes (OVN)" },
          { id: "gwlb", label: "32 bytes (AWS GWLB)" },
        ],
      },
      {
        id: "carries",
        label: "Carries",
        choices: [
          { id: "eth", label: "Ethernet frames" },
          { id: "ip", label: "IP packets" },
        ],
      },
    ],
    parts: (picked) => [
      outerIp(picked),
      udp,
      { label: "Geneve", bytes: 8 },
      ...(picked.opts === "none"
        ? []
        : [{ label: "options", bytes: picked.opts === "ovn" ? 8 : 32 }]),
      ...(picked.carries === "eth" ? [innerEthernet] : []),
    ],
    outerHeader,
    source: "RFC 8926",
  },
]

export interface Layer {
  kind: string
  picked: Picked
}

const kindOf = (id: string): LayerKind | undefined => LAYER_KINDS.find((kind) => kind.id === id)

export function newLayer(id: string, picked: Picked = {}): Layer {
  const defaults = (kindOf(id)?.options ?? []).map((option) => [option.id, option.choices[0].id])
  return { kind: id, picked: { ...Object.fromEntries(defaults), ...picked } }
}

// "pppoe,esp:sha256:natt": every choice that is not the default follows its layer
export function stackText(stack: readonly Layer[]): string {
  return stack
    .map((layer) => {
      const options = kindOf(layer.kind)?.options ?? []
      const chosen = options
        .filter((option) => layer.picked[option.id] !== option.choices[0].id)
        .map((option) => layer.picked[option.id])
      return [layer.kind, ...chosen].join(":")
    })
    .join(",")
}

const MAX_LAYERS = 12

// unknown layers and options from a hand-edited link are dropped
export function parseStack(text: string): Layer[] {
  return text
    .split(",")
    .slice(0, MAX_LAYERS)
    .flatMap((item) => {
      const [id, ...chosen] = item.trim().split(":")
      const kind = kindOf(id)
      if (!kind) return []
      const picked = kind.options.flatMap((option) => {
        const choice = option.choices.find((candidate) => chosen.includes(candidate.id))
        return choice ? [[option.id, choice.id]] : []
      })
      return [newLayer(id, Object.fromEntries(picked))]
    })
}

const LEGACY_LAYERS: Record<string, string> = {
  dot1q: "vlan:fixed",
  qinq: "vlan:two:fixed",
  pppoe: "pppoe",
  gre: "gre",
  vxlan: "vxlan",
  "esp-gcm": "esp",
  "esp-cbc": "esp:sha1",
  mpls: "mpls",
}

// the checkboxes of the previous version, where nat-t was a box of its own
export function legacyStack(encap: string): Layer[] {
  const ids = encap.split(",")
  const natt = ids.includes("nat-t")
  return parseStack(
    ids
      .flatMap((id) => {
        const layer = LEGACY_LAYERS[id]
        return layer ? [natt && layer.startsWith("esp") ? `${layer}:natt` : layer] : []
      })
      .join(",")
  )
}

export interface StackRow {
  label: string
  parts: Part[]
  // what the layer takes from the packet inside, at the largest size that fits
  cost: number
  // room for the packet inside this layer
  leaves: number
  // the tag travels outside the mtu, so it costs the packet nothing
  outside: boolean
}

export interface StackResult {
  linkMtu: number
  mtu: number
  overhead: number
  mss: Readonly<Record<IPVersion, number>>
  // bytes of an ethernet frame carrying a full packet, checksum included
  frame: number
  rows: StackRow[]
}

function addLayer(
  room: number,
  layer: Layer,
  inner: { header: number; tunnelled: boolean }
): StackRow & { tag: number } {
  const kind = kindOf(layer.kind)!
  const parts = kind.parts(layer.picked)
  const fixed = parts.reduce((sum, part) => sum + part.bytes, 0)

  // a tag grows the ethernet frame around it, unless it sits inside a tunnel
  if (kind.id === "vlan" && !inner.tunnelled && layer.picked.frame === "grows") {
    return { label: kind.label, parts, cost: 0, leaves: room, outside: true, tag: fixed }
  }
  if (kind.id !== "esp") {
    return { label: kind.label, parts, cost: fixed, leaves: room - fixed, outside: false, tag: 0 }
  }

  // esp encrypts packet, padding and 2 trailer bytes in whole blocks: rfc 4303 s2.4
  const { block } = cipherOf(layer.picked)
  const clear = layer.picked.mode === "transport" ? inner.header : 0
  const encrypted = Math.floor((room - clear - (fixed - 2)) / block) * block
  const leaves = clear + encrypted - 2
  const cost = room - leaves
  return {
    label: `${kind.label}, ${cipherOf(layer.picked).label}`,
    parts:
      cost > fixed ? [...parts, { label: "to fill whole blocks", bytes: cost - fixed }] : parts,
    cost,
    leaves,
    outside: false,
    tag: 0,
  }
}

function walk(linkMtu: number, stack: readonly Layer[], version: IPVersion) {
  const rows: StackRow[] = []
  let room = linkMtu
  let tags = 0
  stack.forEach((layer, index) => {
    // transport mode leaves the next ip header in the clear
    const next = stack.slice(index + 1).find((item) => kindOf(item.kind)?.outerHeader)
    const { tag, ...row } = addLayer(room, layer, {
      header: next ? kindOf(next.kind)!.outerHeader!(next.picked) : IP_HEADER[version],
      tunnelled: stack.slice(0, index).some((item) => !["vlan", "mpls"].includes(item.kind)),
    })
    rows.push(row)
    room = row.leaves
    tags += tag
  })
  return { rows, room, tags }
}

// layers run from the outside in
export function calculateStack(linkMtu: number, stack: readonly Layer[]): StackResult {
  const v4 = walk(linkMtu, stack, "v4")
  const v6 = walk(linkMtu, stack, "v6")
  // only esp transport mode around a bare packet tells them apart, by a block of padding
  const { rows, room, tags } = v6.room < v4.room ? v6 : v4
  return {
    linkMtu,
    mtu: room,
    overhead: linkMtu - room,
    mss: {
      v4: room - IP_HEADER.v4 - TCP_HEADER,
      v6: room - IP_HEADER.v6 - TCP_HEADER,
    },
    frame: linkMtu + ETHERNET_HEADER + ETHERNET_CHECKSUM + tags,
    rows,
  }
}

export function mtuProblems({ mtu }: StackResult): string[] {
  if (mtu < MIN_MTU) return ["Nothing usable is left. Remove a layer or raise the link MTU."]
  if (mtu < IPV4_MIN_REASSEMBLY) {
    return [
      `Below ${IPV4_MIN_REASSEMBLY} bytes even some IPv4 traffic breaks, and IPv6 needs ${IPV6_MIN_MTU}.`,
    ]
  }
  if (mtu < IPV6_MIN_MTU) {
    return [
      `IPv6 will not run here: it needs links that carry ${IPV6_MIN_MTU} bytes (RFC 8200). IPv4 still works.`,
    ]
  }
  return []
}

export type ParsedMtu = { ok: true; value: number } | { ok: false; error: string }

export function parseMtu(text: string): ParsedMtu {
  const value = parseNumber(text.trim().replace(/\s*(?:b|bytes?)$/i, ""))
  if (value === null || !Number.isInteger(value) || value < MIN_MTU || value > MAX_MTU) {
    return { ok: false, error: `Enter whole bytes from ${MIN_MTU} to ${MAX_MTU}, such as 1500.` }
  }
  return { ok: true, value }
}

export interface Preset {
  label: string
  stack: string
}

export const PRESETS: readonly Preset[] = [
  { label: "Plain Ethernet", stack: "" },
  { label: "PPPoE (DSL)", stack: "pppoe" },
  { label: "WireGuard", stack: "wireguard:v6" },
  { label: "IPsec site to site", stack: "esp" },
  { label: "GRE over IPsec", stack: "esp:transport,gre" },
  { label: "L2TP over IPsec", stack: "esp:sha1:transport:natt,l2tp" },
  { label: "OpenVPN", stack: "openvpn" },
  { label: "6in4", stack: "6in4" },
  { label: "VXLAN", stack: "vxlan" },
  { label: "Geneve (OVN)", stack: "geneve:ovn" },
  { label: "WireGuard over PPPoE", stack: "pppoe,wireguard" },
]

export type PlatformId =
  | "linux"
  | "nftables"
  | "cisco"
  | "junos"
  | "mikrotik"
  | "fortigate"
  | "pfsense"
  | "vyos"
  | "windows"
  | "macos"

export const PLATFORMS: readonly { id: PlatformId; label: string }[] = [
  { id: "linux", label: "Linux, iptables" },
  { id: "nftables", label: "Linux, nftables" },
  { id: "cisco", label: "Cisco IOS and IOS XE" },
  { id: "junos", label: "Juniper SRX" },
  { id: "mikrotik", label: "MikroTik RouterOS" },
  { id: "fortigate", label: "FortiGate" },
  { id: "pfsense", label: "pfSense and OPNsense" },
  { id: "vyos", label: "VyOS" },
  { id: "windows", label: "Windows" },
  { id: "macos", label: "macOS" },
]

const LINUX_NAMES: Record<string, string> = {
  wireguard: "wg0",
  pppoe: "ppp0",
  l2tp: "ppp0",
  gre: "gre1",
  vxlan: "vxlan100",
  geneve: "geneve0",
  esp: "ipsec0",
  "6in4": "sit1",
}

export interface ClampCommand {
  text: string
  // where to type it, or what to know first
  note: string
}

export function clampCommand(
  platform: PlatformId,
  { mtu, mss }: Pick<StackResult, "mtu" | "mss">,
  innermost?: string
): ClampCommand {
  const kind = innermost ?? ""
  const linux = innermost ? (LINUX_NAMES[kind] ?? "tun0") : "eth0"
  const ipv6 = (...lines: string[]) => (mtu >= IPV6_MIN_MTU ? lines : [])
  switch (platform) {
    case "linux":
      return {
        note: `Replace ${linux} with your interface. Clamping rewrites the size TCP announces, so both directions fit.`,
        text: [
          `ip link set dev ${linux} mtu ${mtu}`,
          `iptables -t mangle -A FORWARD -o ${linux} -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss ${mss.v4}`,
          `iptables -t mangle -A FORWARD -i ${linux} -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss ${mss.v4}`,
          ...ipv6(
            `ip6tables -t mangle -A FORWARD -o ${linux} -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss ${mss.v6}`,
            `ip6tables -t mangle -A FORWARD -i ${linux} -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss ${mss.v6}`
          ),
        ].join("\n"),
      }
    case "nftables":
      return {
        note: `Replace ${linux} with your interface, and "inet filter forward" with your own table and chain.`,
        text: [
          `ip link set dev ${linux} mtu ${mtu}`,
          ...(["oifname", "iifname"] as const).flatMap((direction) => [
            `nft add rule inet filter forward ${direction} "${linux}" meta nfproto ipv4 tcp flags syn tcp option maxseg size set ${mss.v4}`,
            ...ipv6(
              `nft add rule inet filter forward ${direction} "${linux}" meta nfproto ipv6 tcp flags syn tcp option maxseg size set ${mss.v6}`
            ),
          ]),
        ].join("\n"),
      }
    case "cisco": {
      // ios refuses adjust-mss outside this range
      const clamps = mss.v4 >= 500 && mss.v4 <= 1460
      const over =
        "IOS cannot clamp to more than 1460, so on hosts that use larger frames, lower the MTU itself."
      return {
        note: [
          "Under the tunnel interface, or Dialer for PPPoE. Set it on both ends.",
          ...(clamps ? [] : [mss.v4 > 1460 ? over : "IOS cannot clamp to less than 500."]),
        ].join(" "),
        text: [
          `interface ${kind === "pppoe" ? "Dialer1" : "Tunnel1"}`,
          ` ip mtu ${mtu}`,
          ...(clamps ? [` ip tcp adjust-mss ${mss.v4}`] : []),
          ...ipv6(` ipv6 mtu ${mtu}`, ...(clamps ? [` ipv6 tcp adjust-mss ${mss.v6}`] : [])),
        ].join("\n"),
      }
    }
    case "junos":
      return {
        note: "One value covers IPv4 and IPv6 here, so this uses the smaller. Replace st0.0 with your interface.",
        text: [
          `set interfaces st0 unit 0 family inet mtu ${mtu}`,
          ...ipv6(`set interfaces st0 unit 0 family inet6 mtu ${mtu}`),
          `set security flow tcp-mss ${kind === "esp" ? "ipsec-vpn" : "all-tcp"} mss ${mss.v6}`,
        ].join("\n"),
      }
    case "mikrotik":
      return {
        note: "Replace tunnel1 with your interface.",
        text: [
          `/interface set tunnel1 mtu=${mtu}`,
          ...(["out-interface", "in-interface"] as const).flatMap((direction) => [
            `/ip firewall mangle add chain=forward ${direction}=tunnel1 protocol=tcp tcp-flags=syn tcp-mss=${mss.v4 + 1}-65535 action=change-mss new-mss=${mss.v4} passthrough=yes`,
            ...ipv6(
              `/ipv6 firewall mangle add chain=forward ${direction}=tunnel1 protocol=tcp tcp-flags=syn tcp-mss=${mss.v6 + 1}-65535 action=change-mss new-mss=${mss.v6} passthrough=yes`
            ),
          ]),
        ].join("\n"),
      }
    case "fortigate":
      return {
        note: "On the policy that allows the traffic. IPv6 policies take the IPv6 value.",
        text: [
          "config firewall policy",
          "    edit <policy id>",
          `        set tcp-mss-sender ${mss.v4}`,
          `        set tcp-mss-receiver ${mss.v4}`,
          "    next",
          "end",
        ].join("\n"),
      }
    case "pfsense":
      return {
        note: `Interfaces, then your tunnel. The MSS field wants the MTU, not the MSS: the firewall takes off 40 for IPv4 and 60 for IPv6 itself.`,
        text: `MTU: ${mtu}\nMSS: ${mtu}`,
      }
    case "vyos": {
      const type =
        kind === "wireguard" ? "wireguard wg0" : kind === "pppoe" ? "pppoe pppoe0" : "tunnel tun0"
      return {
        note: "Replace the interface with yours, then commit and save.",
        text: [
          `set interfaces ${type} mtu ${mtu}`,
          `set interfaces ${type} ip adjust-mss ${mss.v4}`,
          ...ipv6(`set interfaces ${type} ipv6 adjust-mss ${mss.v6}`),
        ].join("\n"),
      }
    }
    case "windows":
      return {
        note: "Run as administrator. Windows works out the MSS from the MTU; list the names with: netsh interface ipv4 show subinterfaces",
        text: [
          `netsh interface ipv4 set subinterface "Ethernet" mtu=${mtu} store=persistent`,
          ...ipv6(`netsh interface ipv6 set subinterface "Ethernet" mtu=${mtu} store=persistent`),
        ].join("\n"),
      }
    case "macos":
      return {
        note: "macOS works out the MSS from the MTU. Replace utun3 with your interface; this lasts until it restarts.",
        text: `sudo ifconfig utun3 mtu ${mtu}`,
      }
  }
}

export interface PingCommand {
  os: string
  command: string
  // what the reply looks like when the size does not fit
  tooBig: string
}

// a ping that may not be fragmented, at the largest size this path should pass
export function pingCommands(host: string, mtu: number, version: IPVersion): PingCommand[] {
  const size = mtu - IP_HEADER[version] - ICMP_HEADER
  const v6 = version === "v6"
  // macos refuses to send more than this itself, unless told otherwise
  const large = size + ICMP_HEADER > 8192
  return [
    // windows ping can only forbid fragmentation on ipv4
    ...(v6
      ? []
      : [
          {
            os: "Windows",
            command: `ping -4 -f -l ${size} ${host}`,
            tooBig: "Packet needs to be fragmented but DF set",
          },
        ]),
    {
      os: "Linux",
      command: `ping ${v6 ? "-6" : "-4"} -M do -s ${size} ${host}`,
      tooBig: "message too long, or no reply",
    },
    {
      os: "macOS",
      command: v6
        ? `ping6 ${large ? "-b 65535 " : ""}-D -s ${size} ${host}`
        : `${large ? "sudo " : ""}ping -D -s ${size} ${host}`,
      tooBig: "Message too long, or no reply",
    },
    {
      os: "Linux, all in one go",
      command: `tracepath ${v6 ? "-6" : "-4"} -n ${host}`,
      tooBig: "It prints the path MTU itself",
    },
  ]
}
