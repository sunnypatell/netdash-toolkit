"use client"

import { parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Radio } from "lucide-react"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { SaveReport } from "@/components/ui/save-report"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  BANDS,
  REGIONS,
  REGION_NAMES,
  STANDARDS,
  STANDARD_NAMES,
  carriersFor,
  notesOf,
  linkBudget,
  parsePower,
  parseSnr,
  rateTable,
  widthsIn,
  type ChannelWidth,
  type WirelessBand,
} from "@/lib/wireless"
import { ChannelsTab, channelSentence } from "./channels"
import { LINK_DEFAULTS, LinkTab, linkSentence, readLink, type LinkText } from "./link"
import { PowerTab, powerSentence } from "./power"
import { RatesTab, fitRate, readRates, type RateText } from "./rates"

const TABS = ["channels", "link", "rates", "power"] as const
type Tab = (typeof TABS)[number]
// names from before these tabs were rebuilt
const OLD_TABS: Record<string, Tab> = { "capacity-calculator": "rates" }

const USUAL_WIDTH: Record<WirelessBand, ChannelWidth> = { "2.4": 20, "5": 80, "6": 160 }

type Row = Record<string, string | number>

export function WirelessTools() {
  const [query, setQuery] = useQueryStates(
    {
      tab: parseAsString.withDefault("channels"),
      band: parseAsStringLiteral(BANDS).withDefault("5"),
      width: parseAsStringLiteral(["20", "40", "80", "160", "320"]),
      region: parseAsStringLiteral(REGIONS).withDefault("us"),
      ch: parseAsString.withDefault("auto"),
      std: parseAsStringLiteral(STANDARDS),
      streams: parseAsInteger.withDefault(2),
      clients: parseAsString,
      snr: parseAsString.withDefault(""),
      level: parseAsString.withDefault("-67 dBm"),
      dist: parseAsString.withDefault(LINK_DEFAULTS.dist),
      freq: parseAsString.withDefault(LINK_DEFAULTS.freq),
      txp: parseAsString.withDefault(LINK_DEFAULTS.txp),
      txg: parseAsString.withDefault(LINK_DEFAULTS.txg),
      txl: parseAsString.withDefault(LINK_DEFAULTS.txl),
      rxg: parseAsString.withDefault(LINK_DEFAULTS.rxg),
      rxl: parseAsString.withDefault(LINK_DEFAULTS.rxl),
      rxs: parseAsString.withDefault(LINK_DEFAULTS.rxs),
      loss: parseAsString.withDefault(LINK_DEFAULTS.loss),
    },
    { history: "replace" }
  )

  const old = OLD_TABS[query.tab]
  const tab = old ?? TABS.find((id) => id === query.tab) ?? "channels"
  const { band, region } = query

  const asked = query.width === null ? null : (Number(query.width) as ChannelWidth)
  const width = asked !== null && widthsIn(band).includes(asked) ? asked : USUAL_WIDTH[band]
  const channels = carriersFor(band, 20, region)
  const channel = channels.find((item) => String(item.channel) === query.ch)?.channel ?? null

  const rates: RateText = {
    // links from the old capacity tab left its defaults unsaid
    std: query.std ?? (old ? "802.11ac" : "802.11ax"),
    band,
    width: asked ?? USUAL_WIDTH[band],
    streams: query.streams,
    clients: query.clients ?? (old ? "50" : "1"),
    snr: query.snr,
  }
  const link: LinkText = {
    dist: query.dist,
    freq: query.freq,
    txp: query.txp,
    txg: query.txg,
    txl: query.txl,
    rxg: query.rxg,
    rxl: query.rxl,
    rxs: query.rxs,
    loss: query.loss,
  }

  const setWidth = (next: ChannelWidth) => String(next) as "20" | "40" | "80" | "160" | "320"

  const rows = (): Row[] => {
    if (tab === "channels") {
      return carriersFor(band, width, region).map((item) => ({
        channel: item.channel,
        width: item.width,
        from: item.low,
        to: item.high,
        members: item.members.join(" "),
        allowed: item.allowed ? "yes" : "no",
        dfs: item.dfs ? "yes" : "no",
        limitDbm: item.eirp ?? "",
        notes: notesOf(item),
      }))
    }
    if (tab === "rates") {
      const snr = parseSnr(query.snr)
      const input = fitRate(rates, snr.ok ? snr.snr : null)
      return (input ? rateTable(input) : []).map((row) => ({
        mcs: row.index,
        modulation: row.modulation,
        coding: row.coding,
        snr: row.snr,
        mbps: row.mbps,
        reachable: row.reachable ? "yes" : "no",
      }))
    }
    if (tab === "link") {
      const { input } = readLink(link)
      return input ? [{ ...input, ...linkBudget(input) }] : []
    }
    const power = parsePower(query.level)
    return power.ok ? [{ dbm: power.dbm, mw: 10 ** (power.dbm / 10) }] : []
  }
  const toTable = () => {
    const data = rows()
    return toCsv(
      Object.keys(data[0]),
      data.map((row) => Object.values(row))
    )
  }
  const answer = (): { name: string; summary: string } => {
    if (tab === "channels") {
      return {
        name: `${band} GHz channels, ${REGION_NAMES[region]}`,
        summary: channelSentence({ band, width, region, channel }),
      }
    }
    if (tab === "rates") {
      return {
        name: `${STANDARD_NAMES[rates.std]} data rate`,
        summary: readRates(rates).sentence,
      }
    }
    if (tab === "link") {
      const { input } = readLink(link)
      return {
        name: `Link over ${link.dist}`,
        summary: input ? linkSentence(input, linkBudget(input)) : "",
      }
    }
    const power = parsePower(query.level)
    return { name: query.level, summary: power.ok ? powerSentence(power.dbm) : "" }
  }

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Radio}
        title="Wireless Tools"
        description="Channels by country, link budgets, data rates and signal levels for Wi-Fi 4 to 7"
        actions={
          <>
            <ExportMenu
              name={`wireless-${tab}`}
              disabled={rows().length === 0}
              formats={[csvFormat(toTable), jsonFormat(rows)]}
            />
            {rows().length > 0 && <SaveReport {...answer()} table={toTable} />}
          </>
        }
      />

      <Tabs
        value={tab}
        onValueChange={(next) => void setQuery({ tab: next })}
        className="space-y-6"
      >
        <TabsList>
          <TabsTrigger value="channels">Channels</TabsTrigger>
          <TabsTrigger value="link">Link budget</TabsTrigger>
          <TabsTrigger value="rates">Data rate</TabsTrigger>
          <TabsTrigger value="power">dBm and mW</TabsTrigger>
        </TabsList>

        <TabsContent value="channels">
          <ChannelsTab
            band={band}
            width={width}
            region={region}
            channel={channel}
            onBand={(next) => void setQuery({ band: next, width: null, ch: null })}
            onWidth={(next) => void setQuery({ width: setWidth(next) })}
            onRegion={(next) => void setQuery({ region: next })}
            onChannel={(next) => void setQuery({ ch: next === null ? null : String(next) })}
          />
        </TabsContent>
        <TabsContent value="link">
          <LinkTab
            text={link}
            region={region}
            onText={(next) => void setQuery(next)}
            onRegion={(next) => void setQuery({ region: next })}
          />
        </TabsContent>
        <TabsContent value="rates">
          <RatesTab
            text={rates}
            onText={(next) =>
              void setQuery({
                ...next,
                tab: "rates",
                std: next.std ?? rates.std,
                clients: next.clients ?? rates.clients,
                width: next.width ? setWidth(next.width) : query.width,
                ...(next.band ? { ch: null } : {}),
              })
            }
          />
        </TabsContent>
        <TabsContent value="power">
          <PowerTab text={query.level} onText={(level) => void setQuery({ level })} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
