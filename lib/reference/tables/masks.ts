import { COMMON_SUBNETS } from "../common-subnets"
import { rfc, toolLink, type ReferenceEntry } from "../entry"
import { SUBNET_MASKS } from "../subnet-masks"

const count = (value: number) => value.toLocaleString("en-US")
const USES = new Map(COMMON_SUBNETS.map((entry) => [entry.prefix, entry.useCase]))

const hex = (mask: string) =>
  `0x${mask
    .split(".")
    .map((octet) => Number(octet).toString(16).padStart(2, "0"))
    .join("")}`

export const entries: readonly ReferenceEntry[] = SUBNET_MASKS.map((row) => ({
  table: "masks",
  key: `/${row.prefix}`,
  name: row.mask,
  note: `${count(row.usableHosts)} usable ${row.usableHosts === 1 ? "host" : "hosts"}`,
  text: `Wildcard ${row.wildcard}, ${count(2 ** (32 - row.prefix))} ${
    row.prefix === 32 ? "address" : "addresses"
  }.${USES.has(row.prefix) ? ` ${USES.get(row.prefix)}.` : ""}`,
  aliases: [String(row.prefix), row.wildcard, hex(row.mask)],
  ...(row.prefix === 31 && { source: rfc(3021) }),
  tool: toolLink("cidr-reference", "CIDR Reference", { q: `/${row.prefix}` }),
}))
