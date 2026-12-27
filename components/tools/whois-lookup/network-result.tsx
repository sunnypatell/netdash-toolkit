import { Entity } from "@/components/net/entity"
import { RawOutput } from "@/components/net/raw-output"
import { Facts, Section } from "@/components/net/section"
import { SourceNote } from "@/components/net/source-note"
import { ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { SaveReport } from "@/components/ui/save-report"
import { describeAge, formatDay } from "@/lib/net/rdap/describe"
import { countryName } from "@/lib/net/providers/geo"
import { holderName, isPool, type NetworkRecord } from "@/lib/net/rdap/network"
import { factText } from "@/lib/projects/saved-report"
import { AbuseLine, Contacts } from "./contacts"

function factsOf(record: NetworkRecord) {
  const plain: [string, string | undefined, boolean?][] = [
    [record.kind === "asn" ? "AS name" : "Network name", record.name, true],
    ["Range", record.range, true],
    ["Type", record.type?.toLowerCase()],
    // where the holder says it is, not where the machines are
    ["Registered in", record.country && countryName(record.country)],
    [
      "First registered",
      record.created && `${formatDay(record.created)}, ${describeAge(record.created)}`,
    ],
    ["Last changed", record.updated && formatDay(record.updated)],
    ["Status", record.status.join(", ")],
    ["Registry handle", record.handle, true],
    ["Part of", record.parent, true],
  ]
  return [
    { label: "Holder", value: holderName(record) ?? "Not in the record" },
    { label: "Registry", value: record.registry },
    ...plain.flatMap(([label, value, mono]) => (value ? [{ label, value, mono }] : [])),
  ]
}

const savedText = (record: NetworkRecord) =>
  factText([
    ...factsOf(record).map(({ label, value }) => [label, value] as const),
    ["Report abuse to", record.abuse.join(", ")],
    ["Comments from the holder", record.remarks.join(" ")],
    ["Read from", record.source.host],
  ])

export function NetworkResult({
  record,
  answer,
  at,
}: {
  record: NetworkRecord
  answer: string
  at?: number
}) {
  const holder = holderName(record)
  const around = record.prefixes.filter((prefix) => prefix !== record.query)
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 basis-80 text-lg text-pretty">
          {isPool(record) ? (
            answer
          ) : (
            <>
              <strong className="break-all">{record.query}</strong> is registered to{" "}
              <strong>{holder ?? "a holder the record does not name"}</strong> at {record.registry}
              {around.length > 0 && (
                <>
                  , as part of{" "}
                  {around.slice(0, 3).map((prefix, index) => (
                    <span key={prefix}>
                      {index > 0 && ", "}
                      <Entity value={prefix} />
                    </span>
                  ))}
                  {around.length > 3 && ` and ${around.length - 3} more`}
                </>
              )}
              .
            </>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <ExportMenu
            name={`whois-${record.query.replace(/[^\w.-]+/g, "-")}`}
            formats={[jsonFormat(() => record)]}
          />
          <SaveReport
            name={record.query}
            summary={answer}
            text={() => savedText(record)}
            query={{ q: record.query }}
          />
        </div>
      </div>

      <Section title="Registration">
        <Facts items={factsOf(record)} />
        <AbuseLine emails={record.abuse} />
      </Section>

      {record.remarks.length > 0 && (
        <Section title="Comments from the holder">
          <p className="max-w-prose text-sm break-words whitespace-pre-line">
            {record.remarks.join("\n")}
          </p>
        </Section>
      )}

      <Section title="Contacts">
        <Contacts contacts={record.contacts} withheld={record.withheld} />
      </Section>

      <div className="space-y-3">
        <p className="text-sm">
          <Entity value={record.query} className="font-sans">
            Full report on {record.query}
          </Entity>
        </p>
        <RawOutput label={`Raw answer from ${record.source.host}`} text={record.raw} />
        <SourceNote source={record.source.host} href={record.source.url} at={at}>
          A holder and country here are what was filed with the registry, not where the machines
          are.
        </SourceNote>
      </div>
    </div>
  )
}
