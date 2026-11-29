"use client"

import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { AlertCircle, CheckCircle, Clock, Database, Download, Shield } from "lucide-react"
import type { DNSResult } from "@/lib/network-testing"
import { formatDuration } from "@/lib/format"
import { CopyButton } from "@/components/ui/copy-button"
import { digText, formatSeconds, readRecord } from "./records"

export interface QueryOutcome {
  result: DNSResult
  // the name actually sent, when it differs from what was typed
  sentName?: string
  typedName?: string
}

function RecordRow({ record }: { record: DNSResult["records"][number] }) {
  const readable = readRecord(record.type, record.data)
  return (
    <div className="bg-muted/50 rounded-md p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Badge variant="outline" className="font-mono">
            {record.type}
          </Badge>
          <span className="font-mono text-xs break-all">{record.name}</span>
          <span className="text-muted-foreground text-xs">
            TTL <span className="tabular font-mono">{record.ttl}s</span>
            {record.ttl >= 60 && ` (${formatSeconds(record.ttl)})`}
          </span>
        </div>
        {!readable.undecodable && (
          <CopyButton
            value={readable.text}
            label={`${record.type} record data`}
            className="shrink-0"
          />
        )}
      </div>
      <p
        className={
          readable.undecodable
            ? "text-muted-foreground mt-2 text-xs"
            : "mt-2 font-mono text-xs break-all"
        }
      >
        {readable.text}
      </p>
      {readable.fields.length > 0 && (
        <dl className="divide-border mt-2 divide-y border-t">
          {readable.fields.map((field, index) => (
            <div
              key={index}
              className="grid grid-cols-1 gap-x-3 py-1.5 sm:grid-cols-[minmax(7rem,11rem)_1fr]"
            >
              <dt className="text-muted-foreground text-xs">{field.label}</dt>
              <dd className="min-w-0 text-xs">
                <span className="font-mono break-all">{field.value}</span>
                {field.note && <span className="text-muted-foreground block">{field.note}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

export function DNSResults({
  outcomes,
  onExport,
}: {
  outcomes: QueryOutcome[]
  onExport: () => void
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-semibold">Query Results</h4>
        <Button variant="outline" size="sm" onClick={onExport}>
          <Download className="mr-2 h-4 w-4" aria-hidden="true" />
          Export
        </Button>
      </div>
      {outcomes.map(({ result, sentName, typedName }, index) => {
        // the cache returns the original response time, so it is not a fresh measurement
        const fromCache = result.provider.includes("(cached)")
        const count = result.records.length
        return (
          <Card key={index} className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex flex-wrap items-center gap-2">
                {result.success ? (
                  <>
                    <CheckCircle className="text-success h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">Succeeded. </span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="text-destructive h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">Failed. </span>
                  </>
                )}
                <span className="font-mono">{sentName ?? result.domain}</span>
                <Badge variant="outline">{result.recordType}</Badge>
                <Badge variant="secondary">{result.provider}</Badge>
                {result.dnssec && (
                  <Badge variant="outline" className="text-success">
                    <Shield className="mr-1 h-3 w-3" aria-hidden="true" />
                    Resolver set AD
                  </Badge>
                )}
                {fromCache ? (
                  <Badge variant="outline" className="text-info">
                    <Database className="mr-1 h-3 w-3" aria-hidden="true" />
                    From this page&apos;s cache
                  </Badge>
                ) : (
                  result.success &&
                  result.responseTime > 0 && (
                    <Badge variant="outline" className="text-info">
                      <Clock className="mr-1 h-3 w-3" aria-hidden="true" />
                      {formatDuration(result.responseTime)}
                    </Badge>
                  )
                )}
              </div>
              <span className="text-muted-foreground text-xs">
                {new Date(result.timestamp).toLocaleTimeString()}
              </span>
            </div>

            {typedName && (
              <p className="text-muted-foreground mb-3 text-xs">
                You entered <span className="font-mono">{typedName}</span>. A PTR record is stored
                under the reversed-address name, so the query sent was{" "}
                <span className="font-mono">{sentName}</span> (RFC 1035 §3.5).
              </p>
            )}

            {result.success ? (
              count > 0 ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="eyebrow">
                      {count} {count === 1 ? "record" : "records"} · copy as dig lines (name TTL
                      class type data)
                    </p>
                    <CopyButton
                      value={digText(result.records)}
                      label={`all ${count} ${count === 1 ? "record" : "records"} as dig lines`}
                      variant="outline"
                    />
                  </div>
                  {result.records.map((record, recordIndex) => (
                    <RecordRow key={recordIndex} record={record} />
                  ))}
                </div>
              ) : (
                <div className="text-muted-foreground bg-muted/30 rounded-md p-3 text-sm">
                  The resolver answered NOERROR with no records of this type. The name exists; this
                  record type is not set on it.
                </div>
              )
            ) : (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>{result.error}</AlertDescription>
              </Alert>
            )}
          </Card>
        )
      })}
    </div>
  )
}
