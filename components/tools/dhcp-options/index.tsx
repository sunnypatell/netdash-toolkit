"use client"

import { useMemo, useState } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Router } from "lucide-react"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { SaveReport } from "@/components/ui/save-report"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  VENDORS,
  VENDOR_IDS,
  decodeAsField,
  decodeBytes,
  encodeBootJob,
  encodeListJob,
  encodeRouteJob,
  encodeSearchJob,
  encodeVendor,
  optionInfo,
  readPaste,
  toHex,
} from "@/lib/dhcp-options"
import { SERVERS, SERVER_IDS } from "@/lib/dhcp-servers"
import { DecodeTab, describeDecoded } from "./decode"
import { EncodeTab, JOBS, JOB_IDS, spokenFor } from "./encode"

const TABS = ["encode", "decode"] as const

export function DHCPOptions() {
  const [query, setQuery] = useQueryStates(
    {
      tab: parseAsStringLiteral(TABS).withDefault("encode"),
      job: parseAsStringLiteral(JOB_IDS).withDefault("devices"),
      vendor: parseAsStringLiteral(VENDOR_IDS).withDefault("unifi"),
      v: parseAsString,
      file: parseAsString.withDefault("pxelinux.0"),
      server: parseAsStringLiteral(SERVER_IDS).withDefault("cisco"),
      hex: parseAsString.withDefault(""),
      as: parseAsString.withDefault("auto"),
    },
    { history: "replace" }
  )
  // the airwave string holds a shared key, so that one value never reaches the address bar
  const [secret, setSecret] = useState<string | null>(null)
  const isSecret = query.job === "devices" && query.vendor === "aruba-instant"

  const example = query.job === "devices" ? VENDORS[query.vendor].example : JOBS[query.job].example
  const value = (isSecret ? secret : query.v) ?? example
  const setValue = (next: string) => (isSecret ? setSecret(next) : void setQuery({ v: next }))

  const encoded = useMemo(() => {
    switch (query.job) {
      case "devices":
        return encodeVendor(query.vendor, value)
      case "routes":
        return encodeRouteJob(value)
      case "search":
        return encodeSearchJob(value)
      case "boot":
        return encodeBootJob(value, query.file)
      default:
        return encodeListJob(value)
    }
  }, [query.job, query.vendor, query.file, value])

  const decoded = useMemo(() => {
    const paste = readPaste(query.hex)
    if (!paste.ok) return { error: paste.error || null, result: null }
    const { data, code } = paste.value
    if (query.as === "field") return { error: null, result: decodeAsField(data) }
    const chosen = Number(query.as) || code
    return { error: null, result: decodeBytes(data, chosen) }
  }, [query.hex, query.as])

  const decoding = query.tab === "decode"
  const rows = decoding
    ? (decoded.result?.options ?? []).map((item) => ({
        option: item.code,
        name: item.name,
        value: item.value,
        hex: toHex(item.data),
      }))
    : encoded.ok
      ? encoded.value.options.map((item) => ({
          option: item.code,
          name: optionInfo(item.code).name,
          value: item.values.join(", "),
          hex: toHex(item.data),
        }))
      : []
  const toTable = () =>
    toCsv(
      ["Option", "Name", "Value", "Hex"],
      rows.map((row) => [row.option, row.name, row.value, row.hex])
    )
  const config = !decoding && encoded.ok ? () => SERVERS[query.server].render(encoded.value) : null

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Router}
        title="DHCP Option Encoder"
        description="Turn addresses, routes and names into option bytes for any DHCP server, or read the bytes back"
        actions={
          <>
            <ExportMenu
              name="dhcp-options"
              disabled={rows.length === 0}
              formats={[
                ...(config
                  ? [
                      {
                        label: SERVERS[query.server].label,
                        extension: "txt",
                        mime: "text/plain" as const,
                        build: config,
                      },
                    ]
                  : []),
                csvFormat(toTable),
                jsonFormat(() => rows),
              ]}
            />
            {/* the shared key stays out of a project as it stays out of the link */}
            {rows.length > 0 && (decoding || !isSecret) && (
              <SaveReport
                name={
                  rows.length === 1
                    ? `Option ${rows[0].option}, ${rows[0].name}`
                    : `${rows.length} DHCP options`
                }
                summary={
                  decoded.result && decoding
                    ? describeDecoded(decoded.result)
                    : encoded.ok
                      ? spokenFor(encoded.value)
                      : ""
                }
                text={() => (config ? `${SERVERS[query.server].label}:\n${config()}` : "")}
                table={toTable}
              />
            )}
          </>
        }
      />

      <Tabs
        value={query.tab}
        onValueChange={(tab) => void setQuery({ tab: tab as (typeof TABS)[number] })}
        className="space-y-6"
      >
        <TabsList>
          <TabsTrigger value="encode">Encode</TabsTrigger>
          <TabsTrigger value="decode">Decode</TabsTrigger>
        </TabsList>
        <TabsContent value="encode">
          <EncodeTab
            job={query.job}
            vendor={query.vendor}
            value={value}
            file={query.file}
            server={query.server}
            isSecret={isSecret}
            encoded={encoded}
            onJob={(job) => void setQuery({ job, v: null })}
            onVendor={(vendor) => void setQuery({ vendor, v: null })}
            onValue={setValue}
            onFile={(file) => void setQuery({ file })}
            onServer={(server) => void setQuery({ server })}
          />
        </TabsContent>
        <TabsContent value="decode">
          <DecodeTab
            text={query.hex}
            readAs={query.as}
            error={decoded.error}
            result={decoded.result}
            onText={(hex) => void setQuery({ hex })}
            onReadAs={(as) => void setQuery({ as })}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
