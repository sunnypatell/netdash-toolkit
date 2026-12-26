"use client"

import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  BANDS,
  REGIONS,
  REGION_NAMES,
  carrierWith,
  carriersFor,
  overlaps,
  regionPhrase,
  regionSource,
  separate,
  widestFor,
  widthsIn,
  type Carrier,
  type ChannelWidth,
  type Region,
  type WirelessBand,
} from "@/lib/wireless"
import { ChannelChart } from "./channel-chart"
import { Pick } from "./pick"

interface ChannelsProps {
  band: WirelessBand
  width: ChannelWidth
  region: Region
  // a 20 MHz channel, or null for the whole band
  channel: number | null
  onBand: (band: WirelessBand) => void
  onWidth: (width: ChannelWidth) => void
  onRegion: (region: Region) => void
  onChannel: (channel: number | null) => void
}

const list = (items: readonly (number | string)[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`

function planSentence(
  band: WirelessBand,
  width: ChannelWidth,
  region: Region,
  carriers: readonly Carrier[]
): string {
  const place = `${band} GHz at ${width} MHz in ${regionPhrase(region)}`
  const apart = separate(carriers)
  if (apart.length === 0) return `${place} has no channel you may use.`
  const fits = `fits ${apart.length} ${apart.length === 1 ? "channel" : "channels"} side by side`
  if (band === "2.4") return `${place} ${fits}: ${list(apart.map((item) => item.channel))}.`
  if (band === "6") return `${place} ${fits}, none with radar checks.`
  const calm = separate(carriers.filter((item) => !item.dfs)).map((item) => item.channel)
  if (calm.length === 0) return `${place} ${fits}, and every one needs radar checks (DFS).`
  if (calm.length === apart.length) return `${place} ${fits}, none with radar checks.`
  return `${place} ${fits}. ${list(calm)} ${calm.length === 1 ? "needs" : "need"} no radar checks.`
}

function pickedSentence(
  channel: number,
  width: ChannelWidth,
  region: Region,
  carriers: readonly Carrier[],
  mine: Carrier | null
): string {
  const band = carriers[0].band
  if (!mine?.allowed) {
    const widest = widestFor(band, region, channel)
    return widest === null
      ? `Channel ${channel} is not allowed in ${regionPhrase(region)}.`
      : `Channel ${channel} cannot run at ${width} MHz here. The widest it goes is ${widest} MHz.`
  }
  const block = mine.channel === channel ? "" : `, as block ${mine.channel},`
  const air = `Channel ${channel} at ${width} MHz${block} uses ${mine.low} to ${mine.high} MHz`
  if (band === "2.4" && width === 20) {
    const hits = carriers.filter(
      (item) => item.allowed && item !== mine && overlaps(item, mine)
    ).length
    const clean = separate(carriers).map((item) => item.channel)
    return clean.includes(channel)
      ? `${air} and stays clear of ${list(clean.filter((other) => other !== channel))}.`
      : `${air} and overlaps ${hits} others. Use ${clean.slice(0, -1).join(", ")} or ${clean.at(-1)} instead.`
  }
  return mine.dfs ? `${air} and must check for radar first (DFS).` : `${air} with no radar checks.`
}

type Plan = Pick<ChannelsProps, "band" | "width" | "region" | "channel">

export function channelSentence({ band, width, region, channel }: Plan): string {
  const carriers = carriersFor(band, width, region)
  return channel === null
    ? planSentence(band, width, region, carriers)
    : pickedSentence(channel, width, region, carriers, carrierWith(carriers, channel))
}

export function ChannelsTab(props: ChannelsProps) {
  const { band, width, region, channel } = props
  const carriers = carriersFor(band, width, region)
  const singles = carriersFor(band, 20, region)
  const mine = channel === null ? null : carrierWith(carriers, channel)
  const sentence = channelSentence(props)
  const usable = carriers.filter((item) => item.allowed)
  const blocked = carriers.filter((item) => !item.allowed)

  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Pick
          label="Country"
          value={region}
          options={REGIONS.map((id) => [id, REGION_NAMES[id]] as const)}
          onPick={props.onRegion}
        />
        <Pick
          label="Band"
          value={band}
          options={BANDS.map((id) => [id, `${id} GHz`] as const)}
          onPick={props.onBand}
        />
        <Pick
          label="Channel width"
          value={String(width)}
          options={widthsIn(band).map((id) => [String(id), `${id} MHz`] as const)}
          onPick={(next) => props.onWidth(Number(next) as ChannelWidth)}
        />
        <Pick
          label="Your channel"
          value={channel === null ? "auto" : String(channel)}
          options={[
            ["auto", "Whole band"] as const,
            ...singles.map(
              (item) =>
                [
                  String(item.channel),
                  item.allowed ? `${item.channel}` : `${item.channel}, not allowed`,
                ] as const
            ),
          ]}
          onPick={(next) => props.onChannel(next === "auto" ? null : Number(next))}
        />
      </div>

      <Answer spoken={sentence}>{sentence}</Answer>

      {band === "2.4" && width === 40 && (
        <p className="text-muted-foreground max-w-prose text-sm text-pretty">
          A 40 MHz channel takes most of this band. Use 20 MHz unless nobody else is in range.
        </p>
      )}

      <Section title="Channel map">
        <ChannelChart
          band={band}
          width={width}
          region={region}
          picked={mine?.allowed ? mine : null}
          label={`${sentence} The table below lists every channel.`}
        />
      </Section>

      <Section
        title={`${width} MHz channels`}
        aside={
          blocked.length > 0
            ? `Not allowed: ${blocked.map((item) => item.channel).join(", ")}`
            : undefined
        }
      >
        <ChannelTable band={band} width={width} carriers={usable} mine={mine} />
        <p className="text-muted-foreground max-w-prose text-xs text-pretty">
          Limits are the usual ceiling for an access point, antenna gain included. Rules change and
          outdoor use has its own, so check {regionSource(region)} before you set power by hand.
          {band === "6" &&
            " Higher power at 6 GHz needs a coordination service (AFC), in the countries that allow it."}
        </p>
      </Section>
    </div>
  )
}

function ChannelTable({
  band,
  width,
  carriers,
  mine,
}: {
  band: WirelessBand
  width: ChannelWidth
  carriers: readonly Carrier[]
  mine: Carrier | null
}) {
  const blocks = band !== "2.4" && width > 20
  const crowded = band === "2.4" || width === 320
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Channel</TableHead>
          {(blocks || (band === "2.4" && width === 40)) && <TableHead>Made of</TableHead>}
          <TableHead>MHz</TableHead>
          {crowded && <TableHead>Overlaps</TableHead>}
          {band === "5" && <TableHead>Radar checks</TableHead>}
          {band === "6" && <TableHead>Scanning channel</TableHead>}
          <TableHead>Limit</TableHead>
          <TableHead>Notes</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {carriers.map((item) => (
          <TableRow
            key={item.channel}
            data-state={mine?.channel === item.channel ? "selected" : undefined}
          >
            <TableCell className="font-mono font-medium">{item.channel}</TableCell>
            {(blocks || (band === "2.4" && width === 40)) && (
              <TableCell className="font-mono text-xs">
                {item.members.length > 4
                  ? `${item.members[0]} to ${item.members.at(-1)}`
                  : item.members.join(", ")}
              </TableCell>
            )}
            <TableCell className="tabular font-mono text-xs">
              {item.low} to {item.high}
            </TableCell>
            {crowded && (
              <TableCell className="font-mono text-xs">
                {carriers
                  .filter((other) => other !== item && overlaps(item, other))
                  .map((other) => other.channel)
                  .join(", ") || "None"}
              </TableCell>
            )}
            {band === "5" && <TableCell>{item.dfs ? "Yes (DFS)" : "No"}</TableCell>}
            {band === "6" && (
              <TableCell className="font-mono text-xs">{item.psc ?? "None"}</TableCell>
            )}
            <TableCell className="tabular">{item.eirp} dBm</TableCell>
            <TableCell className="text-muted-foreground min-w-48 whitespace-normal">
              {[item.indoor ? "Indoor use." : "", ...item.notes].filter(Boolean).join(" ")}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
