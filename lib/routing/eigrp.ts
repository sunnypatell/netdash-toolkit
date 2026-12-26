import { allPassive, interfacesOf, networksOf, type IgpLine } from "./igp"
import { withWildcard, word } from "./lines"
import type { EigrpMode } from "./metrics"

export interface EigrpPlan {
  mode: EigrpMode
  // the name of a named-mode process
  name: string
  as: number
  routerId: string
  lines: readonly IgpLine[]
  variance: number
  maximumPaths: number
  redistributeStatic: boolean
  redistributeConnected: boolean
}

export const EIGRP_DEFAULTS = { variance: 1, maximumPaths: 4 } as const

const networks = (plan: EigrpPlan): string[] =>
  networksOf(plan.lines).map(({ block }) => `network ${withWildcard(block)}`)

const redistribute = (plan: EigrpPlan): string[] => [
  ...(plan.redistributeStatic ? ["redistribute static"] : []),
  ...(plan.redistributeConnected ? ["redistribute connected"] : []),
]

const sharing = (plan: EigrpPlan): string[] => [
  ...(plan.variance !== EIGRP_DEFAULTS.variance ? [`variance ${plan.variance}`] : []),
  ...(plan.maximumPaths !== EIGRP_DEFAULTS.maximumPaths
    ? [`maximum-paths ${plan.maximumPaths}`]
    : []),
]

function classic(plan: EigrpPlan): string[] {
  const named = interfacesOf(plan.lines)
  const passive = allPassive(plan.lines)
    ? [
        "passive-interface default",
        ...named.filter((item) => !item.passive).map((item) => `no passive-interface ${item.name}`),
      ]
    : named.filter((item) => item.passive).map((item) => `passive-interface ${item.name}`)
  return [
    `router eigrp ${plan.as}`,
    ...[
      ...sharing(plan),
      ...networks(plan),
      ...redistribute(plan),
      ...passive,
      ...(plan.routerId ? [`eigrp router-id ${plan.routerId}`] : []),
      "no auto-summary",
    ].map((row) => ` ${row}`),
    "!",
  ]
}

function named(plan: EigrpPlan): string[] {
  const all = allPassive(plan.lines)
  const interfaces = [
    ...(all ? [{ name: "default", passive: true }] : []),
    ...interfacesOf(plan.lines).filter((item) => all || item.passive),
  ]
  const topology = [...sharing(plan), ...redistribute(plan)]
  return [
    `router eigrp ${word(plan.name, 32) || "EIGRP"}`,
    ` address-family ipv4 unicast autonomous-system ${plan.as}`,
    ...interfaces.flatMap((item) => [
      `  af-interface ${item.name}`,
      item.passive ? "   passive-interface" : "   no passive-interface",
      "  exit-af-interface",
    ]),
    ...(topology.length > 0
      ? ["  topology base", ...topology.map((row) => `   ${row}`), "  exit-af-topology"]
      : []),
    ...networks(plan).map((row) => `  ${row}`),
    ...(plan.routerId ? [`  eigrp router-id ${plan.routerId}`] : []),
    " exit-address-family",
    "!",
  ]
}

export const buildEigrp = (plan: EigrpPlan): string =>
  `${(plan.mode === "named" ? named(plan) : classic(plan)).join("\n")}\n`
