import { CopyButton } from "@/components/ui/copy-button"
import { Entity } from "@/components/net/entity"
import { Facts, Section, type Fact } from "@/components/net/section"
import { SourceNote } from "@/components/net/source-note"
import { countryName } from "@/lib/net/providers/geo"
import { contactName } from "@/lib/rdap"
import type { NetworkRecord } from "@/lib/net/rdap/network"
import { Gate, Value, said, type Source } from "./parts"

// the holder as an organisation; a registry sometimes lists only its own maintainer object
export const organizationOf = (record: NetworkRecord | null): string | null =>
  record?.holder?.kind === "org" ? (contactName(record.holder) ?? null) : null

const day = (iso: string | undefined) => iso?.slice(0, 10)

function MailLinks({ emails }: { emails: readonly string[] }) {
  return (
    <span className="flex flex-col items-start">
      {emails.map((email) => (
        <span key={email} className="flex max-w-full items-center gap-1">
          <a
            href={`mailto:${email}`}
            className="text-link min-w-0 font-mono break-all underline-offset-4 hover:underline"
          >
            {email}
          </a>
          <CopyButton value={email} label={email} className="h-7" />
        </span>
      ))}
    </span>
  )
}

export interface AbuseContacts {
  emails: string[]
  // decides whether an empty list means none, still asking or could not check
  source: Source<unknown>
}

// ripestat first, then whatever the registration itself names
export function abuseOf(
  asked: Source<string[]>,
  registration: Source<NetworkRecord | null>
): AbuseContacts {
  if (asked.status === "done" && asked.data.length > 0) return { emails: asked.data, source: asked }
  const emails = registration.status === "done" ? (registration.data?.abuse ?? []) : []
  return { emails, source: asked.status === "done" ? registration : asked }
}

export function AbuseContact({ emails, source }: AbuseContacts) {
  if (emails.length > 0) return <MailLinks emails={emails} />
  return <Value source={source}>{() => "None published"}</Value>
}

export const abuseLine = ({ emails, source }: AbuseContacts) =>
  emails.length > 0 ? emails.join(", ") : said(source, () => "none published")

const MAX_BLOCKS = 4

export function RegistrationSection({ source }: { source: Source<NetworkRecord | null> }) {
  return (
    <Section title="Registration">
      <Gate source={source} name="the registry" rows={3}>
        {(record) => {
          if (!record) {
            return <p className="text-sm">No regional registry has a record of it.</p>
          }
          const organization = organizationOf(record)
          const facts: (Fact | false | undefined)[] = [
            !!organization && { label: "Organisation", value: organization },
            !!record.name && { label: "Name", value: record.name, mono: true },
            record.prefixes.length > 0
              ? {
                  label: "Registered block",
                  value: (
                    <span className="flex flex-col">
                      {record.prefixes.slice(0, MAX_BLOCKS).map((prefix) => (
                        <Entity key={prefix} value={prefix} />
                      ))}
                      {record.prefixes.length > MAX_BLOCKS && (
                        <span>and {record.prefixes.length - MAX_BLOCKS} more</span>
                      )}
                    </span>
                  ),
                }
              : !!record.range && { label: "Registered block", value: record.range, mono: true },
            !!record.type && { label: "Type", value: sentence(record.type) },
            !!record.country && { label: "Country on file", value: countryName(record.country) },
            !!record.created && { label: "Registered", value: day(record.created), mono: true },
            !!record.updated && { label: "Last changed", value: day(record.updated), mono: true },
            !!record.holder?.address && { label: "Address", value: record.holder.address },
          ]
          return (
            <div className="space-y-3">
              <Facts items={facts.filter((fact) => !!fact)} />
              {record.remarks.length > 0 && (
                <p className="text-muted-foreground max-w-prose text-sm break-words">
                  {record.remarks.slice(0, 3).join(" ")}
                </p>
              )}
              <SourceNote source={`${record.registry} RDAP`} href={record.source.url} />
            </div>
          )
        }}
      </Gate>
    </Section>
  )
}

function sentence(text: string) {
  const lower = text.toLowerCase().replace(/\b(pa|pi)\b/g, (match) => match.toUpperCase())
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}
