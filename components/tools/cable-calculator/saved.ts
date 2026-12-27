import {
  AWGS,
  COPPER_CATEGORIES,
  FIBER_GRADES,
  LENGTH_UNITS,
  LOW_CONNECTOR_PAIR_LOSS_DB,
  PLACES,
  POE_TYPES,
  SPEEDS,
  SPLICE_TYPES,
} from "@/lib/cable-specs"
import { CUSTOM_PORT, type CableState } from "./state"

export function toSaved({ tab, pick, copper, fiber }: CableState): Record<string, unknown> {
  if (tab === "pick") {
    return { type: "pick", speed: pick.speed, dist: pick.dist, place: pick.place, poe: pick.poe }
  }
  if (tab === "copper") {
    return {
      type: "copper",
      copperType: copper.category,
      copperLength: copper.permanentLink,
      patchCordLength: copper.patchCord,
      nvp: copper.nvp,
      poe: copper.poe,
      awg: copper.awg,
      cca: copper.cca,
      result: copper.outcome.result,
    }
  }
  return {
    type: "fiber",
    port: fiber.portName,
    fiberType: fiber.grade,
    wavelengthNm: fiber.wavelengthNm,
    fiberLength: fiber.lengthText,
    connectorPairs: fiber.connectorPairs,
    pairLossDb: fiber.pairLossDb,
    spliceCount: fiber.spliceCount,
    spliceType: fiber.spliceType,
    powerBudget: fiber.powerBudget,
    result: fiber.outcome.result,
  }
}

const oneOf = <T extends string>(values: readonly T[], value: unknown): T | null =>
  values.find((item) => item === value) ?? null
const asText = (value: unknown): string | null =>
  typeof value === "string" || typeof value === "number" ? String(value) : null

// null for an item this tool did not save
export function fromSaved(data: Record<string, unknown>) {
  if (data.type === "pick") {
    return {
      tab: "pick",
      speed: oneOf(SPEEDS, data.speed),
      dist: asText(data.dist),
      place: oneOf(PLACES, data.place),
      poe: oneOf(POE_TYPES, data.poe),
    } as const
  }
  if (data.type === "copper") {
    return {
      tab: "copper",
      category: oneOf(COPPER_CATEGORIES, data.copperType),
      permanentLink: asText(data.copperLength),
      patchCord: asText(data.patchCordLength),
      nvp: asText(data.nvp),
      poe: oneOf(POE_TYPES, data.poe),
      awg: oneOf(AWGS, data.awg),
      cca: data.cca === true ? true : null,
    } as const
  }
  if (data.type === "fiber") {
    return {
      tab: "fiber",
      // items from before ports were known worked against a typed budget
      port: asText(data.port) ?? CUSTOM_PORT,
      // the oldest ones kept the wavelength on the end of the grade
      grade: oneOf(FIBER_GRADES, asText(data.fiberType)?.replace(/-\d+$/, "")),
      wavelength:
        asText(data.wavelengthNm) ?? /-(\d+)$/.exec(asText(data.fiberType) ?? "")?.[1] ?? null,
      length: asText(data.fiberLength),
      lengthUnit: oneOf(LENGTH_UNITS, data.lengthUnit),
      connectors: asText(data.connectorPairs),
      pair: data.pairLossDb === LOW_CONNECTOR_PAIR_LOSS_DB ? "low" : null,
      splices: asText(data.spliceCount),
      spliceType: oneOf(SPLICE_TYPES, data.spliceType),
      budget: asText(data.powerBudget),
    } as const
  }
  return null
}
