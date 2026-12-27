import { bigIntToAddress, formatBlock, type Block } from "@/lib/net/cidr"
import { prefixToNetmask } from "@/lib/network-utils"
import { isLinkLocal, plain, word, type LineProblem } from "./lines"
import { distanceOf, sameDestination, type StaticRoute } from "./static"

export interface StaticOutput {
  text: string
  // routes this system cannot express; they are left out rather than changed
  problems: LineProblem[]
  notes: string[]
}

export interface StaticPlatform {
  id: string
  label: string
  // an interface as this system names it, for the example and the check
  example: string
  names: RegExp
  // the command is refused without an interface
  needsPort?: true
  build: (routes: readonly StaticRoute[]) => StaticOutput
}

// what one platform can do with a route; a string says why it cannot
interface Limits {
  // the distance a route gets when none is given, for ipv4 and ipv6
  usual?: readonly [number, number]
  max?: number
  min?: number
  iface?: string
  hop?: string
  drop?: boolean
  vrf?: boolean
  track?: boolean
  tag?: boolean
  name?: boolean
  permanent?: (route: StaticRoute) => boolean
}

const address = (block: Block) => bigIntToAddress(block.base, block.version)
const mask = (block: Block) => prefixToNetmask(block.prefix)
const isV6 = (route: StaticRoute) => route.block.version === 6
const isDefault = (route: StaticRoute) => route.block.prefix === 0
const joined = (...parts: ReadonlyArray<string | number | false | null>): string =>
  parts.filter((part) => part !== false && part !== null && part !== "").join(" ")
const lines = (rows: readonly string[]): string => (rows.length > 0 ? `${rows.join("\n")}\n` : "")

const order = (value: number, others: readonly number[]) =>
  others.map((other) => Math.sign(value - other)).join()

// defaults differ, so a main route and its backup could swap places on the way over
function settle(
  route: StaticRoute,
  routes: readonly StaticRoute[],
  { usual = [1, 1], max = 255, min = 1 }: Limits
): StaticRoute | null {
  if (route.distance !== null) return route
  const others = routes
    .filter((other) => sameDestination(other, route))
    .flatMap(({ distance }) =>
      distance === null || distance < min || distance > max ? [] : [distance]
    )
  const wanted = order(route.usual, others)
  if (order(usual[isV6(route) ? 1 : 0], others) === wanted) return route
  const distance = [min, Math.max(min, Math.min(route.usual, max - 1))].find(
    (d) => order(d, others) === wanted
  )
  return distance === undefined ? null : { ...route, distance }
}

// sorts out what fits, and says once what was left behind
function sift(routes: readonly StaticRoute[], limits: Limits) {
  const { max = 255, min = 1 } = limits
  const kept: StaticRoute[] = []
  const problems: LineProblem[] = []
  for (const route of routes) {
    const placed = settle(route, routes, limits)
    const reason =
      placed === null
        ? `The other route to ${formatBlock(route.block)} has distance ${min}, the lowest one here. Raise it to ${min + 1} or more.`
        : route.distance !== null && (route.distance > max || route.distance < min)
          ? `Distance ${route.distance} is outside ${min} to ${max} here.`
          : route.drop && limits.drop === false
            ? "There is no discard route here. Use a firewall rule."
            : limits.iface && route.iface === null && !route.drop
              ? limits.iface
              : limits.hop && route.hop === null && !route.drop
                ? limits.hop
                : route.vrf && limits.vrf === false
                  ? `VRF ${route.vrf} has no direct equivalent here.`
                  : null
    if (reason) problems.push({ line: route.line, text: route.text, reason })
    else if (placed) kept.push(placed)
  }
  const lost = [
    limits.track === false && kept.some((route) => route.track !== null) && "track",
    limits.tag === false && kept.some((route) => route.tag !== null) && "tag",
    limits.name === false && kept.some((route) => route.name) && "name",
    kept.some((route) => route.permanent && !limits.permanent?.(route)) && "permanent setting",
  ].filter((item) => item !== false)
  return {
    kept,
    problems,
    notes:
      lost.length > 0
        ? [
            `The ${[lost.slice(0, -1).join(", "), lost.at(-1)].filter(Boolean).join(" and ")} you gave ${lost.length === 1 ? "is" : "are"} left out of this config.`,
          ]
        : [],
  }
}

// routes the review says share traffic, for the systems that need more than that
const equals = (routes: readonly StaticRoute[]): Array<[StaticRoute, StaticRoute]> =>
  routes.flatMap((route, index) =>
    routes
      .slice(0, index)
      .filter(
        (other) =>
          !route.drop &&
          !other.drop &&
          sameDestination(other, route) &&
          distanceOf(other) === distanceOf(route) &&
          (other.hop !== route.hop || other.iface !== route.iface)
      )
      .slice(0, 1)
      .map((other): [StaticRoute, StaticRoute] => [other, route])
  )

const IOS_NAMES =
  /^(?:[a-z-]*(?:ethernet|gige|e)|gi|te|fa|vl|vlan|lo|loopback|tu|tunnel|po|se|serial|bdi|dialer|di|cellular)[\d/.:]+$|^port-channel\d/i

const ios: StaticPlatform = {
  id: "cisco-ios",
  label: "Cisco IOS and IOS-XE",
  example: "Gi0/1",
  names: IOS_NAMES,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, { permanent: (route) => !isV6(route) })
    return {
      text: lines(
        kept.map((route) => {
          const exit = route.drop ? "Null0" : joined(route.iface, route.hop)
          const distance = route.distance === 1 ? null : route.distance
          const name = route.name && `name ${word(route.name)}`
          const track = route.track !== null && `track ${route.track}`
          const tag = route.tag !== null && `tag ${route.tag}`
          const vrf = route.vrf && `vrf ${route.vrf}`
          return isV6(route)
            ? joined("ipv6 route", vrf, formatBlock(route.block), exit, distance, tag, track, name)
            : joined(
                "ip route",
                vrf,
                address(route.block),
                mask(route.block),
                exit,
                distance,
                name,
                track || (route.permanent && "permanent"),
                tag
              )
        })
      ),
      problems,
      notes,
    }
  },
}

const iosxr: StaticPlatform = {
  id: "cisco-iosxr",
  label: "Cisco IOS XR",
  example: "GigabitEthernet0/0/0/1",
  names:
    /^(?:(?:[a-z-]*(?:ethernet|gige)|te|gi|hu)\d+\/\w+\/\d+\/\d+(?:\/\d+)?|(?:bundle-ether|be|bvi|loopback|lo|tunnel-ip)\d+)(?:\.\d+)?$/i,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, { track: false, permanent: () => true })
    const out: string[] = []
    const families = (group: StaticRoute[], pad: string) => {
      for (const version of [4, 6] as const) {
        const rows = group.filter((route) => route.block.version === version)
        if (rows.length === 0) continue
        out.push(`${pad}address-family ipv${version} unicast`)
        for (const route of rows) {
          out.push(
            joined(
              `${pad} ${formatBlock(route.block)}`,
              route.drop ? "Null0" : joined(route.iface, route.hop),
              route.distance === 1 ? null : route.distance,
              route.name && `description ${word(route.name)}`,
              route.tag !== null && `tag ${route.tag}`,
              route.permanent && "permanent"
            )
          )
        }
        out.push(`${pad}!`)
      }
    }
    if (kept.length > 0) {
      out.push("router static")
      families(
        kept.filter((route) => !route.vrf),
        " "
      )
      for (const vrf of new Set(kept.map((route) => route.vrf).filter(Boolean))) {
        out.push(` vrf ${vrf}`)
        families(
          kept.filter((route) => route.vrf === vrf),
          "  "
        )
        out.push(" !")
      }
      out.push("!")
    }
    return { text: lines(out), problems, notes }
  },
}

const nxos: StaticPlatform = {
  id: "cisco-nxos",
  label: "Cisco NX-OS",
  example: "Ethernet1/1",
  names: /^(?:eth|ethernet|vlan|lo|loopback|po|port-channel|tunnel|mgmt)[\d/.]+$/i,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, {})
    const row = (route: StaticRoute) =>
      joined(
        isV6(route) ? "ipv6 route" : "ip route",
        formatBlock(route.block),
        route.drop ? "Null0" : joined(route.iface, route.hop),
        route.track !== null && `track ${route.track}`,
        route.name && `name ${word(route.name)}`,
        route.tag !== null && `tag ${route.tag}`,
        route.distance === 1 ? null : route.distance
      )
    const out = kept.filter((route) => !route.vrf).map(row)
    for (const vrf of new Set(kept.map((route) => route.vrf).filter(Boolean))) {
      out.push(`vrf context ${vrf}`)
      out.push(...kept.filter((route) => route.vrf === vrf).map((route) => `  ${row(route)}`))
    }
    return { text: lines(out), problems, notes }
  },
}

const asa: StaticPlatform = {
  id: "cisco-asa",
  label: "Cisco ASA",
  example: "outside",
  names: /^[\w-]+$/,
  needsPort: true,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, {
      iface: "An ASA route needs the interface name. Add dev outside.",
      hop: "An ASA route needs a next hop. Add via 192.0.2.1.",
      vrf: false,
      tag: false,
      name: false,
    })
    return {
      text: lines(
        kept.map((route) => {
          const target = isV6(route)
            ? formatBlock(route.block)
            : `${address(route.block)} ${mask(route.block)}`
          return joined(
            isV6(route) ? "ipv6 route" : "route",
            route.drop ? "Null0" : route.iface,
            target,
            !route.drop && route.hop,
            route.distance === 1 ? null : route.distance,
            route.track !== null && `track ${route.track}`
          )
        })
      ),
      problems,
      notes: equals(kept).some(([a, b]) => a.iface !== b.iface)
        ? [
            ...notes,
            "An ASA shares traffic between equal routes on one interface. On two interfaces it needs both of them in one traffic zone.",
          ]
        : notes,
    }
  },
}

const eos: StaticPlatform = {
  id: "arista-eos",
  label: "Arista EOS",
  example: "Ethernet1",
  names: /^(?:et|eth|ethernet|vlan|lo|loopback|po|port-channel|tunnel|ma|management)[\d/.]+$/i,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, { track: false })
    return {
      text: lines(
        kept.map((route) =>
          joined(
            isV6(route) ? "ipv6 route" : "ip route",
            route.vrf && `vrf ${route.vrf}`,
            formatBlock(route.block),
            route.drop ? "Null0" : joined(route.iface, route.hop),
            route.distance === 1 ? null : route.distance,
            route.tag !== null && `tag ${route.tag}`,
            route.name && `name ${word(route.name)}`
          )
        )
      ),
      problems,
      notes,
    }
  },
}

// 5 is what junos gives a static route when nothing is said
const JUNOS_USUAL = 5

const needlessPort = (route: StaticRoute) =>
  route.hop !== null && route.iface !== null && !isLinkLocal(route.hop)
const PORT_LEFT_OUT = "The interface is left out where the next hop already says where it is."

const junosUnit = (iface: string) =>
  /^[a-z]+-\d+\/\d+\/\d+$/i.test(iface) || /^(?:ae|irb|st0|lo0|reth)\d*$/i.test(iface)
    ? `${iface}.0`
    : iface

const junos: StaticPlatform = {
  id: "juniper-junos",
  label: "Juniper Junos",
  example: "ge-0/0/1.0",
  names:
    /^(?:(?:ge|xe|et|mge|fxp|lt|gr|ip|si)-?[\d/]+|(?:ae|irb|st|lo|reth|em|me|vme|pp)\d*)(?:\.\d+)?$/i,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, {
      usual: [JUNOS_USUAL, JUNOS_USUAL],
      track: false,
      name: false,
    })
    const out: string[] = []
    const done: StaticRoute[] = []
    for (const route of kept) {
      if (done.some((other) => sameDestination(other, route))) continue
      done.push(route)
      const all = kept
        .filter((other) => sameDestination(other, route))
        .sort((a, b) => (a.distance ?? JUNOS_USUAL) - (b.distance ?? JUNOS_USUAL))
      const group = all.filter((item) => item.drop === all[0].drop)
      problems.push(
        ...all
          .filter((item) => item.drop !== all[0].drop)
          .map(({ line, text }) => ({
            line,
            text,
            reason: `Junos cannot put a next hop and a discard on one route, so only line ${all[0].line} is written.`,
          }))
      )
      const instance = route.vrf ? `routing-instances ${route.vrf} ` : ""
      const rib = isV6(route) ? `rib ${route.vrf ? `${route.vrf}.` : ""}inet6.0 ` : ""
      const at = `set ${instance}routing-options ${rib}static route ${formatBlock(route.block)}`
      const first = group[0].distance ?? JUNOS_USUAL
      for (const item of group) {
        const own = item.distance ?? JUNOS_USUAL
        const exact = item.hop !== null && item.iface !== null && isLinkLocal(item.hop)
        if (item.drop) out.push(`${at} discard`)
        else if (exact || own !== first) {
          const hop = `${at} qualified-next-hop ${item.hop ?? junosUnit(item.iface!)}`
          if (exact) out.push(`${hop} interface ${junosUnit(item.iface!)}`)
          if (own !== first) out.push(`${hop} preference ${own}`)
        } else out.push(`${at} next-hop ${item.hop ?? junosUnit(item.iface!)}`)
      }
      if (first !== JUNOS_USUAL) out.push(`${at} preference ${first}`)
      const tag = group.find((item) => item.tag !== null)?.tag
      if (tag !== undefined && tag !== null) out.push(`${at} tag ${tag}`)
    }
    return {
      text: lines(out),
      problems,
      notes: [
        ...notes,
        ...(kept.some(needlessPort) ? [PORT_LEFT_OUT] : []),
        ...(equals(kept).length > 0
          ? [
              "Junos sends everything to one of two equal next hops until a load-balance policy is exported to the forwarding table.",
            ]
          : []),
        "Junos gives a static route preference 5, and OSPF 10. A backup for OSPF needs a preference above 10.",
      ],
    }
  },
}

const cx: StaticPlatform = {
  id: "aruba-cx",
  label: "HPE Aruba AOS-CX",
  example: "1/1/1",
  names: /^(?:vlan|lag|loopback|tunnel)?\d*(?:\/\d+){0,2}$/i,
  build: (routes) => {
    const local = (route: StaticRoute) => route.hop !== null && isLinkLocal(route.hop)
    const { kept, problems, notes } = sift(
      routes.filter((route) => !local(route)),
      { track: false, name: false }
    )
    problems.push(
      ...routes.filter(local).map(({ line, text }) => ({
        line,
        text,
        reason: "Use the global address of the next hop here, not its link-local one.",
      }))
    )
    return {
      text: lines(
        kept.map((route) =>
          joined(
            isV6(route) ? "ipv6 route" : "ip route",
            formatBlock(route.block),
            route.drop ? "nullroute" : (route.hop ?? route.iface),
            route.distance !== null && route.distance !== 1 && `distance ${route.distance}`,
            route.tag !== null && `tag ${route.tag}`,
            route.vrf && `vrf ${route.vrf}`
          )
        )
      ),
      problems,
      notes: kept.some(needlessPort) ? [...notes, PORT_LEFT_OUT] : notes,
    }
  },
}

const fortios: StaticPlatform = {
  id: "fortinet-fortios",
  label: "Fortinet FortiOS",
  example: "port1",
  needsPort: true,
  names: /^[\w.-]+$/,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, {
      usual: [10, 10],
      iface: "A FortiGate route needs the interface. Add dev port1.",
      vrf: false,
      track: false,
      tag: false,
    })
    const out: string[] = []
    for (const version of [4, 6] as const) {
      const group = kept.filter((route) => route.block.version === version)
      if (group.length === 0) continue
      out.push(`config router ${version === 4 ? "static" : "static6"}`)
      for (const route of group) {
        out.push("    edit 0")
        out.push(
          `        set dst ${version === 4 ? `${address(route.block)} ${mask(route.block)}` : formatBlock(route.block)}`
        )
        if (route.drop) out.push("        set blackhole enable")
        else {
          if (route.hop !== null) out.push(`        set gateway ${route.hop}`)
          out.push(`        set device "${route.iface}"`)
        }
        if (route.distance !== null) out.push(`        set distance ${route.distance}`)
        if (route.name) out.push(`        set comment "${plain(route.name)}"`)
        out.push("    next")
      }
      out.push("end")
    }
    return {
      text: lines(out),
      problems,
      notes: [
        ...notes,
        "edit 0 takes the next free number. FortiOS gives a static route distance 10 when none is set.",
      ],
    }
  },
}

const panos: StaticPlatform = {
  id: "paloalto-panos",
  label: "Palo Alto PAN-OS",
  example: "ethernet1/1",
  names: /^(?:ethernet\d+\/\d+|ae\d+|vlan|loopback|tunnel)(?:\.\d+)?$/i,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, {
      usual: [10, 10],
      min: 10,
      max: 240,
      track: false,
      tag: false,
    })
    // a second route with the same name would replace the first one
    const names = kept.map((route, index) => word(route.name, 28) || `route-${index + 1}`)
    const taken = new Set(names)
    const out = kept.flatMap((route, index) => {
      let name = names[index]
      if (names.indexOf(name) < index) {
        for (let n = 2; taken.has(name); n++)
          name = `${names[index].slice(0, 30 - `${n}`.length)}-${n}`
        taken.add(name)
      }
      const family = isV6(route) ? "ipv6" : "ip"
      const at = `set network virtual-router ${route.vrf || "default"} routing-table ${family} static-route ${name}`
      return [
        `${at} destination ${formatBlock(route.block)}`,
        ...(route.drop ? [`${at} nexthop discard`] : []),
        ...(route.hop !== null ? [`${at} nexthop ${family}-address ${route.hop}`] : []),
        ...(route.iface !== null && !route.drop ? [`${at} interface ${route.iface}`] : []),
        ...(route.distance !== null ? [`${at} admin-dist ${route.distance}`] : []),
      ]
    })
    return {
      text: lines(out),
      problems,
      notes: [
        ...notes,
        ...(equals(kept).length > 0
          ? [
              "PAN-OS uses only one of two equal routes until ECMP is turned on in the virtual router.",
            ]
          : []),
        "PAN-OS gives a static route distance 10 when none is set, and takes 10 to 240.",
        "This is for a virtual router. With advanced routing turned on, the same settings sit under a logical router.",
      ],
    }
  },
}

const routeros: StaticPlatform = {
  id: "mikrotik-routeros",
  label: "MikroTik RouterOS 7",
  example: "ether1",
  names: /^[\w.-]+$/,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, { track: false, tag: false })
    const out: string[] = []
    for (const version of [4, 6] as const) {
      const group = kept.filter((route) => route.block.version === version)
      if (group.length === 0) continue
      out.push(version === 4 ? "/ip route" : "/ipv6 route")
      for (const route of group) {
        const gateway = route.hop
          ? route.iface
            ? `${route.hop}%${route.iface}`
            : route.hop
          : route.iface
        out.push(
          joined(
            "add",
            route.drop && "blackhole",
            route.name && `comment="${plain(route.name)}"`,
            route.distance !== null && `distance=${route.distance}`,
            `dst-address=${formatBlock(route.block)}`,
            !route.drop && `gateway=${gateway}`,
            route.vrf && `routing-table=${route.vrf}`
          )
        )
      }
    }
    return { text: lines(out), problems, notes }
  },
}

const vyos: StaticPlatform = {
  id: "vyos",
  label: "VyOS",
  example: "eth0",
  names: /^(?:eth|bond|br|wg|tun|vti|vtun|pppoe|lo|dum|vxlan)\d*(?:\.\d+)*$/i,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, { track: false, name: false, tag: false })
    return {
      text: lines(
        kept.flatMap((route) => {
          const at = joined(
            "set",
            route.vrf && `vrf name ${route.vrf}`,
            "protocols static",
            isV6(route) ? "route6" : "route",
            formatBlock(route.block)
          )
          const exit = route.drop
            ? "blackhole"
            : route.hop !== null
              ? `next-hop ${route.hop}`
              : `interface ${route.iface}`
          const distance = route.distance === 1 ? null : route.distance
          const port = route.hop !== null && route.iface !== null && !route.drop
          return [
            ...(distance === null && !port ? [`${at} ${exit}`] : []),
            ...(port ? [`${at} ${exit} interface ${route.iface}`] : []),
            ...(distance !== null ? [`${at} ${exit} distance ${distance}`] : []),
          ]
        })
      ),
      problems,
      notes,
    }
  },
}

const LINUX_NAMES =
  /^(?:eth|en[a-z]|wl|bond|br|wg|tun|tap|ppp|lo|vlan|vxlan|docker|virbr|swp|ib)[\w.:@-]*$/i

const frr: StaticPlatform = {
  id: "frr",
  label: "FRRouting (vtysh)",
  example: "eth0",
  names: LINUX_NAMES,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, { track: false, name: false })
    return {
      text: lines(
        kept.map((route) =>
          joined(
            isV6(route) ? "ipv6 route" : "ip route",
            formatBlock(route.block),
            route.drop ? "blackhole" : joined(route.hop, route.iface),
            route.tag !== null && `tag ${route.tag}`,
            route.distance === 1 ? null : route.distance,
            route.vrf && `vrf ${route.vrf}`
          )
        )
      ),
      problems,
      notes,
    }
  },
}

const METRIC_NOTE =
  "The distance is written as a metric, which does the same job here: the lowest one wins."

// linux refuses a second route with the same metric, so equal ones belong together
function groupEqual(kept: readonly StaticRoute[], problems: LineProblem[]): StaticRoute[][] {
  const metric = (route: StaticRoute) => route.distance ?? (isV6(route) ? 1024 : 0)
  const groups: StaticRoute[][] = []
  for (const route of kept) {
    const group = groups.find(
      ([first]) => sameDestination(first, route) && metric(first) === metric(route)
    )
    if (!group) groups.push([route])
    else if (group[0].drop === route.drop) group.push(route)
    else {
      problems.push({
        line: route.line,
        text: route.text,
        reason: `Line ${group[0].line} has the same distance, and Linux takes a next hop or a discard there, not both. Give this one a higher distance.`,
      })
    }
  }
  return groups
}

const linux: StaticPlatform = {
  id: "linux-iproute2",
  label: "Linux (ip route)",
  example: "eth0",
  names: LINUX_NAMES,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, {
      usual: [0, 1024],
      max: 9999,
      track: false,
      tag: false,
      name: false,
    })
    const exit = ({ hop, iface }: StaticRoute) =>
      joined(hop !== null && `via ${hop}`, iface !== null && `dev ${iface}`)
    const groups = groupEqual(kept, problems)
    return {
      text: lines(
        groups.map((group) => {
          const [route] = group
          const exits = [...new Set(group.map(exit))]
          return joined(
            isV6(route) ? "ip -6 route add" : "ip route add",
            route.drop && "blackhole",
            isDefault(route) ? "default" : formatBlock(route.block),
            !route.drop && exits.length === 1 && exits[0],
            route.distance !== null && `metric ${route.distance}`,
            route.vrf && `vrf ${route.vrf}`,
            ...(!route.drop && exits.length > 1 ? exits.map((item) => `nexthop ${item}`) : [])
          )
        })
      ),
      problems,
      notes: [
        ...notes,
        ...(kept.some((route) => route.distance !== null) ? [METRIC_NOTE] : []),
        "These last until the next restart. Use Netplan, NetworkManager or systemd-networkd to keep them.",
      ],
    }
  },
}

const netplan: StaticPlatform = {
  id: "netplan",
  needsPort: true,
  label: "Ubuntu Netplan",
  example: "eth0",
  names: LINUX_NAMES,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, {
      usual: [0, 1024],
      max: 9999,
      iface: "Netplan lists routes under an interface. Add dev eth0.",
      vrf: false,
      track: false,
      tag: false,
      name: false,
    })
    // netplan has no route with two next hops, so an equal one cannot share anything
    const spare = new Map(equals(kept).map(([first, second]) => [second, first]))
    problems.push(
      ...[...spare].map(([{ line, text }, first]) => ({
        line,
        text,
        reason: `Netplan cannot share traffic with line ${first.line}. Give this one a higher distance to make it a backup.`,
      }))
    )
    const written = kept.filter((route) => !spare.has(route))
    // a discard route still has to sit under some interface
    const home = written.find((route) => route.iface !== null)?.iface ?? "lo"
    const groups = new Map<string, typeof written>()
    for (const route of written) {
      const iface = route.iface ?? home
      groups.set(iface, [...(groups.get(iface) ?? []), route])
    }
    const out = written.length > 0 ? ["network:", "  version: 2", "  ethernets:"] : []
    for (const [iface, group] of groups) {
      out.push(`    ${iface}:`, "      routes:")
      for (const route of group) {
        out.push(
          `        - to: ${isDefault(route) ? (isV6(route) ? "::/0" : "0.0.0.0/0") : formatBlock(route.block)}`
        )
        if (route.drop) out.push("          type: blackhole")
        else if (route.hop !== null) out.push(`          via: ${route.hop}`)
        else out.push("          scope: link")
        if (route.distance !== null) out.push(`          metric: ${route.distance}`)
      }
    }
    return {
      text: lines(out),
      problems,
      notes: [
        ...notes,
        ...(written.some((route) => route.distance !== null) ? [METRIC_NOTE] : []),
        "Merge this into the file you already have in /etc/netplan, then run netplan try. Bonds, bridges and VLANs go under their own heading instead of ethernets.",
      ],
    }
  },
}

const windows: StaticPlatform = {
  id: "windows",
  label: "Windows",
  example: "Ethernet0",
  names: /^[\w .-]+$/,
  build: (routes) => {
    const { kept, problems, notes } = sift(routes, {
      usual: [256, 256],
      max: 9999,
      drop: false,
      vrf: false,
      track: false,
      tag: false,
      name: false,
    })
    return {
      text: lines(
        kept.map((route) =>
          route.iface !== null
            ? joined(
                `New-NetRoute -DestinationPrefix "${formatBlock(route.block)}"`,
                /^\d+$/.test(route.iface)
                  ? `-InterfaceIndex ${route.iface}`
                  : `-InterfaceAlias "${route.iface}"`,
                route.hop !== null && `-NextHop "${route.hop}"`,
                route.distance !== null && `-RouteMetric ${route.distance}`
              )
            : isV6(route)
              ? joined(
                  `route -p add ${formatBlock(route.block)} ${route.hop}`,
                  route.distance !== null && `metric ${route.distance}`
                )
              : joined(
                  `route -p add ${address(route.block)} mask ${mask(route.block)} ${route.hop}`,
                  route.distance !== null && `metric ${route.distance}`
                )
        )
      ),
      problems,
      notes: [
        ...notes,
        ...(kept.some((route) => route.distance !== null)
          ? [
              "The distance is written as a metric. Windows adds the metric of the interface to it, and the lowest total wins. For a backup on another interface, keep a gap larger than the difference between the two interface metrics, which Get-NetIPInterface lists.",
            ]
          : []),
        ...(equals(kept).length > 0
          ? [
              "Windows adds the metric of the interface to that of the route, so two equal routes here can still end up as a main one and a backup.",
            ]
          : []),
        "Run these as administrator in PowerShell. They stay after a restart.",
      ],
    }
  },
}

export const STATIC_PLATFORMS: readonly StaticPlatform[] = [
  ios,
  iosxr,
  nxos,
  asa,
  eos,
  junos,
  cx,
  fortios,
  panos,
  routeros,
  vyos,
  frr,
  linux,
  netplan,
  windows,
]

export const staticPlatform = (id: string): StaticPlatform =>
  STATIC_PLATFORMS.find((platform) => platform.id === id) ?? ios

// names are never translated, so say when one looks like another vendor's
export function foreignNames(
  names: readonly (string | null)[],
  platform: Pick<StaticPlatform, "names" | "label" | "example">
): string | null {
  const odd = [...new Set(names)].filter(
    (name): name is string => name !== null && !platform.names.test(name)
  )
  return odd.length === 0
    ? null
    : `Interface names are copied as you typed them. Change ${odd.slice(0, 3).join(", ")}${odd.length > 3 ? " and the others" : ""} to the ${platform.label} name, such as ${platform.example}.`
}
