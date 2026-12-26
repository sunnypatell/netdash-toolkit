"use client"

import { parseAsBoolean, parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import {
  AWGS,
  COPPER_CATEGORIES,
  COPPER_SPECS,
  FIBER_GRADES,
  LENGTH_UNITS,
  LOW_CONNECTOR_PAIR_LOSS_DB,
  MAX_CONNECTOR_PAIR_LOSS_DB,
  PLACES,
  POE_TYPES,
  SPEEDS,
  SPLICE_TYPES,
  computeCopperLink,
  computeFiberLink,
  gradesFor,
  opticFor,
  parseRun,
  poeDrop,
  wavelengthsFor,
} from "@/lib/cable-specs"

export const TABS = ["pick", "copper", "fiber"] as const
export type Tab = (typeof TABS)[number]
export const PAIRS = ["standard", "low"] as const

const PARAMS = {
  tab: parseAsStringLiteral(TABS),
  speed: parseAsStringLiteral(SPEEDS).withDefault("1"),
  dist: parseAsString.withDefault("80 m"),
  place: parseAsStringLiteral(PLACES).withDefault("office"),
  poe: parseAsStringLiteral(POE_TYPES),
  // fibre params have no parser default, so a link from before there were ports can be told apart
  port: parseAsString,
  grade: parseAsStringLiteral(FIBER_GRADES),
  wavelength: parseAsString,
  length: parseAsString,
  lengthUnit: parseAsStringLiteral(LENGTH_UNITS),
  connectors: parseAsString,
  pair: parseAsStringLiteral(PAIRS).withDefault("standard"),
  splices: parseAsString,
  spliceType: parseAsStringLiteral(SPLICE_TYPES),
  budget: parseAsString,
  category: parseAsStringLiteral(COPPER_CATEGORIES).withDefault("cat6a"),
  permanentLink: parseAsString.withDefault("90"),
  patchCord: parseAsString.withDefault("10"),
  nvp: parseAsString.withDefault("0.65"),
  awg: parseAsStringLiteral(AWGS),
  cca: parseAsBoolean.withDefault(false),
}

export const CUSTOM_PORT = "custom"

export function useCable() {
  const [query, setQuery] = useQueryStates(PARAMS, { history: "replace" })
  const { grade, wavelength, length, lengthUnit, connectors, splices, spliceType, budget } = query

  // the old page opened on fibre and worked against a typed budget, without saying either
  const fiberParams = [
    grade,
    wavelength,
    length,
    lengthUnit,
    connectors,
    splices,
    spliceType,
    budget,
  ].some((value) => value !== null)
  const tab: Tab = query.tab ?? (fiberParams || query.port !== null ? "fiber" : "pick")

  const old = fiberParams && query.port === null
  const port = old ? null : opticFor(query.port ?? "10GBASE-LR")
  const grades = port ? gradesFor(port) : FIBER_GRADES
  const wanted = grade ?? "os2"
  const fiberGrade = grades.includes(wanted)
    ? wanted
    : grades.includes("om4")
      ? "om4"
      : grades[grades.length - 1]
  const wavelengths = wavelengthsFor(fiberGrade)
  const wavelengthNm = wavelengths.includes(Number(wavelength))
    ? Number(wavelength)
    : wavelengths[0]
  const typed = length ?? "500"
  const lengthText =
    /^[\d.]+$/.test(typed.trim()) && lengthUnit ? `${typed.trim()} ${lengthUnit}` : typed
  const run = parseRun(lengthText)

  const input = {
    port,
    grade: fiberGrade,
    wavelengthNm,
    length: run ? String(run.metres) : lengthText,
    lengthUnit: "m",
    connectorPairs: connectors ?? "2",
    pairLossDb: query.pair === "low" ? LOW_CONNECTOR_PAIR_LOSS_DB : MAX_CONNECTOR_PAIR_LOSS_DB,
    spliceCount: splices ?? "0",
    spliceType: spliceType ?? "fusion",
    powerBudget: budget ?? "10",
  } as const
  const fiber = {
    ...input,
    lengthText,
    imperial: run?.imperial ?? false,
    portName: port?.port ?? CUSTOM_PORT,
    grades,
    wavelengths,
    outcome: computeFiberLink(input),
  }

  const { category, permanentLink, patchCord, nvp, poe } = query
  const outcome = computeCopperLink({ category, permanentLink, patchCord, nvp })
  const awg = query.awg ?? COPPER_SPECS[category].awg
  const copper = {
    category,
    permanentLink,
    patchCord,
    nvp,
    poe,
    awg,
    cca: query.cca,
    outcome,
    power:
      poe && outcome.result
        ? poeDrop({ type: poe, metres: outcome.result.channelM, awg, cca: query.cca })
        : null,
  }

  const pickRun = parseRun(query.dist)
  const pick = {
    speed: query.speed,
    dist: query.dist,
    place: query.place,
    poe,
    need:
      pickRun && pickRun.metres > 0
        ? { ...pickRun, speed: query.speed, place: query.place, poe }
        : null,
  }

  return {
    tab,
    pick,
    fiber,
    copper,
    setQuery,
    // naming the port on every edit keeps an old link on the budget it was made with
    setFiber: (next: Partial<Parameters<typeof setQuery>[0] & object>) =>
      void setQuery({ port: fiber.portName, ...next }),
  }
}

export type CableState = ReturnType<typeof useCable>
