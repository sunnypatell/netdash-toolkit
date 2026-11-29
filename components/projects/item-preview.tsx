import { Fragment } from "react"

// a saved acl or address list can run to hundreds of entries; the json copy carries the rest
const OBJECT_LIMIT = 10
const VALUE_LIMIT = 24
const LINE_LIMIT = 24
const DEPTH_LIMIT = 3

const ACRONYMS: Record<string, string> = {
  acl: "ACL",
  cidr: "CIDR",
  dns: "DNS",
  eigrp: "EIGRP",
  id: "ID",
  ip: "IP",
  ipv4: "IPv4",
  ipv6: "IPv6",
  mac: "MAC",
  mtu: "MTU",
  ospf: "OSPF",
  qr: "QR",
  ssid: "SSID",
  url: "URL",
  vlan: "VLAN",
  vlans: "VLANs",
}

export function fieldLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase())
  if (words.length === 0) return key
  return words
    .map((w, i) => ACRONYMS[w] ?? (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isScalar(value: unknown): value is string | number | boolean | null {
  return value === null || ["string", "number", "boolean"].includes(typeof value)
}

const MONO = "font-mono text-[0.8125rem] leading-5 break-all"

function Muted({ children }: { children: React.ReactNode }) {
  return <span className="text-muted-foreground text-xs">{children}</span>
}

function More({ count, noun }: { count: number; noun?: string }) {
  return <Muted>{` and ${count} more${noun ? ` ${noun}` : ""}, in the JSON`}</Muted>
}

function Value({ value, depth }: { value: unknown; depth: number }) {
  if (value === null || value === undefined || value === "") return <Muted>empty</Muted>

  if (typeof value === "string") {
    if (!value.includes("\n")) return <span className={MONO}>{value}</span>
    const lines = value.split("\n")
    return (
      <>
        <pre className="bg-muted rounded-md p-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap">
          {lines.slice(0, LINE_LIMIT).join("\n")}
        </pre>
        {lines.length > LINE_LIMIT && <More count={lines.length - LINE_LIMIT} noun="lines" />}
      </>
    )
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return <span className={MONO}>{String(value)}</span>
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return <Muted>none</Muted>
    if (value.every(isScalar)) {
      return (
        <span>
          <span className={MONO}>{value.slice(0, VALUE_LIMIT).map(String).join(", ")}</span>
          {value.length > VALUE_LIMIT && <More count={value.length - VALUE_LIMIT} />}
        </span>
      )
    }
    if (depth >= DEPTH_LIMIT) return <Muted>{value.length} entries, in the JSON</Muted>
    return (
      <ol className="space-y-2">
        {value.slice(0, OBJECT_LIMIT).map((entry, i) => (
          <li key={i} className="border-l-2 pl-3">
            {/* the list already announces position, so the number is for sighted readers */}
            <span className="eyebrow tabular" aria-hidden="true">
              {i + 1}
            </span>
            {isRecord(entry) ? (
              <Fields record={entry} depth={depth + 1} />
            ) : (
              <div>
                <Value value={entry} depth={depth + 1} />
              </div>
            )}
          </li>
        ))}
        {value.length > OBJECT_LIMIT && (
          <li>
            <Muted>{value.length - OBJECT_LIMIT} more entries, in the JSON</Muted>
          </li>
        )}
      </ol>
    )
  }

  if (isRecord(value)) {
    if (depth >= DEPTH_LIMIT) return <Muted>{Object.keys(value).length} fields, in the JSON</Muted>
    return (
      <div className="border-l-2 pl-3">
        <Fields record={value} depth={depth + 1} />
      </div>
    )
  }

  return <span className={MONO}>{String(value)}</span>
}

function Fields({ record, depth }: { record: Record<string, unknown>; depth: number }) {
  const entries = Object.entries(record)
  if (entries.length === 0) return <Muted>empty</Muted>
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[minmax(6rem,max-content)_minmax(0,1fr)]">
      {entries.map(([key, value]) => (
        <Fragment key={key}>
          <dt className="text-muted-foreground pt-1 text-xs sm:pt-0.5">{fieldLabel(key)}</dt>
          <dd className="min-w-0">
            <Value value={value} depth={depth} />
          </dd>
        </Fragment>
      ))}
    </dl>
  )
}

// a readable view of whatever the tool saved; untrusted keys and values only ever render as text
export function ItemPreview({ id, data }: { id: string; data: unknown }) {
  return (
    <div id={id} className="bg-muted/40 mt-3 rounded-md border p-3">
      {isRecord(data) && Object.keys(data).length > 0 ? (
        <Fields record={data} depth={0} />
      ) : (
        <Muted>Nothing was saved with this item.</Muted>
      )}
    </div>
  )
}
