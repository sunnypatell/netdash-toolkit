import { formatBlock } from "@/lib/net/cidr"
import { intToIpv4 } from "@/lib/network-utils"
import {
  allPassive,
  areaNumber,
  interfacesOf,
  networksOf,
  type IgpLine,
  type IgpOutput,
  type InterfaceLine,
} from "./igp"
import { withWildcard, type LineProblem } from "./lines"
import { OSPF_DEFAULT_REFERENCE } from "./metrics"

export const AREA_TYPES = ["standard", "stub", "totally-stub", "nssa", "totally-nssa"] as const
export type AreaType = (typeof AREA_TYPES)[number]

export const AREA_LABELS: Record<AreaType, string> = {
  standard: "Standard",
  stub: "Stub",
  "totally-stub": "Totally stubby",
  nssa: "NSSA",
  "totally-nssa": "Totally NSSA",
}

export interface OspfPlan {
  process: number
  routerId: string
  referenceMbps: number
  lines: readonly IgpLine[]
  // by area number, so 1 and 0.0.0.1 are the same area
  areas: ReadonlyMap<number, AreaType>
  originate: boolean
  redistributeStatic: boolean
  redistributeConnected: boolean
}

export interface OspfPlatform {
  id: string
  label: string
  example: string
  names: RegExp
  // a small working network, shown until something is typed
  sample: string
  build: (plan: OspfPlan) => IgpOutput
}

// "1:stub,2:nssa" in the link
export function readAreaTypes(text: string): Map<number, AreaType> {
  const types = new Map<number, AreaType>()
  for (const part of text.split(",")) {
    const [area, type] = part.split(":")
    const number = areaNumber(area?.trim() ?? "")
    const known = AREA_TYPES.find((item) => item === type?.trim())
    // the backbone is always a standard area, rfc 2328 section 3.6
    if (number !== null && number !== 0 && known && known !== "standard") types.set(number, known)
  }
  return types
}

export const writeAreaTypes = (types: ReadonlyMap<number, AreaType>): string =>
  [...types].map(([area, type]) => `${area}:${type}`).join(",")

export const areasOf = (lines: readonly IgpLine[]): number[] =>
  [
    ...new Set(lines.flatMap((line) => (line.area === null ? [] : (areaNumber(line.area) ?? [])))),
  ].sort((a, b) => a - b)

const text = (rows: readonly string[]): string => (rows.length > 0 ? `${rows.join("\n")}\n` : "")

// the areas in use that are not plain ones
const special = (plan: OspfPlan): Array<[number, AreaType]> =>
  areasOf(plan.lines).flatMap((area): Array<[number, AreaType]> => {
    const type = plan.areas.get(area)
    return type && type !== "standard" ? [[area, type]] : []
  })

const AREA_COMMAND: Record<AreaType, string> = {
  standard: "",
  stub: "stub",
  "totally-stub": "stub no-summary",
  nssa: "nssa",
  "totally-nssa": "nssa no-summary",
}

const reference = (plan: OspfPlan, usual = OSPF_DEFAULT_REFERENCE): string[] =>
  plan.referenceMbps === usual ? [] : [`auto-cost reference-bandwidth ${plan.referenceMbps}`]

function passiveLines(plan: OspfPlan): string[] {
  const named = interfacesOf(plan.lines)
  return allPassive(plan.lines)
    ? [
        "passive-interface default",
        ...named.filter((item) => !item.passive).map((item) => `no passive-interface ${item.name}`),
      ]
    : named.filter((item) => item.passive).map((item) => `passive-interface ${item.name}`)
}

const indent = (rows: readonly string[], by: string): string[] => rows.map((row) => by + row)

const keyLines = (item: InterfaceLine, clear: string): string[] =>
  item.key === null
    ? []
    : item.key.type === "md5"
      ? [
          "ip ospf authentication message-digest",
          `ip ospf message-digest-key ${item.key.id} md5 ${clear}${item.key.key}`,
        ]
      : ["ip ospf authentication", `ip ospf authentication-key ${clear}${item.key.key}`]

const commonInterface = (item: InterfaceLine, clear: string): string[] => [
  ...(item.cost !== null ? [`ip ospf cost ${item.cost}`] : []),
  ...(item.pointToPoint ? ["ip ospf network point-to-point"] : []),
  ...keyLines(item, clear),
]

const ios: OspfPlatform = {
  id: "cisco-ios",
  sample: "10.0.12.0/30 area 0\n10.0.10.0/24 area 1\nVlan10 passive",
  label: "Cisco IOS and IOS-XE",
  example: "Gi0/1",
  names:
    /^(?:[a-z-]*(?:ethernet|gige)|gi|te|twe|fa|fo|hu|vl|vlan|lo|loopback|tu|tunnel|po|se|serial|bdi)[\d/.:]+$|^port-channel\d/i,
  build: (plan) => ({
    text: text([
      `router ospf ${plan.process}`,
      ...indent(
        [
          ...(plan.routerId ? [`router-id ${plan.routerId}`] : []),
          ...reference(plan),
          ...special(plan).map(([area, type]) => `area ${area} ${AREA_COMMAND[type]}`),
          ...(plan.redistributeStatic ? ["redistribute static subnets"] : []),
          ...(plan.redistributeConnected ? ["redistribute connected subnets"] : []),
          ...passiveLines(plan),
          ...networksOf(plan.lines).map(
            (line) => `network ${withWildcard(line.block)} area ${line.area}`
          ),
          ...(plan.originate ? ["default-information originate"] : []),
        ],
        " "
      ),
      "!",
      ...interfacesOf(plan.lines).flatMap((item) => {
        const body = [
          ...(item.area !== null ? [`ip ospf ${plan.process} area ${item.area}`] : []),
          ...commonInterface(item, ""),
        ]
        return body.length === 0 ? [] : [`interface ${item.name}`, ...indent(body, " "), "!"]
      }),
    ]),
    problems: [],
    notes: [],
  }),
}

const NX_REFERENCE = 40_000

// systems that switch ospf on under the interface have no use for a network line
function perInterface(plan: OspfPlan, example: string) {
  const problems: LineProblem[] = networksOf(plan.lines).map(({ line, text: written, area }) => ({
    line,
    text: written,
    reason: `OSPF is turned on per interface here. Write the interface instead, such as ${example} area ${area}.`,
  }))
  const items: InterfaceLine[] = []
  for (const item of interfacesOf(plan.lines)) {
    if (item.area !== null) items.push(item)
    else {
      problems.push({
        line: item.line,
        text: item.text,
        reason: `This interface needs its area here: ${item.name} area 0.`,
      })
    }
  }
  return { items, problems }
}

const nxos: OspfPlatform = {
  id: "cisco-nxos",
  sample: "Ethernet1/1 area 0 p2p\nVlan10 area 1 passive",
  label: "Cisco NX-OS",
  example: "Ethernet1/1",
  names: /^(?:eth|ethernet|vlan|lo|loopback|po|port-channel|tunnel)[\d/.]+$/i,
  build: (plan) => {
    const { items, problems } = perInterface(plan, "Ethernet1/1")
    const redistributes = plan.redistributeStatic || plan.redistributeConnected
    return {
      text: text([
        "feature ospf",
        ...(redistributes ? ["route-map OSPF-REDIST permit 10"] : []),
        `router ospf ${plan.process}`,
        ...indent(
          [
            ...(plan.routerId ? [`router-id ${plan.routerId}`] : []),
            ...reference(plan, NX_REFERENCE).map((row) => `${row} Mbps`),
            ...special(plan).map(([area, type]) => `area ${intToIpv4(area)} ${AREA_COMMAND[type]}`),
            ...(plan.originate ? ["default-information originate"] : []),
            ...(plan.redistributeStatic ? ["redistribute static route-map OSPF-REDIST"] : []),
            ...(plan.redistributeConnected ? ["redistribute direct route-map OSPF-REDIST"] : []),
            ...(allPassive(plan.lines) ? ["passive-interface default"] : []),
          ],
          "  "
        ),
        ...items.flatMap((item) => [
          `interface ${item.name}`,
          ...indent(
            [
              `ip router ospf ${plan.process} area ${intToIpv4(areaNumber(item.area!)!)}`,
              ...commonInterface(item, "0 "),
              ...(item.passive
                ? ["ip ospf passive-interface"]
                : allPassive(plan.lines)
                  ? ["no ip ospf passive-interface"]
                  : []),
            ],
            "  "
          ),
        ]),
      ]),
      problems,
      notes: [
        ...(redistributes
          ? ["The route map lets every route through. Add a match line to choose which ones."]
          : []),
        "NX-OS uses a 40 Gbps reference when none is set, where IOS uses 100 Mbps.",
      ],
    }
  },
}

const eos: OspfPlatform = {
  id: "arista-eos",
  sample: "10.0.12.0/30 area 0\n10.0.10.0/24 area 1\nVlan10 passive",
  label: "Arista EOS",
  example: "Ethernet1",
  names: /^(?:et|eth|ethernet|vlan|lo|loopback|po|port-channel|tunnel)[\d/.]+$/i,
  build: (plan) => ({
    text: text([
      `router ospf ${plan.process}`,
      ...indent(
        [
          ...(plan.routerId ? [`router-id ${plan.routerId}`] : []),
          ...reference(plan),
          ...passiveLines(plan),
          ...special(plan).map(([area, type]) => `area ${intToIpv4(area)} ${AREA_COMMAND[type]}`),
          ...networksOf(plan.lines).map(
            (line) =>
              `network ${formatBlock(line.block)} area ${intToIpv4(areaNumber(line.area!)!)}`
          ),
          ...(plan.redistributeStatic ? ["redistribute static"] : []),
          ...(plan.redistributeConnected ? ["redistribute connected"] : []),
          ...(plan.originate ? ["default-information originate"] : []),
        ],
        "   "
      ),
      ...interfacesOf(plan.lines).flatMap((item) => {
        const body = [
          ...(item.area !== null ? [`ip ospf area ${intToIpv4(areaNumber(item.area)!)}`] : []),
          ...commonInterface(item, "0 "),
        ]
        return body.length === 0 ? [] : [`interface ${item.name}`, ...indent(body, "   ")]
      }),
    ]),
    problems: [],
    notes: [],
  }),
}

const JUNOS_AREA: Record<AreaType, string> = {
  standard: "",
  stub: "stub",
  "totally-stub": "stub no-summaries",
  nssa: "nssa",
  "totally-nssa": "nssa no-summaries",
}

const junosReference = (mbps: number): string =>
  mbps % 1000 === 0 ? `${mbps / 1000}g` : `${mbps}m`

const junos: OspfPlatform = {
  id: "juniper-junos",
  sample: "ge-0/0/1.0 area 0 p2p\nirb.10 area 1 passive",
  label: "Juniper Junos",
  example: "ge-0/0/1.0",
  names: /^(?:(?:ge|xe|et|mge|lt|gr|ip)-?[\d/]+|(?:ae|irb|st|lo|reth)\d*)(?:\.\d+)?$/i,
  build: (plan) => {
    const { items, problems } = perInterface(plan, "ge-0/0/1.0")
    if (allPassive(plan.lines)) {
      const line = plan.lines.find((item) => item.kind === "interface" && item.name === "default")!
      problems.push({
        line: line.line,
        text: line.text,
        reason: "Junos has no passive default. An interface you do not list stays out of OSPF.",
      })
    }
    const at = "set protocols ospf"
    const terms = [
      plan.originate && [
        "default",
        ["from protocol static", "from route-filter 0.0.0.0/0 exact", "then accept"],
      ],
      plan.redistributeStatic && ["static", ["from protocol static", "then accept"]],
      plan.redistributeConnected && ["direct", ["from protocol direct", "then accept"]],
    ].filter((term) => term !== false) as Array<[string, string[]]>
    const policy = "set policy-options policy-statement OSPF-EXPORT term"
    return {
      text: text([
        ...(plan.routerId ? [`set routing-options router-id ${plan.routerId}`] : []),
        ...(plan.referenceMbps === OSPF_DEFAULT_REFERENCE
          ? []
          : [`${at} reference-bandwidth ${junosReference(plan.referenceMbps)}`]),
        ...special(plan).map(([area, type]) => `${at} area ${intToIpv4(area)} ${JUNOS_AREA[type]}`),
        ...items.flatMap((item) => {
          const unit = /\.\d+$/.test(item.name) ? item.name : `${item.name}.0`
          const here = `${at} area ${intToIpv4(areaNumber(item.area!)!)} interface ${unit}`
          const options = [
            ...(item.cost !== null ? [`metric ${item.cost}`] : []),
            ...(item.pointToPoint ? ["interface-type p2p"] : []),
            ...(item.passive ? ["passive"] : []),
            ...(item.key?.type === "md5"
              ? [`authentication md5 ${item.key.id} key "${item.key.key}"`]
              : item.key
                ? [`authentication simple-password "${item.key.key}"`]
                : []),
          ]
          return options.length === 0 ? [here] : options.map((option) => `${here} ${option}`)
        }),
        ...terms.flatMap(([name, rows]) => rows.map((row) => `${policy} ${name} ${row}`)),
        ...(terms.length > 0 ? [`${at} export OSPF-EXPORT`] : []),
      ]),
      problems,
      notes:
        special(plan).length > 0
          ? [
              "Junos sends no default route into a stub area by itself. On the area border router add stub default-metric 10, or nssa default-lsa default-metric 10.",
            ]
          : [],
    }
  },
}

const frr: OspfPlatform = {
  id: "frr",
  sample: "10.0.12.0/30 area 0\n10.0.10.0/24 area 1\neth1 passive",
  label: "FRRouting (vtysh)",
  example: "eth0",
  names: /^(?:eth|en[a-z]|bond|br|wg|tun|lo|vlan|vxlan|dummy|swp)[\w.:@-]*$/i,
  build: (plan) => {
    const networks = networksOf(plan.lines)
    const problems: LineProblem[] = []
    const items = interfacesOf(plan.lines).filter((item) => {
      if (networks.length === 0 || item.area === null) return true
      problems.push({
        line: item.line,
        text: item.text,
        reason: "FRR takes network lines or interface areas, not both. Leave the area off here.",
      })
      return false
    })
    return {
      text: text([
        "router ospf",
        ...indent(
          [
            ...(plan.routerId ? [`ospf router-id ${plan.routerId}`] : []),
            ...reference(plan),
            ...(allPassive(plan.lines) ? ["passive-interface default"] : []),
            ...(plan.redistributeStatic ? ["redistribute static"] : []),
            ...(plan.redistributeConnected ? ["redistribute connected"] : []),
            ...networks.map((line) => `network ${formatBlock(line.block)} area ${line.area}`),
            ...special(plan).map(([area, type]) => `area ${area} ${AREA_COMMAND[type]}`),
            ...(plan.originate ? ["default-information originate"] : []),
          ],
          " "
        ),
        "exit",
        ...items.flatMap((item) => {
          const body = [
            ...(item.area !== null ? [`ip ospf area ${item.area}`] : []),
            ...commonInterface(item, ""),
            ...(item.passive
              ? ["ip ospf passive"]
              : allPassive(plan.lines)
                ? ["no ip ospf passive"]
                : []),
          ]
          return body.length === 0 ? [] : [`interface ${item.name}`, ...indent(body, " "), "exit"]
        }),
      ]),
      problems,
      notes: [],
    }
  },
}

export const OSPF_PLATFORMS: readonly OspfPlatform[] = [ios, nxos, eos, junos, frr]

export const ospfPlatform = (id: string): OspfPlatform =>
  OSPF_PLATFORMS.find((platform) => platform.id === id) ?? ios
