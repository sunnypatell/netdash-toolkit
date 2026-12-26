import { cite, headerLink, type ReferenceEntry } from "../entry"
import { HEADERS } from "../headers"

export const entries: readonly ReferenceEntry[] = HEADERS.map((header) => ({
  table: "headers",
  key: header.label,
  subject: header.title,
  name: header.size,
  text: header.about,
  source: cite(header.source),
  aliases: [`${header.label.toLowerCase()} header`],
  tool: headerLink(header.id, "Open the diagram"),
}))
