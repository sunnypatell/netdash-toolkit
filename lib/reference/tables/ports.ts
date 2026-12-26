import { toolLink, type ReferenceEntry } from "../entry"
import {
  CATEGORIZED_PORTS,
  PORT_CATEGORY_LABELS,
  isByConvention,
  riskOf,
  transportsOf,
  type RegisteredPort,
} from "../service-ports"

export const entries: readonly ReferenceEntry[] = CATEGORIZED_PORTS.map((port) => ({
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
}))

export const registeredEntry = (port: RegisteredPort): ReferenceEntry => {
  const key = port.start === port.end ? String(port.start) : `${port.start}-${port.end}`
  return {
    table: "ports",
    key,
    name: port.name,
    note: transportsOf(port.protocol).join(" and "),
    text: port.description
      ? `Registered with IANA for ${port.description}. No common use is known here.`
      : "Registered with IANA. No common use is known here.",
    rare: true,
    group: "IANA registry",
    tool: toolLink("port-reference", "Port Reference", { q: key }),
  }
}
