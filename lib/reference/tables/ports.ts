import { toolLink, type ReferenceEntry } from "../entry"
import {
  CATEGORIZED_PORTS,
  PORT_CATEGORY_LABELS,
  isByConvention,
  riskOf,
  searchPorts,
  transportsOf,
  type CategorizedPortEntry,
  type RegisteredPort,
} from "../service-ports"

export const commonEntry = (port: CategorizedPortEntry): ReferenceEntry => ({
  table: "ports",
  key: String(port.port),
  name: port.service,
  note: transportsOf(port.protocol).join(" and "),
  text: `${port.description}.${
    isByConvention(port.port)
      ? port.ianaName === "unassigned"
        ? " Used by convention, IANA has not assigned it."
        : ` Used by convention, IANA assigned it to ${port.ianaName}.`
      : ""
  }`,
  ...(riskOf(port.port) && { check: `If it faces the internet: ${riskOf(port.port)}` }),
  aliases: port.ianaName === "unassigned" ? [] : [port.ianaName],
  group: PORT_CATEGORY_LABELS[port.category],
  tool: toolLink("port-reference", "Port Reference", { q: String(port.port) }),
})

export const entries: readonly ReferenceEntry[] = CATEGORIZED_PORTS.map(commonEntry)

const list = new Intl.ListFormat("en", { type: "conjunction" })

export const registeredEntry = (port: RegisteredPort): ReferenceEntry => {
  const key = port.start === port.end ? String(port.start) : `${port.start}-${port.end}`
  const inUse = searchPorts({ kind: "ports", ranges: [[port.start, port.end]] }).length > 0
  const registered = port.name
    ? `Registered with IANA${port.description ? ` for ${port.description}` : ""}.`
    : `Set aside by IANA for ${port.description}, with no named service.`
  return {
    table: "ports",
    key,
    name: port.name || port.description,
    ...(port.transports.length > 0 && { note: list.format(port.transports) }),
    text: inUse ? registered : `${registered} No common use is known here.`,
    rare: true,
    group: "IANA registry",
    tool: toolLink("port-reference", "Port Reference", { q: key }),
  }
}
