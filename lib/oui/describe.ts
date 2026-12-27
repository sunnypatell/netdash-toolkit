import { REGISTRY } from "./registry"
import { knownUse, type KnownUse, type UseKind } from "./special"
import { blockName, type Registration } from "./lookup"

export interface Reading {
  // for a table cell: the owner of the block, or why there is none
  vendor: string
  // true when vendor names an organisation
  named: boolean
  // completes "<address> ..."
  verdict: string
  detail?: string
  tags: string[]
  use: KnownUse | null
}

const USE_TAG: Record<UseKind, string> = {
  virtual: "Virtual",
  protocol: "Protocol",
  group: "Multicast",
  placeholder: "Placeholder",
}

export const isGroup = (hex: string) => (Number.parseInt(hex.slice(0, 2), 16) & 0x01) !== 0
export const isLocal = (hex: string) => (Number.parseInt(hex.slice(0, 2), 16) & 0x02) !== 0

export const registryDate = new Date(`${REGISTRY.date}T00:00:00Z`).toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
})

export const formatPrefix = (hex: string) => (hex.match(/.{1,2}/g) ?? []).join(":").toLowerCase()

const LOCAL_DETAIL =
  "The local bit is set, so software chose this address. Phones and laptops do that on Wi-Fi to avoid being tracked, and virtual machines and containers do it as well."

function unregistered(hex: string): Pick<Reading, "vendor" | "verdict" | "detail"> {
  if (isGroup(hex)) {
    return { vendor: "None, multicast", verdict: "is a multicast address, not a device." }
  }
  if (isLocal(hex)) {
    return {
      vendor: "None, set by software",
      verdict: "was set by software, so it names no vendor.",
      detail: LOCAL_DETAIL,
    }
  }
  return {
    vendor: "Not registered",
    verdict: "is in no registered block.",
    detail: `The IEEE had not assigned this prefix on ${registryDate}. It is newer than that, mistyped or made up.`,
  }
}

function owned(
  hex: string,
  registration: Registration
): Pick<Reading, "vendor" | "verdict" | "detail"> {
  switch (registration.status) {
    case "none":
      return unregistered(hex)
    case "private":
      return {
        vendor: "Private registration",
        verdict: "is in a registered block whose owner keeps its name private.",
        detail: "The IEEE lets an owner pay to stay unlisted, so no public source can name it.",
      }
    case "unassigned":
      return {
        vendor: "Unassigned part of a shared block",
        verdict: "is in a shared block, in a part nobody holds.",
        detail: `The IEEE splits this block between small companies, and this slice was free on ${registryDate}.`,
      }
    case "split":
      return {
        vendor: "Shared block, too few digits",
        verdict: "is a shared block with many owners.",
        detail:
          "The IEEE splits it between small companies. Enter 9 digits or the whole address to find which one.",
      }
    case "assigned": {
      const { name, bits } = registration
      const local = isLocal(hex)
      // half the registry ends in "Inc." and the sentence brings its own full stop
      const spoken = name.replace(/\.$/, "")
      if (isGroup(hex)) {
        return { vendor: name, verdict: `is a multicast address in a block of ${spoken}.` }
      }
      return {
        vendor: name,
        verdict: `belongs to ${spoken}.`,
        detail: local
          ? blockName(hex.slice(0, bits / 4)).startsWith("CID")
            ? `The prefix is a company ID, which ${name} uses for addresses its software assigns.`
            : "The local bit is set, so software may have made this address up and hit a registered prefix by chance."
          : undefined,
      }
    }
  }
}

export function describe(hex: string, registration: Registration): Reading {
  const base = owned(hex, registration)
  const use = knownUse(hex)
  const named = registration.status === "assigned"
  const tags = [
    ...(use ? [USE_TAG[use.kind]] : isGroup(hex) ? ["Multicast"] : []),
    ...(isLocal(hex) && !isGroup(hex) && use?.kind !== "placeholder" ? ["Local"] : []),
  ]
  if (!use) return { ...base, named, tags, use }
  // all zeros sits in a block that really is registered, and naming its owner would mislead
  const vendor =
    use.kind === "placeholder" ? "None, placeholder" : named ? base.vendor : `None, ${noun(use)}`
  return {
    vendor,
    named: named && use.kind !== "placeholder",
    verdict: `is ${use.what}.`,
    detail: use.detail,
    tags,
    use,
  }
}

const noun = (use: KnownUse) =>
  ({
    virtual: "set by software",
    protocol: "set by software",
    group: "multicast",
    placeholder: "placeholder",
  })[use.kind]
