import type { ReactNode } from "react"
import { Entity } from "@/components/net/entity"
import { RawOutput } from "@/components/net/raw-output"
import { Section } from "@/components/net/section"
import { CopyButton } from "@/components/ui/copy-button"
import {
  ALL,
  COMMON_TYPES,
  aliasChain,
  isAnswered,
  recordGroups,
  resultOf,
  type Lookup,
  type RecordGroup,
} from "@/lib/net/dns-lookup"
import {
  TYPE_MEANING,
  caaSentence,
  digText,
  joinList,
  readRecord,
  recordNote,
  serviceMeaning,
  stripDot,
  ttlText,
  txtMeaning,
} from "@/lib/net/dns-records"
import type { DnsRecord } from "@/lib/net/doh"
import { describeNetError } from "@/lib/net/request"

export function RecordsSection({
  lookup,
  busy,
  output,
  onLookup,
}: {
  lookup: Lookup
  busy: boolean
  output: string
  onLookup: (name: string) => void
}) {
  const { query, type, zone } = lookup
  const groups = recordGroups(lookup)
  const all = groups.flatMap((group) => group.records)
  const target = stripDot(aliasChain(lookup).at(-1)?.data ?? "")
  // behind an alias every record is the target's, which is said once per type and not on each row
  const ownerOf = ({ type: of, records }: RecordGroup) =>
    of !== "CNAME" && records.some((record) => record.name === target) ? target : query.name
  const failed = lookup.results.filter((result) => !isAnswered(result))
  const empty =
    type === ALL
      ? COMMON_TYPES.filter((each) => {
          const reply = resultOf(lookup, each)?.reply
          return reply?.status === "NOERROR" && !groups.some((group) => group.type === each)
        })
      : []
  const insideZone =
    zone !== null && zone !== query.name && zone !== "." && zone.includes(".") && !query.address
  // when every type failed the same way, the sentence above has said it once already
  if (groups.length === 0 && (failed.length === 0 || failed.length === lookup.results.length)) {
    return (
      <div className="space-y-3">
        {!busy && insideZone && <ZoneLink zone={zone} onLookup={onLookup} />}
        <RawOutput text={output} label="dig output" />
      </div>
    )
  }

  return (
    <Section
      title="Records"
      aside={
        all.length > 0 && (
          <span className="inline-flex items-center gap-1">
            Copy as dig lines
            <CopyButton
              value={digText(all)}
              label={`all ${all.length} records as dig lines`}
              size="icon-sm"
            />
          </span>
        )
      }
    >
      <dl className="divide-y">
        {groups.map((group) => (
          <div
            key={group.type}
            className="grid gap-x-6 gap-y-2 py-3 first:pt-0 sm:grid-cols-[10rem_minmax(0,1fr)]"
          >
            <dt className="flex flex-wrap items-baseline gap-x-2 sm:block">
              <span className="font-mono text-sm font-semibold">{group.type}</span>
              <span className="text-muted-foreground text-xs sm:block">
                {TYPE_MEANING[group.type]}
              </span>
              <Ttl records={group.records} />
            </dt>
            <dd className="min-w-0 space-y-2">
              {ownerOf(group) !== query.name && (
                <p className="text-muted-foreground text-xs break-all">From {target}</p>
              )}
              {group.type === "CAA" && (
                <p className="text-sm text-pretty">{caaSentence(group.records)}</p>
              )}
              <ul className="-my-1.5">
                {group.records.map((record, index) => (
                  <li key={index}>
                    <RecordLine record={record} owner={ownerOf(group)} detailed={type !== ALL} />
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ))}
        {failed.map(({ type: missing, error, reply }) => (
          <div
            key={`failed-${missing}`}
            className="grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[10rem_minmax(0,1fr)]"
          >
            <dt className="font-mono text-sm font-semibold">{missing}</dt>
            <dd className="text-destructive text-sm">
              Could not check:{" "}
              {reply ? `the resolver answered ${reply.status}` : describeNetError(error).title}
            </dd>
          </div>
        ))}
      </dl>
      {empty.length > 0 && (
        <p className="text-muted-foreground text-sm text-pretty">
          No {joinList(empty).replace(/ and ([A-Z]+)$/, " or $1")} record.
          {empty.includes("CAA") &&
            zone === query.name &&
            " Without CAA, any certificate authority may issue for this name."}
        </p>
      )}
      {!busy && insideZone && <ZoneLink zone={zone} onLookup={onLookup} />}
      <RawOutput text={output} label="dig output" />
    </Section>
  )
}

function ZoneLink({ zone, onLookup }: { zone: string; onLookup: (name: string) => void }) {
  return (
    <p className="text-muted-foreground text-sm text-pretty">
      This name sits inside the zone {zone}, which holds its name servers and usually its mail
      records.{" "}
      <button
        type="button"
        className="text-link focus-visible:ring-ring min-h-6 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
        onClick={() => onLookup(zone)}
      >
        Look up {zone}
      </button>
    </p>
  )
}

function Ttl({ records }: { records: readonly DnsRecord[] }) {
  const ttls = [...new Set(records.map((record) => record.ttl))].sort((a, b) => a - b)
  return (
    <span className="text-muted-foreground tabular ml-auto text-xs sm:mt-1 sm:block">
      TTL {ttlText(ttls[0])}
      {ttls.length > 1 && ` to ${ttlText(ttls[ttls.length - 1])}`}
    </span>
  )
}

function RecordLine({
  record,
  owner,
  detailed,
}: {
  record: DnsRecord
  owner: string
  detailed: boolean
}) {
  const { text, fields } = readRecord(record.type, record.data)
  const meaning = record.type === "TXT" ? txtMeaning(record.name, text) : null
  const service = record.type === "SRV" ? serviceMeaning(record.name) : null
  const label = meaning?.proof ? null : (meaning?.label ?? service)
  const note = meaning?.note ?? recordNote(record)
  // who runs it is a few words, so it sits beside the value
  const beside = meaning?.proof
    ? meaning.label
    : record.type === "NS" || record.type === "MX"
      ? note
      : null
  const listed =
    detailed || record.type === "SOA" || record.type === "HTTPS" || record.type === "SVCB"
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1 space-y-0.5 py-1.5">
        {(label || (record.name !== owner && record.type !== "CNAME")) && (
          <p className="text-sm">
            {label && <span className="font-medium">{label}</span>}
            {record.name !== owner && (
              <span className="text-muted-foreground font-mono text-xs break-all">
                {label && " "}
                {record.name}
              </span>
            )}
          </p>
        )}
        <p className="flex flex-wrap items-baseline gap-x-3 text-sm">
          <span className="min-w-0 font-mono wrap-anywhere">
            <RecordValue record={record} owner={owner} text={text} />
          </span>
          {beside && <span className="text-muted-foreground">{beside}</span>}
        </p>
        {note && !beside && <p className="text-muted-foreground text-sm text-pretty">{note}</p>}
        {listed && fields.length > 0 && (
          <dl className="grid gap-x-6 gap-y-2 pt-2 sm:grid-cols-2">
            {fields.map((field) => (
              <div key={field.label} className="min-w-0">
                <dt className="text-muted-foreground text-xs">{field.label}</dt>
                <dd className="tabular font-mono text-sm break-all">
                  {field.value}
                  {field.note && (
                    <span className="text-muted-foreground block font-sans text-xs break-normal">
                      {field.note}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <CopyButton
        value={text}
        label={`${record.type} record ${text.length > 40 ? `${text.slice(0, 40)}...` : text}`}
        size="icon-sm"
        className="shrink-0"
      />
    </div>
  )
}

// hosts and addresses inside a record are worth following
function RecordValue({
  record,
  owner,
  text,
}: {
  record: DnsRecord
  owner: string
  text: string
}): ReactNode {
  switch (record.type) {
    case "A":
    case "AAAA":
      return <Entity value={record.data} />
    case "NS":
    case "PTR":
      return <Entity value={text} />
    case "CNAME":
      return (
        <>
          {record.name !== owner && `${record.name} is an alias for `}
          <Entity value={text} />
        </>
      )
    case "MX": {
      const [preference, host] = text.split(" ")
      return host === "." ? (
        text
      ) : (
        <>
          <span className="text-muted-foreground">{preference}</span> <Entity value={host} />
        </>
      )
    }
    case "SRV": {
      const [, , port, host] = text.split(" ")
      return host === "." ? (
        text
      ) : (
        <>
          <Entity value={stripDot(host)} />
          <span className="text-muted-foreground">:{port}</span>
        </>
      )
    }
    default:
      return text
  }
}
