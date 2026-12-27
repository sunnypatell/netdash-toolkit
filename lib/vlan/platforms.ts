import {
  addressToBigInt,
  bigIntToAddress,
  formatBlock,
  lastAddress,
  type Block,
} from "@/lib/net/cidr"
import { prefixToNetmask } from "@/lib/network-utils"
import { formatVlanIds, vlanRanges } from "@/lib/vlan-utils"
import type { PortLine, Vlan, VlanSubnet } from "./model"
import { nameRun, portNames, runNames, type PortStyle } from "./ports"

export interface VlanPlan {
  vlans: readonly Vlan[]
  ports: readonly PortLine[]
  dns: readonly string[]
}

export interface VlanOutput {
  // vlans, access ports and trunks
  ports: string
  // the address of each vlan on the router or layer 3 switch
  gateways: string
  // empty when the platform has no dhcp server of its own
  dhcp: string
  notes: string[]
}

export interface VlanPlatform {
  id: string
  label: string
  style: PortStyle
  extension: string
  reserved: (id: number) => boolean
  build: (plan: VlanPlan) => VlanOutput
}

interface Pool {
  vlan: Vlan
  // "10", then "10-2" for a second subnet in the same vlan
  key: string
  subnet: VlanSubnet
  network: string
  mask: string
  // every host but the gateway, in one or two runs
  ranges: Array<[low: string, high: string]>
}

const v4 = (vlan: Vlan) => vlan.subnets.filter(({ block }) => block.version === 4)

const poolOf = (vlan: Vlan, subnet: VlanSubnet): Omit<Pool, "key"> | null => {
  const { block, gateway } = subnet
  if (block.version !== 4 || block.prefix > 30) return null
  const address = (value: bigint) => bigIntToAddress(value, 4)
  const first = block.base + 1n
  const last = lastAddress(block) - 1n
  const own = addressToBigInt(gateway)!.value
  const runs: Array<[bigint, bigint]> =
    own < first || own > last
      ? [[first, last]]
      : [
          [first, own - 1n],
          [own + 1n, last],
        ]
  const ranges = runs
    .filter(([low, high]) => low <= high)
    .map(([low, high]): [string, string] => [address(low), address(high)])
  return ranges.length === 0
    ? null
    : { vlan, subnet, network: address(block.base), mask: prefixToNetmask(block.prefix), ranges }
}

const poolsOf = (vlans: readonly Vlan[]): Pool[] =>
  vlans.flatMap((vlan) =>
    v4(vlan)
      .flatMap((subnet) => poolOf(vlan, subnet) ?? [])
      .map((pool, i) => ({ ...pool, key: i === 0 ? `${vlan.id}` : `${vlan.id}-${i + 1}` }))
  )

// the pools of one vlan together, for a server that hangs off the interface
function poolsByVlan(vlans: readonly Vlan[]): Pool[][] {
  const pools = poolsOf(vlans)
  return [...new Set(pools.map((pool) => pool.vlan.id))].map((id) =>
    pools.filter((pool) => pool.vlan.id === id)
  )
}

const withPrefix = (subnet: VlanSubnet) => `${subnet.gateway}/${subnet.block.prefix}`
const maskOf = (block: Block) => prefixToNetmask(block.prefix)
const isV4 = (subnet: VlanSubnet) => subnet.block.version === 4

// a switch takes one word of up to 32 characters
export const safeVlanName = (vlan: Vlan): string =>
  vlan.name
    .trim()
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)

// a repeated name is refused, or on junos makes one vlan out of two
function vlanNames(vlans: readonly Vlan[], unnamed: (id: number) => string = () => "") {
  const taken = new Set(["default"])
  return new Map(
    vlans.map((vlan) => {
      const wanted = safeVlanName(vlan) || unnamed(vlan.id)
      const tail = `-${vlan.id}`
      const name =
        vlan.id !== 1 && taken.has(wanted.toLowerCase())
          ? wanted.slice(0, 32 - tail.length) + tail
          : wanted
      if (name) taken.add(name.toLowerCase())
      return [vlan.id, name]
    })
  )
}

// a port set to a vlan the switch refuses would stay in vlan 1, so it goes too
const withoutReserved = (plan: VlanPlan, reserved: (id: number) => boolean): VlanPlan => ({
  ...plan,
  vlans: plan.vlans.filter((vlan) => !reserved(vlan.id)),
  ports: plan.ports.filter(
    (port) => ![port.access, port.voice, port.native].some((id) => id !== null && reserved(id))
  ),
})

const carries = (port: PortLine, id: number) => port.allowed === "all" || port.allowed.includes(id)

// a cisco trunk with no stated native vlan sends vlan 1 untagged, so the other end has to as well
const nativeOf = (port: PortLine, vlans: readonly Vlan[]): number | null =>
  port.native ?? (vlans.some((vlan) => vlan.id === 1) && carries(port, 1) ? 1 : null)

// text a device or a shell would act on has no place in a description
const plain = (text: string): string => text.replace(/[\u0000-\u001f\u007f"\\?$`]+/g, " ").trim()

const noteText = (port: PortLine): string => plain(port.note).slice(0, 80)

const lines = (rows: ReadonlyArray<string | false | null>): string => {
  const kept = rows.filter((row) => row !== false && row !== null)
  return kept.length > 0 ? `${kept.join("\n")}\n` : ""
}

// a long allowed list has to be entered in pieces on ios
function allowedPieces(ids: readonly number[], limit = 40): string[] {
  const ranges = vlanRanges(ids)
  const pieces: string[] = []
  for (let i = 0; i < ranges.length; i += limit) {
    pieces.push(ranges.slice(i, i + limit).join(","))
  }
  return pieces
}

const RENAMED_SPACES =
  "Names keep letters, digits, dots and hyphens; anything else became a hyphen."
const REPEATED_NAME =
  "A switch takes each VLAN name once, and VLAN 1 is already called default, so a repeated name has its VLAN ID added."

function commonNotes(
  { vlans, ports }: VlanPlan,
  platform: { label: string; style: PortStyle },
  // only for a config that carries the names
  names?: ReadonlyMap<number, string>
) {
  const translated = ports.some((port) =>
    port.runs.some((run) => nameRun(run, platform.style).changed)
  )
  const named = names ? vlans.filter((vlan) => vlan.name) : []
  const renamed = named.some((vlan) => safeVlanName(vlan) !== vlan.name.slice(0, 32))
  const repeated = named.some((vlan) => names!.get(vlan.id) !== safeVlanName(vlan))
  return [
    ...(translated
      ? [`Port names were turned into ${platform.label} names. Check them against your switch.`]
      : []),
    ...(renamed ? [RENAMED_SPACES] : []),
    ...(repeated ? [REPEATED_NAME] : []),
  ]
}

const voicePorts = (ports: readonly PortLine[]) => ports.some((port) => port.voice !== null)
const VOICE_AS_TAG =
  "A phone port is written as the data VLAN untagged and the voice VLAN tagged, so the phone has to tag its own traffic."

const ciscoReserved = (id: number) => id >= 1002 && id <= 1005

function iosRange(port: PortLine): string[] {
  const parts = port.runs.map((run) => {
    const { stem, from, to } = nameRun(run, "ios")
    return from === null ? stem : from === to ? `${stem}${from}` : `${stem}${from} - ${to}`
  })
  const single = parts.length === 1 && !parts[0].includes(" - ")
  if (single) return [`interface ${parts[0]}`]
  // one command takes five ranges
  const heads: string[] = []
  for (let i = 0; i < parts.length; i += 5) {
    heads.push(`interface range ${parts.slice(i, i + 5).join(" , ")}`)
  }
  return heads
}

function buildIos(whole: VlanPlan): VlanOutput {
  const plan = withoutReserved(whole, ciscoReserved)
  const { vlans } = plan
  const names = vlanNames(vlans)
  const out: string[] = []
  // the switch refuses a new name for vlan 1
  for (const vlan of vlans.filter((item) => item.id !== 1)) {
    const name = names.get(vlan.id)
    out.push(`vlan ${vlan.id}`, ...(name ? [` name ${name}`] : []), "!")
  }
  for (const port of plan.ports) {
    const note = noteText(port)
    const body = [...(note ? [` description ${note}`] : [])]
    if (port.mode === "access") {
      body.push(" switchport mode access", ` switchport access vlan ${port.access}`)
      if (port.voice !== null) body.push(` switchport voice vlan ${port.voice}`)
    } else {
      if (port.native !== null) body.push(` switchport trunk native vlan ${port.native}`)
      if (port.allowed !== "all") {
        allowedPieces(port.allowed).forEach((piece, index) =>
          body.push(` switchport trunk allowed vlan ${index > 0 ? "add " : ""}${piece}`)
        )
      }
      body.push(" switchport mode trunk")
    }
    for (const head of iosRange(port)) out.push(head, ...body, "!")
  }

  const routed = vlans.filter((vlan) => vlan.subnets.length > 0)
  const six = routed.some((vlan) => vlan.subnets.some((subnet) => !isV4(subnet)))
  const gateways = routed.flatMap((vlan) => {
    let first = true
    return [
      `interface Vlan${vlan.id}`,
      ...vlan.subnets.map((subnet) => {
        if (!isV4(subnet)) return ` ipv6 address ${withPrefix(subnet)}`
        const secondary = first ? "" : " secondary"
        first = false
        return ` ip address ${subnet.gateway} ${maskOf(subnet.block)}${secondary}`
      }),
      " no shutdown",
      "!",
    ]
  })
  // ios only hands out a secondary subnet from the pool that holds the primary one
  const dhcp = poolsByVlan(vlans).flatMap(([first, ...more]) => [
    ...[first, ...more].map(({ subnet }) => `ip dhcp excluded-address ${subnet.gateway}`),
    `ip dhcp pool VLAN${first.vlan.id}`,
    ` network ${first.network} ${first.mask}`,
    ` default-router ${first.subnet.gateway}`,
    ...(plan.dns.length > 0 ? [` dns-server ${plan.dns.join(" ")}`] : []),
    ...more.flatMap(({ subnet, network, mask }) => [
      ` network ${network} ${mask} secondary`,
      `  override default-router ${subnet.gateway}`,
    ]),
    "!",
  ])
  return {
    ports: lines(out),
    gateways: lines(
      gateways.length > 0 ? ["ip routing", six && "ipv6 unicast-routing", "!", ...gateways] : []
    ),
    dhcp: lines(dhcp),
    notes: [
      ...commonNotes(plan, IOS, names),
      ...(plan.ports.some((port) => port.mode === "trunk")
        ? [
            "A switch that also speaks ISL, such as a 3750, needs switchport trunk encapsulation dot1q before switchport mode trunk.",
          ]
        : []),
    ],
  }
}

// runs that share a stem go in one name: Ethernet1-4,9
function runText(port: PortLine, style: PortStyle): string[] {
  const groups = new Map<string, string[]>()
  for (const run of port.runs) {
    const { stem, from, to } = nameRun(run, style)
    const numbers = from === null ? "" : from === to ? String(from) : `${from}-${to}`
    groups.set(stem, [...(groups.get(stem) ?? []), numbers])
  }
  return [...groups].map(([stem, numbers]) => stem + numbers.join(","))
}

function buildIndented(
  plan: VlanPlan,
  style: "nxos" | "eos",
  indent: string,
  names: ReadonlyMap<number, string>
): { ports: string[]; gateways: string[] } {
  const { vlans } = plan
  const ports: string[] = []
  for (const vlan of vlans.filter((item) => item.id !== 1)) {
    const name = names.get(vlan.id)
    ports.push(`vlan ${vlan.id}`, ...(name ? [`${indent}name ${name}`] : []))
  }
  for (const port of plan.ports) {
    const note = noteText(port)
    const body = [...(note ? [`${indent}description ${note}`] : []), `${indent}switchport`]
    if (port.mode === "access" && port.voice === null) {
      body.push(`${indent}switchport mode access`, `${indent}switchport access vlan ${port.access}`)
    } else {
      const native = port.mode === "access" ? port.access : port.native
      const allowed = port.mode === "access" ? [port.access!, port.voice!] : port.allowed
      if (native !== null) body.push(`${indent}switchport trunk native vlan ${native}`)
      if (allowed !== "all") {
        allowedPieces(allowed).forEach((piece, index) =>
          body.push(`${indent}switchport trunk allowed vlan ${index > 0 ? "add " : ""}${piece}`)
        )
      }
      body.push(`${indent}switchport mode trunk`)
    }
    for (const name of runText(port, style)) ports.push(`interface ${name}`, ...body)
  }
  const gateways = vlans
    .filter((vlan) => vlan.subnets.length > 0)
    .flatMap((vlan) => {
      let first = true
      return [
        `interface Vlan${vlan.id}`,
        ...vlan.subnets.map((subnet) => {
          if (!isV4(subnet)) return `${indent}ipv6 address ${withPrefix(subnet)}`
          const secondary = first ? "" : " secondary"
          first = false
          return `${indent}ip address ${withPrefix(subnet)}${secondary}`
        }),
        `${indent}no shutdown`,
      ]
    })
  return { ports, gateways }
}

const nxosReserved = (id: number) => ciscoReserved(id) || (id >= 3968 && id <= 4094)

function buildNxos(whole: VlanPlan): VlanOutput {
  const plan = withoutReserved(whole, nxosReserved)
  const names = vlanNames(plan.vlans)
  const { ports, gateways } = buildIndented(plan, "nxos", "  ", names)
  return {
    ports: lines(ports),
    gateways: lines(gateways.length > 0 ? ["feature interface-vlan", ...gateways] : []),
    dhcp: "",
    notes: [
      ...commonNotes(plan, NXOS, names),
      ...(voicePorts(plan.ports) ? [VOICE_AS_TAG] : []),
      "NX-OS has no DHCP server. Turn on feature dhcp and point ip dhcp relay address at yours.",
    ],
  }
}

function buildEos(plan: VlanPlan): VlanOutput {
  const names = vlanNames(plan.vlans)
  const { ports, gateways } = buildIndented(plan, "eos", "   ", names)
  const pools = poolsOf(plan.vlans)
  const served = [...new Set(pools.map((pool) => pool.vlan.id))]
  const dhcp =
    pools.length === 0
      ? []
      : [
          "dhcp server",
          ...pools.flatMap(({ subnet, ranges }) => [
            `   subnet ${formatBlock(subnet.block)}`,
            ...ranges.map(([low, high]) => `      range ${low} ${high}`),
            ...(plan.dns.length > 0 ? [`      dns server ${plan.dns.join(" ")}`] : []),
            `      default-gateway ${subnet.gateway}`,
          ]),
          ...served.flatMap((id) => [`interface Vlan${id}`, "   dhcp server ipv4"]),
        ]
  const six = plan.vlans.some((vlan) => vlan.subnets.some((subnet) => !isV4(subnet)))
  return {
    ports: lines(ports),
    gateways: lines(
      gateways.length > 0 ? ["ip routing", six && "ipv6 unicast-routing", ...gateways] : []
    ),
    dhcp: lines(dhcp),
    notes: [...commonNotes(plan, EOS, names), ...(voicePorts(plan.ports) ? [VOICE_AS_TAG] : [])],
  }
}

function buildJunos(plan: VlanPlan): VlanOutput {
  const names = vlanNames(plan.vlans, (id) => `vlan${id}`)
  const member = (id: number) => (id === 1 ? "default" : (names.get(id) ?? String(id)))
  const out: string[] = plan.vlans
    .filter((vlan) => vlan.id !== 1)
    .map((vlan) => `set vlans ${member(vlan.id)} vlan-id ${vlan.id}`)

  plan.ports.forEach((port, index) => {
    const all = portNames(port.runs, "junos")
    const group = `ports-${index + 1}`
    const at =
      all.length === 1 ? `set interfaces ${all[0]}` : `set interfaces interface-range ${group}`
    if (all.length > 1) {
      for (const run of port.runs) {
        const named = nameRun(run, "junos")
        const [first, last] = [runNames(named)[0], runNames(named).at(-1)!]
        out.push(
          first === last ? `${at} member ${first}` : `${at} member-range ${first} to ${last}`
        )
      }
    }
    const note = noteText(port)
    if (note) out.push(`${at} description "${note}"`)
    const switching = `${at} unit 0 family ethernet-switching`
    if (port.mode === "access") {
      out.push(
        `${switching} interface-mode access`,
        `${switching} vlan members ${member(port.access!)}`
      )
      if (port.voice !== null) {
        for (const name of all) {
          out.push(`set switch-options voip interface ${name}.0 vlan ${member(port.voice)}`)
        }
      }
      return
    }
    out.push(`${switching} interface-mode trunk`)
    const native = nativeOf(port, plan.vlans)
    if (native !== null) out.push(`${at} native-vlan-id ${native}`)
    out.push(
      ...(port.allowed === "all"
        ? [`${switching} vlan members all`]
        : vlanRanges(port.allowed).map((range) => `${switching} vlan members ${range}`))
    )
  })

  const gateways = plan.vlans
    .filter((vlan) => vlan.subnets.length > 0)
    .flatMap((vlan) => [
      `set vlans ${member(vlan.id)} l3-interface irb.${vlan.id}`,
      ...vlan.subnets.map(
        (subnet) =>
          `set interfaces irb unit ${vlan.id} family ${isV4(subnet) ? "inet" : "inet6"} address ${withPrefix(subnet)}`
      ),
    ])
  const pools = poolsOf(plan.vlans)
  const dhcp = pools.flatMap(({ vlan, key, subnet, ranges }) => {
    const served =
      key === `${vlan.id}`
        ? [`set system services dhcp-local-server group VLANS interface irb.${vlan.id}`]
        : []
    const pool = `set access address-assignment pool VLAN${key} family inet`
    return [
      ...served,
      `${pool} network ${formatBlock(subnet.block)}`,
      ...ranges.flatMap(([low, high], i) => [
        `${pool} range R${i + 1} low ${low}`,
        `${pool} range R${i + 1} high ${high}`,
      ]),
      `${pool} dhcp-attributes router ${subnet.gateway}`,
      ...plan.dns.map((server) => `${pool} dhcp-attributes name-server ${server}`),
    ]
  })
  return {
    ports: lines(out),
    gateways: lines(gateways),
    dhcp: lines(dhcp),
    notes: [
      ...commonNotes(plan, JUNOS, names),
      "This is the ELS style that EX and QFX switches use from Junos 13.2 and 14.1.",
      "A port that already has family inet has to lose it first: delete interfaces ge-0/0/0 unit 0.",
    ],
  }
}

function buildCx(plan: VlanPlan): VlanOutput {
  const names = vlanNames(plan.vlans)
  const out: string[] = []
  for (const vlan of plan.vlans.filter((item) => item.id !== 1)) {
    const name = names.get(vlan.id)
    out.push(`vlan ${vlan.id}`, ...(name ? [`    name ${name}`] : []))
  }
  for (const port of plan.ports) {
    const note = noteText(port)
    const body = ["    no shutdown", ...(note ? [`    description ${note}`] : []), "    no routing"]
    if (port.mode === "access" && port.voice === null) body.push(`    vlan access ${port.access}`)
    else {
      const native = port.mode === "access" ? port.access : port.native
      const allowed = port.mode === "access" ? [port.access!, port.voice!] : port.allowed
      body.push(
        ...(native !== null ? [`    vlan trunk native ${native}`] : []),
        `    vlan trunk allowed ${allowed === "all" ? "all" : formatVlanIds(allowed)}`
      )
    }
    const heads = port.runs.map((run) => {
      const { stem, from, to } = nameRun(run, "cx")
      return from === null
        ? stem
        : from === to
          ? `${stem}${from}`
          : `${stem}${from}-${stem.replace("lag ", "")}${to}`
    })
    for (const head of heads) out.push(`interface ${head}`, ...body)
  }
  const gateways = plan.vlans
    .filter((vlan) => vlan.subnets.length > 0)
    .flatMap((vlan) => {
      let first = true
      return [
        `interface vlan ${vlan.id}`,
        ...vlan.subnets.map((subnet) => {
          if (!isV4(subnet)) return `    ipv6 address ${withPrefix(subnet)}`
          const secondary = first ? "" : " secondary"
          first = false
          return `    ip address ${withPrefix(subnet)}${secondary}`
        }),
      ]
    })
  const pools = poolsOf(plan.vlans)
  const dhcp =
    pools.length === 0
      ? []
      : [
          "dhcp-server vrf default",
          ...pools.flatMap(({ key, subnet, ranges }) => [
            `    pool VLAN${key}`,
            ...ranges.map(
              ([low, high]) => `        range ${low} ${high} prefix-len ${subnet.block.prefix}`
            ),
            `        default-router ${subnet.gateway}`,
            ...(plan.dns.length > 0 ? [`        dns-server ${plan.dns.join(" ")}`] : []),
            "        exit",
          ]),
          "    enable",
        ]
  return {
    ports: lines(out),
    gateways: lines(gateways),
    dhcp: lines(dhcp),
    notes: [
      ...commonNotes(plan, CX, names),
      ...(voicePorts(plan.ports) ? [VOICE_AS_TAG] : []),
      ...(dhcp.length > 0 ? ["Not every AOS-CX model has the DHCP server."] : []),
    ],
  }
}

function buildAosS(plan: VlanPlan): VlanOutput {
  const listed = new Set(plan.vlans.map((vlan) => vlan.id))
  const names = vlanNames(plan.vlans)
  // both ends of a range carry the stack member: 2/1-2/5
  const portText = (ports: readonly PortLine[]) =>
    ports
      .flatMap((port) => port.runs)
      .map((run) => {
        const { stem, from, to } = nameRun(run, "aos-s")
        return from === null ? stem : `${stem}${from}${from === to ? "" : `-${stem}${to}`}`
      })
      .join(",")
  const out = plan.vlans.flatMap((vlan) => {
    const { id } = vlan
    const untagged = plan.ports.filter((port) =>
      port.mode === "access" ? port.access === id : port.native === id
    )
    const tagged = plan.ports.filter((port) =>
      port.mode === "access"
        ? port.voice === id
        : port.native !== id &&
          // a trunk with no native keeps vlan 1 untagged, as it left the factory
          !(id === 1 && port.native === null) &&
          carries(port, id)
    )
    const name = names.get(id)
    return [
      `vlan ${id}`,
      ...(name ? [`   name "${name}"`] : []),
      ...(untagged.length > 0 ? [`   untagged ${portText(untagged)}`] : []),
      ...(tagged.length > 0 ? [`   tagged ${portText(tagged)}`] : []),
      ...(plan.ports.some((port) => port.voice === id) ? ["   voice"] : []),
      "   exit",
    ]
  })
  const named = plan.ports.flatMap((port) => {
    const note = noteText(port).slice(0, 64)
    return note ? [`interface ${portText([port])}`, `   name "${note}"`, "   exit"] : []
  })
  const gateways = plan.vlans
    .filter((vlan) => vlan.subnets.length > 0)
    .flatMap((vlan) => [
      `vlan ${vlan.id}`,
      ...vlan.subnets.map((subnet) =>
        isV4(subnet)
          ? `   ip address ${subnet.gateway} ${maskOf(subnet.block)}`
          : `   ipv6 address ${withPrefix(subnet)}`
      ),
      "   exit",
    ])
  const pools = poolsOf(plan.vlans)
  const dhcp = pools.flatMap(({ vlan, key, subnet, network, mask, ranges }) => [
    `dhcp-server pool "VLAN${key}"`,
    "   authoritative",
    `   default-router "${subnet.gateway}"`,
    ...(plan.dns.length > 0 ? [`   dns-server "${plan.dns.join(",")}"`] : []),
    `   network ${network} ${mask}`,
    ...ranges.map(([low, high]) => `   range ${low} ${high}`),
    "   exit",
    `vlan ${vlan.id}`,
    "   dhcp-server",
    "   exit",
  ])
  const unlisted = plan.ports.some((port) =>
    [port.access, port.voice, port.native].some((id) => id !== null && id !== 1 && !listed.has(id))
  )
  return {
    ports: lines([...out, ...named]),
    gateways: lines(gateways.length > 0 ? ["ip routing", ...gateways] : []),
    dhcp: lines(dhcp.length > 0 ? [...dhcp, "dhcp-server enable"] : []),
    notes: [
      ...commonNotes(plan, AOS_S, names),
      "ArubaOS-S, once ProCurve, puts ports into VLANs instead of VLANs onto ports.",
      ...(unlisted
        ? ["A VLAN missing from your list has no block here, so its ports are left out."]
        : []),
    ],
  }
}

function buildRouteros(plan: VlanPlan): VlanOutput {
  const quoted = (text: string) => `"${text}"`
  const expand = plan.ports.map((port) => ({
    port,
    names: portNames(port.runs, "routeros"),
    pvid: port.mode === "access" ? port.access : nativeOf(port, plan.vlans),
  }))
  const bridgePorts = expand.flatMap(({ port, names, pvid }) => {
    const frames =
      port.mode === "access" && port.voice === null
        ? "admit-only-untagged-and-priority-tagged"
        : pvid === null
          ? "admit-only-vlan-tagged"
          : "admit-all"
    const note = noteText(port)
    return names.map(
      (name) =>
        `add bridge=bridge1 interface=${name}${pvid === null ? "" : ` pvid=${pvid}`} frame-types=${frames}${note ? ` comment=${quoted(note)}` : ""}`
    )
  })
  const table = plan.vlans.flatMap(({ id, subnets }) => {
    const tagged = expand.flatMap(({ port, names, pvid }) =>
      (port.mode === "access" ? port.voice === id : pvid !== id && carries(port, id)) ? names : []
    )
    // the router itself has to be a member before it can hold an address in the vlan
    const members = [...(subnets.length > 0 ? ["bridge1"] : []), ...tagged]
    const untagged = expand.flatMap(({ names, pvid }) => (pvid === id ? names : []))
    if (members.length === 0 && untagged.length === 0) return []
    return [
      `add bridge=bridge1 vlan-ids=${id}${members.length > 0 ? ` tagged=${members.join(",")}` : ""}${untagged.length > 0 ? ` untagged=${untagged.join(",")}` : ""}`,
    ]
  })
  const routed = plan.vlans.filter((vlan) => vlan.subnets.length > 0)
  const address = (four: boolean) =>
    routed.flatMap((vlan) =>
      vlan.subnets
        .filter((subnet) => isV4(subnet) === four)
        .map((subnet) => `add address=${withPrefix(subnet)} interface=vlan${vlan.id}`)
    )
  const six = address(false)
  const four = address(true)
  const pools = poolsOf(plan.vlans)
  const served = poolsByVlan(plan.vlans)
  return {
    ports: lines([
      "/interface bridge",
      "add name=bridge1 vlan-filtering=no",
      ...(bridgePorts.length > 0 ? ["/interface bridge port", ...bridgePorts] : []),
      ...(table.length > 0 ? ["/interface bridge vlan", ...table] : []),
      "/interface bridge",
      "set bridge1 vlan-filtering=yes",
    ]),
    gateways: lines(
      routed.length === 0
        ? []
        : [
            "/interface vlan",
            ...routed.map((vlan) => `add name=vlan${vlan.id} interface=bridge1 vlan-id=${vlan.id}`),
            ...(four.length > 0 ? ["/ip address", ...four] : []),
            ...(six.length > 0 ? ["/ipv6 address", ...six] : []),
          ]
    ),
    dhcp: lines(
      pools.length === 0
        ? []
        : [
            "/ip pool",
            ...served.map(
              (group) =>
                `add name=pool${group[0].vlan.id} ranges=${group.flatMap(({ ranges }) => ranges.map((run) => run.join("-"))).join(",")}`
            ),
            "/ip dhcp-server",
            // an interface takes one server
            ...served.map(
              ([{ vlan }]) =>
                `add name=dhcp${vlan.id} interface=vlan${vlan.id} address-pool=pool${vlan.id} disabled=no`
            ),
            "/ip dhcp-server network",
            ...pools.map(
              ({ subnet }) =>
                `add address=${formatBlock(subnet.block)} gateway=${subnet.gateway}${plan.dns.length > 0 ? ` dns-server=${plan.dns.join(",")}` : ""}`
            ),
          ]
    ),
    notes: [
      ...commonNotes(plan, ROUTEROS),
      "Turning on vlan-filtering can cut you off. Connect through a port outside the bridge, or press Ctrl+X for safe mode first.",
      "If your ports are already in a bridge, use its name and leave out the first add.",
    ],
  }
}

function buildBridge(plan: VlanPlan): VlanOutput {
  const out = ["ip link add name br0 type bridge vlan_filtering 1 vlan_default_pvid 0"]
  for (const port of plan.ports) {
    for (const name of portNames(port.runs, "linux")) {
      out.push(`ip link set dev ${name} master br0`, `ip link set dev ${name} up`)
      const untagged = port.mode === "access" ? port.access : nativeOf(port, plan.vlans)
      if (untagged !== null) out.push(`bridge vlan add dev ${name} vid ${untagged} pvid untagged`)
      const tagged =
        port.mode === "access"
          ? port.voice === null
            ? []
            : [port.voice]
          : port.allowed === "all"
            ? plan.vlans.map((vlan) => vlan.id)
            : port.allowed
      for (const range of vlanRanges(tagged.filter((id) => id !== untagged))) {
        out.push(`bridge vlan add dev ${name} vid ${range}`)
      }
    }
  }
  out.push("ip link set dev br0 up")
  const routed = plan.vlans.filter((vlan) => vlan.subnets.length > 0)
  const gateways = routed.flatMap((vlan) => [
    `bridge vlan add dev br0 vid ${vlan.id} self`,
    `ip link add link br0 name br0.${vlan.id} type vlan id ${vlan.id}`,
    ...vlan.subnets.map((subnet) => `ip address add ${withPrefix(subnet)} dev br0.${vlan.id}`),
    `ip link set dev br0.${vlan.id} up`,
  ])
  const six = routed.some((vlan) => vlan.subnets.some((subnet) => !isV4(subnet)))
  return {
    ports: lines(out),
    gateways: lines(
      routed.length === 0
        ? []
        : [
            ...gateways,
            "sysctl -w net.ipv4.ip_forward=1",
            six && "sysctl -w net.ipv6.conf.all.forwarding=1",
          ]
    ),
    dhcp: dnsmasq(plan),
    notes: [
      ...commonNotes(plan, BRIDGE),
      "These commands last until the next reboot. Put them in your network manager's own files to keep them.",
      ...dnsmasqNote(plan),
    ],
  }
}

const dnsmasqNote = (plan: VlanPlan): string[] =>
  poolsOf(plan.vlans).length > 0 ? ["The DHCP lines are for dnsmasq."] : []

// tags tie each range to its own router option
const dnsmasq = (plan: VlanPlan): string =>
  lines(
    poolsOf(plan.vlans).flatMap(({ key, subnet, mask, ranges }) => [
      ...ranges.map(([low, high]) => `dhcp-range=set:vlan${key},${low},${high},${mask},12h`),
      `dhcp-option=tag:vlan${key},option:router,${subnet.gateway}`,
      ...(plan.dns.length > 0
        ? [`dhcp-option=tag:vlan${key},option:dns-server,${plan.dns.join(",")}`]
        : []),
    ])
  )

function buildNetplan(plan: VlanPlan): VlanOutput {
  const trunk = plan.ports.find((port) => port.mode === "trunk")
  const parent = trunk ? portNames(trunk.runs, "linux")[0] : "eth0"
  const onTrunk = plan.vlans.filter((vlan) => !trunk || carries(trunk, vlan.id))
  // the native vlan has no tag, so its addresses belong on the port itself
  const native = trunk?.native ?? 1
  const untagged = onTrunk.find((vlan) => vlan.id === native)
  const tagged = onTrunk.filter((vlan) => vlan !== untagged)
  const missing = plan.vlans
    .filter((vlan) => vlan.subnets.length > 0 && !onTrunk.includes(vlan))
    .map((vlan) => vlan.id)
  const addresses = ({ subnets }: Vlan) =>
    subnets.length > 0
      ? ["      addresses:", ...subnets.map((subnet) => `        - "${withPrefix(subnet)}"`)]
      : []
  const file = (withAddresses: boolean) => {
    const own = withAddresses && untagged ? addresses(untagged) : []
    return tagged.length === 0 && own.length === 0
      ? ""
      : lines([
          "network:",
          "  version: 2",
          "  ethernets:",
          ...(own.length > 0 ? [`    ${parent}:`, ...own] : [`    ${parent}: {}`]),
          ...(tagged.length > 0 ? ["  vlans:"] : []),
          ...tagged.flatMap((vlan) => [
            `    vlan${vlan.id}:`,
            `      id: ${vlan.id}`,
            `      link: ${parent}`,
            ...(withAddresses ? addresses(vlan) : []),
          ]),
        ])
  }
  return {
    ports: file(false),
    gateways: onTrunk.some((vlan) => vlan.subnets.length > 0) ? file(true) : "",
    dhcp: dnsmasq({ ...plan, vlans: onTrunk }),
    notes: [
      `This is for a host on the trunk, not for a switch: ${parent} carries each VLAN tagged${untagged ? `, except VLAN ${native}, which has no tag and sits on ${parent} itself` : ""}, and access ports are left out.`,
      ...(missing.length > 0
        ? [
            `${parent} does not allow VLAN${missing.length === 1 ? "" : "s"} ${formatVlanIds(missing).replaceAll(",", ", ")}, so ${missing.length === 1 ? "it is" : "they are"} left out.`,
          ]
        : []),
      "Use one of the two files, not both. The second one makes this host the gateway.",
      ...dnsmasqNote({ ...plan, vlans: onTrunk }),
    ],
  }
}

function buildUnifi(plan: VlanPlan): VlanOutput {
  const title = (id: number) => {
    const vlan = plan.vlans.find((item) => item.id === id)
    if (id === 1) return "Default (1)"
    return vlan?.name ? `${plain(vlan.name)} (${id})` : `VLAN ${id}`
  }
  const networks = plan.vlans
    .filter((vlan) => vlan.id !== 1)
    .map((vlan) => {
      const subnet = v4(vlan)[0]
      return `- ${plain(vlan.name) || `VLAN ${vlan.id}`}: VLAN ID ${vlan.id}${subnet ? `, host address ${withPrefix(subnet)}` : ""}`
    })
  const ports = plan.ports.flatMap((port) => {
    const note = noteText(port)
    const names = runText(port, "unifi").join(", ")
    const native = port.mode === "access" ? port.access! : (port.native ?? 1)
    const tagged =
      port.mode === "access"
        ? port.voice === null
          ? "Block All"
          : `Custom, ${title(port.voice)}`
        : port.allowed === "all"
          ? "Allow All"
          : `Custom, ${port.allowed
              .filter((id) => id !== native)
              .map(title)
              .join(", ")}`
    return [
      `- ${names[0].toUpperCase()}${names.slice(1)}${note ? ` (${note})` : ""}`,
      `  Native VLAN / Network: ${title(native)}`,
      `  Tagged VLAN Management: ${tagged}`,
    ]
  })
  const pools = poolsOf(plan.vlans)
  return {
    ports: lines([
      "Settings > Networks > New Virtual Network",
      ...networks,
      "",
      "UniFi Devices > your switch > Port Manager",
      ...ports,
    ]),
    gateways: "",
    dhcp: lines(
      pools.length === 0
        ? []
        : [
            "Settings > Networks > the network > DHCP",
            ...pools.map(
              ({ vlan, ranges }) =>
                `- ${plain(vlan.name) || `VLAN ${vlan.id}`}: DHCP Server, range ${ranges.map((run) => run.join(" to ")).join(" and ")}${plan.dns.length > 0 ? `, DNS ${plan.dns.join(", ")}` : ""}`
            ),
          ]
    ),
    notes: [
      "UniFi is set up in its app, so these are the values to enter. Menu names move between versions.",
      "The host address is the gateway only when a UniFi gateway runs the network. With another router, choose Third-party Gateway.",
    ],
  }
}

const any = () => false

const IOS: VlanPlatform = {
  id: "cisco-ios",
  label: "Cisco IOS and IOS-XE",
  style: "ios",
  extension: "txt",
  reserved: ciscoReserved,
  build: buildIos,
}
const NXOS: VlanPlatform = {
  id: "cisco-nxos",
  label: "Cisco NX-OS",
  style: "nxos",
  extension: "txt",
  reserved: nxosReserved,
  build: buildNxos,
}
const EOS: VlanPlatform = {
  id: "arista-eos",
  label: "Arista EOS",
  style: "eos",
  extension: "txt",
  reserved: any,
  build: buildEos,
}
const JUNOS: VlanPlatform = {
  id: "juniper-junos",
  label: "Juniper Junos",
  style: "junos",
  extension: "txt",
  reserved: any,
  build: buildJunos,
}
const CX: VlanPlatform = {
  id: "aruba-cx",
  label: "Aruba AOS-CX",
  style: "cx",
  extension: "txt",
  reserved: any,
  build: buildCx,
}
const AOS_S: VlanPlatform = {
  id: "aruba-aos-s",
  label: "Aruba and HP ProCurve",
  style: "aos-s",
  extension: "txt",
  reserved: any,
  build: buildAosS,
}
const ROUTEROS: VlanPlatform = {
  id: "mikrotik-routeros",
  label: "MikroTik RouterOS",
  style: "routeros",
  extension: "rsc",
  reserved: any,
  build: buildRouteros,
}
const BRIDGE: VlanPlatform = {
  id: "linux-bridge",
  label: "Linux bridge",
  style: "linux",
  extension: "sh",
  reserved: any,
  build: buildBridge,
}
const NETPLAN: VlanPlatform = {
  id: "netplan",
  label: "Netplan",
  style: "linux",
  extension: "yaml",
  reserved: any,
  build: buildNetplan,
}
const UNIFI: VlanPlatform = {
  id: "unifi",
  label: "UniFi steps",
  style: "unifi",
  extension: "txt",
  reserved: any,
  build: buildUnifi,
}

export const VLAN_PLATFORMS: readonly VlanPlatform[] = [
  IOS,
  NXOS,
  EOS,
  JUNOS,
  CX,
  AOS_S,
  ROUTEROS,
  BRIDGE,
  NETPLAN,
  UNIFI,
]

export const vlanPlatform = (id: string): VlanPlatform =>
  VLAN_PLATFORMS.find((platform) => platform.id === id) ?? IOS
